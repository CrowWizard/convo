import type { FsmAdvanceResult } from "../fsm/fsm-engine.js";
import { FsmEngine } from "../fsm/fsm-engine.js";
import type { FlowDefinition } from "../flow/flow-types.js";
import type { CommercialClaim } from "../policy/evidence/commercial-evidence.js";
import { resolveCommercialEvidence } from "../policy/evidence/commercial-evidence.js";
import { FlowStackManager } from "../stack/flow-stack-manager.js";
import type { FlowResultStore } from "../storage/postgres/flow-result-store.js";
import { ToolExecutor } from "../tools/tool-executor.js";
import type { ToolPermissionDecision, ToolPolicy } from "../tools/tool-policy.js";
import type { ConversationAction } from "./conversation-action.js";
import { EventRecorder } from "./event-recorder.js";
import { ResponseRenderer } from "./response-renderer.js";
import type { RuntimeContext } from "./runtime-context.js";
import { StateTracker, type StateToolResultUpdate } from "./state-tracker.js";
import type { ToolReplyDecision } from "./tool-reply-decision.js";
import { ReferenceRegistrar } from "../reference/reference-registrar.js";
import { currentProductAttribute } from "../tools/product-tools.js";
import type { ProductReferenceRequest } from "../reference/reference-types.js";

const SAFE_TOOL_FALLBACK_REPLY = "这个操作暂时无法处理，我先记录下来，稍后让同事帮您确认。";

export type ToolLoopDependencies = {
  fsm: FsmEngine;
  stack: FlowStackManager;
  tools: ToolExecutor;
  toolPolicy: ToolPolicy;
  stateTracker: StateTracker;
  eventRecorder: EventRecorder;
  responseRenderer: ResponseRenderer;
  flowResults: FlowResultStore;
  recordToolPolicyDecision: (
    context: RuntimeContext,
    toolName: string,
    action: ConversationAction,
    usedToolReply: boolean,
    legacyToolReplyUsed: boolean,
    legacyToolReplySource?: ToolReplyDecision["legacyToolReplySource"]
  ) => Promise<void>;
};

export class ToolLoop {
  private readonly referenceRegistrar = new ReferenceRegistrar();
  public constructor(private readonly dependencies: ToolLoopDependencies) {}

  public async requeryResolvedProduct(
    request: ProductReferenceRequest,
    context: RuntimeContext
  ): Promise<{ status: "answered" | "verified" | "stale" | "unavailable" | "failed"; reply?: string }> {
    const input = { productId: request.productId };
    const permission = await this.resolveToolPermission("getProductById", input, context);
    if (!permission.allowed) return { status: "failed", reply: SAFE_TOOL_FALLBACK_REPLY };

    const toolCallId = this.dependencies.eventRecorder.createToolCallId();
    await this.dependencies.eventRecorder.record(context, "tool_called", {
      toolCallId,
      toolName: "getProductById",
      inputKeys: Object.keys(input),
      origin: "reference_closure"
    });

    let result: unknown;
    try {
      result = await this.dependencies.tools.execute("getProductById", input, context);
    } catch {
      await this.dependencies.eventRecorder.record(context, "tool_failed", { toolCallId, toolName: "getProductById", origin: "reference_closure" });
      return { status: "failed", reply: SAFE_TOOL_FALLBACK_REPLY };
    }
    await this.dependencies.eventRecorder.record(context, "tool_completed", {
      toolCallId,
      toolName: "getProductById",
      success: true,
      origin: "reference_closure"
    });
    await this.dependencies.eventRecorder.recordStateUpdate(context, this.applyToolResultState(context, "getProductById", result));

    if (!isRecord(result) || result.found !== true || !isRecord(result.product)) {
      return { status: "stale", reply: "刚才那款商品当前已不在有效目录中，我不能继续按旧资料回答。" };
    }

    const product = result.product;
    context.session.slots.product_id = request.productId;
    if (context.session.activeFlow !== undefined) context.session.activeFlow.slots.product_id = request.productId;
    const unavailable = request.requestedFields.filter((field) => !hasCurrentProductField(product, field));
    if (unavailable.length > 0) {
      return { status: "unavailable", reply: "当前商品资料暂时无法确认您问的属性。" };
    }

    const reply = request.requestedFields.map((field) => `${productLabel(field)}是${currentProductField(product, field)}。`).join(" ");
    await this.referenceRegistrar.focusProductDetail(context, result, "getProductById");
    return request.requestedFields.length === 0 ? { status: "verified" } : { status: "answered", reply };
  }

  public async runActiveFlow(flow: FlowDefinition, context: RuntimeContext): Promise<string> {
    for (let step = 0; step < 10; step += 1) {
      const result = this.dependencies.fsm.advance(flow, context.session);
      await this.dependencies.eventRecorder.recordStateTransition(context, flow, result);

      if (result.type === "prompt") {
        return this.dependencies.responseRenderer.renderReply(result.reply, context);
      }

      if (result.type === "completed") {
        return this.completeFlow(flow, context, this.dependencies.responseRenderer.renderReply(result.reply, context));
      }

      const toolReply = await this.executeToolStep(flow, context, result);

      if (toolReply !== undefined) {
        return toolReply;
      }
    }

    return "流程步骤过多，已暂停以避免循环。";
  }

  private async executeToolStep(flow: FlowDefinition, context: RuntimeContext, result: Extract<FsmAdvanceResult, { type: "tool" }>): Promise<string | undefined> {
    const toolCallId = this.dependencies.eventRecorder.createToolCallId();
    context.temp.toolAttempted = true;
    if (result.policy?.commercialClaim !== undefined) context.temp.commercialAttempted = true;
    const input = this.resolveToolInput(result.input, context);
    const allowedTools = result.policy?.allowedTools ?? [result.toolName];
    const permission = !this.hasValidOrderScope(input, context)
      ? {
          allowed: false as const,
          reason: "tool_policy_error" as const,
          code: "order_reference_scope_invalid",
          message: "订单引用未通过当前 tenant、user 和 session 范围校验。"
        }
      : allowedTools.includes(result.toolName)
      ? await this.resolveToolPermission(result.toolName, input, context)
      : {
          allowed: false as const,
          reason: "tool_policy_error" as const,
          code: "flow_tool_not_allowed",
          message: "当前 Flow 状态未授权该工具。"
        };

    if (!permission.allowed) {
      await this.dependencies.eventRecorder.record(context, "tool_denied", {
        toolCallId,
        toolName: result.toolName,
        reason: permission.reason,
        code: permission.code,
        message: permission.message,
        inputKeys: Object.keys(input)
      });
      await this.dependencies.recordToolPolicyDecision(context, result.toolName, "safe_fallback", false, false);
      await this.stopToolFlow(flow, context, "tool_denied");
      return SAFE_TOOL_FALLBACK_REPLY;
    }

    await this.dependencies.eventRecorder.record(context, "tool_called", { toolCallId, toolName: result.toolName, input, permission: permission.reason });

    let toolResult: unknown;

    try {
      toolResult = await this.dependencies.tools.execute(result.toolName, input, context);
    } catch (error) {
      const failureResult = this.createToolFailureResult(error);
      await this.dependencies.eventRecorder.recordStateUpdate(context, this.applyToolResultState(context, result.toolName, failureResult));
      await this.dependencies.eventRecorder.record(context, "tool_failed", { toolCallId, toolName: result.toolName, ...failureResult });
      await this.dependencies.recordToolPolicyDecision(context, result.toolName, "safe_fallback", false, false);
      await this.stopToolFlow(flow, context, "tool_failed");
      return SAFE_TOOL_FALLBACK_REPLY;
    }

    if (this.isToolFailureResult(toolResult)) {
      const failureResult = this.sanitizeToolFailureResult(toolResult);
      await this.dependencies.eventRecorder.recordStateUpdate(context, this.applyToolResultState(context, result.toolName, failureResult));
      await this.dependencies.eventRecorder.record(context, "tool_failed", { toolCallId, toolName: result.toolName, ...failureResult });
      await this.dependencies.recordToolPolicyDecision(context, result.toolName, "safe_fallback", false, false);
      await this.stopToolFlow(flow, context, "tool_failed");
      return SAFE_TOOL_FALLBACK_REPLY;
    }

    await this.dependencies.eventRecorder.record(context, "tool_completed", { toolCallId, toolName: result.toolName, result: toolResult });
    await this.dependencies.eventRecorder.recordStateUpdate(context, this.applyToolResultState(context, result.toolName, toolResult));
    const decoratedResult = this.decorateToolResult(result.toolName, toolResult);
    const replyDecision = result.policy?.commercialClaim === undefined
      ? this.dependencies.responseRenderer.checkToolResultForReply(decoratedResult)
      : await this.checkCommercialToolResultForReply(result.policy.commercialClaim, result.policy.subjectKeySlot, context);
    await this.dependencies.recordToolPolicyDecision(
      context,
      result.toolName,
      replyDecision.action,
      replyDecision.usedToolReply,
      replyDecision.legacyToolReplyUsed,
      replyDecision.legacyToolReplySource
    );
    await this.registerReferences(
      context,
      result.toolName,
      toolResult,
      replyDecision.usedToolReply ? replyDecision.reply : undefined
    );

    if (replyDecision.action !== "handoff_to_human") {
      if (result.nextState !== undefined) {
        this.dependencies.fsm.moveToState(flow, context.session, result.nextState);
      } else {
        this.dependencies.fsm.complete(flow, context.session);
      }
    }

    return replyDecision.reply;
  }

  private decorateToolResult(toolName: string, result: unknown): unknown {
    if (toolName === "compareProducts") return result;
    if (toolName !== "listActiveProducts" || typeof result !== "object" || result === null || Array.isArray(result)) return result;
    const record = result as Record<string, unknown>;
    if (!Array.isArray(record.results)) return result;
    const products = record.results.filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null && !Array.isArray(item));
    const lines = products.map((product, index) => `${index + 1}. ${String(product.name ?? "未命名商品")}${product.description ? `\n   ${String(product.description)}` : product.spec ? `\n   ${String(product.spec)}` : ""}`);
    const reply = products.length === 0
      ? "目前暂时没有可介绍的商品。"
      : `目前有以下商品：\n\n${lines.join("\n\n")}\n\n您对哪一款比较感兴趣？${record.hasMore === true ? "\n\n还有其他商品，我也可以继续为您介绍。" : ""}`;
    return { ...record, reply };
  }

  private async registerReferences(
    context: RuntimeContext,
    toolName: string,
    result: unknown,
    presentedReply: string | undefined
  ): Promise<void> {
    const products = this.referenceRegistrar.registerProducts(
      context,
      result,
      toolName,
      presentedReply !== undefined && (toolName === "listActiveProducts" || toolName === "searchProducts")
        ? presentedReply
        : false
    );
    const detail = toolName === "getProductById" ? this.referenceRegistrar.focusProductDetail(context, result, toolName) : undefined;
    for (const entity of [...products, ...(detail === undefined ? [] : [detail])]) {
      await this.dependencies.eventRecorder.record(context, "reference_registered", {
        entityId: entity.id,
        kind: entity.kind,
        toolName
      });
    }
  }

  private applyToolResultState(context: RuntimeContext, toolName: string, toolResult: unknown): StateToolResultUpdate {
    return this.dependencies.stateTracker.applyToolResults(
      context,
      toolName,
      toolResult,
      this.dependencies.tools.getOutputMapping(toolName)
    );
  }

  private async resolveToolPermission(
    toolName: string,
    input: Record<string, unknown>,
    context: RuntimeContext
  ): Promise<ToolPermissionDecision> {
    try {
      return await this.dependencies.toolPolicy.canExecute(toolName, input, context);
    } catch (error) {
      return {
        allowed: false,
        reason: "tool_policy_error",
        code: "tool_policy_error",
        message: this.safeErrorMessage(error)
      };
    }
  }

  private async checkCommercialToolResultForReply(
    claim: CommercialClaim,
    subjectKeySlot: string | undefined,
    context: RuntimeContext
  ): Promise<ToolReplyDecision> {
    const subjectKey = subjectKeySlot === undefined ? undefined : this.stringSlotValue(context, subjectKeySlot);

    if (subjectKey === undefined) {
      return {
        action: "safe_fallback",
        reply: "当前缺少报价对象信息，我不能直接给出价格结论。",
        usedToolReply: false,
        legacyToolReplyUsed: false
      };
    }

    const resolution = resolveCommercialEvidence(context.temp.commercialEvidence, {
      tenantId: context.session.tenantId,
      claim,
      subjectKey
    });
    context.temp.commercialResolution = resolution;
    if (resolution.outcome === "handoff_to_human") {
      const handoff = this.dependencies.stateTracker.markPendingHandoff(
        context,
        resolution.reasonCodes[0] ?? "commercial_evidence_conflict",
        "tool"
      );
      await this.dependencies.eventRecorder.recordStateUpdate(context, handoff);
    }
    return this.dependencies.responseRenderer.renderCommercialResolution(resolution);
  }

  private stringSlotValue(context: RuntimeContext, slotName: string): string | undefined {
    const value = context.session.activeFlow?.slots[slotName] ?? context.session.slots[slotName];
    if (typeof value !== "string" && typeof value !== "number") return undefined;
    const result = String(value).trim();
    return result.length > 0 ? result : undefined;
  }

  private isToolFailureResult(result: unknown): boolean {
    if (typeof result !== "object" || result === null || Array.isArray(result)) return false;
    const record = result as Record<string, unknown>;
    return record.success === false || typeof record.error === "string" && record.success !== true;
  }

  private createToolFailureResult(error: unknown): SanitizedToolFailureResult {
    return {
      success: false,
      error: "tool_execution_error",
      message: this.safeErrorMessage(error)
    };
  }

  private sanitizeToolFailureResult(result: unknown): SanitizedToolFailureResult {
    const record = typeof result === "object" && result !== null && !Array.isArray(result) ? result as Record<string, unknown> : {};
    const error = typeof record.error === "string" && /^[a-z0-9_:-]{1,80}$/i.test(record.error) ? record.error : "tool_failed";
    const message = typeof record.message === "string" ? this.safeErrorMessage(record.message) : "工具执行失败，已使用安全降级回复。";
    const sanitized: SanitizedToolFailureResult = { success: false, error, message };

    if (typeof record.status === "number") {
      sanitized.status = record.status;
    }

    return sanitized;
  }

  private safeErrorMessage(error: unknown): string {
    const raw = error instanceof Error ? error.message : String(error);
    return raw
      .replace(/Bearer\s+[A-Za-z0-9._~+\/-]+=*/gi, "Bearer [redacted]")
      .replace(/Authorization\s*[:=]\s*[^\s,;]+/gi, "Authorization: [redacted]")
      .slice(0, 160);
  }

  private async completeFlow(flow: FlowDefinition, context: RuntimeContext, reply: string): Promise<string> {
    const flowSlots = context.session.activeFlow?.slots ?? {};
    const flowVersion = context.session.activeFlow?.flowVersion;
    const mergedSlots = { ...context.session.slots, ...flowSlots };

    this.dependencies.fsm.complete(flow, context.session);
    await this.dependencies.eventRecorder.record(context, "flow_completed", { flowName: flow.name });

    try {
      await this.dependencies.flowResults.save({
        tenantId: context.session.tenantId,
        conversationId: this.dependencies.eventRecorder.conversationId(context),
        userId: context.session.userId,
        flowName: flow.name,
        intent: flow.intent,
        slots: mergedSlots,
        status: "completed",
        metadata: flowVersion === undefined ? {} : { flowVersion }
      });
    } catch {
      await this.dependencies.eventRecorder.record(context, "flow_completed", { flowName: flow.name, error: "flow_result_persist_failed" });
    }

    const resumedFlow = this.dependencies.stack.resumePreviousFlow(context.session);

    if (resumedFlow !== undefined) {
      await this.dependencies.eventRecorder.record(context, "flow_resumed", { flowName: resumedFlow });
    }

    return reply;
  }

  private async stopToolFlow(flow: FlowDefinition, context: RuntimeContext, reason: "tool_denied" | "tool_failed"): Promise<void> {
    this.dependencies.fsm.complete(flow, context.session);
    await this.dependencies.eventRecorder.record(context, "flow_completed", { flowName: flow.name, reason });

    const resumedFlow = this.dependencies.stack.resumePreviousFlow(context.session);

    if (resumedFlow !== undefined) {
      await this.dependencies.eventRecorder.record(context, "flow_resumed", { flowName: resumedFlow });
    }
  }

  private resolveToolInput(input: Record<string, unknown>, context: RuntimeContext): Record<string, unknown> {
    const resolved: Record<string, unknown> = {};

    for (const [key, value] of Object.entries(input)) {
      if (typeof value !== "string") {
        if (value !== undefined && value !== null) resolved[key] = value;
        continue;
      }

      const references = [...value.matchAll(/\$slots\.([A-Za-z0-9_]+)/g)];
      if (references.length === 0) {
        resolved[key] = value;
        continue;
      }

      const slotValues = references.map((match) => {
        const slotName = match[1] ?? "";
        return context.session.activeFlow?.slots[slotName] ?? context.session.slots[slotName];
      });
      if (slotValues.some((slotValue) => slotValue === undefined || slotValue === null)) continue;

      if (references.length === 1 && references[0]?.[0] === value) {
        resolved[key] = slotValues[0];
        continue;
      }

      let index = 0;
      resolved[key] = value.replace(/\$slots\.([A-Za-z0-9_]+)/g, () => String(slotValues[index++]));
    }

    return resolved;
  }

  private hasValidOrderScope(input: Record<string, unknown>, context: RuntimeContext): boolean {
    const value = input.orderId;
    if (typeof value !== "string" && typeof value !== "number") return true;
    const orderId = String(value).trim();
    return context.session.referenceState.entities.some((entity) =>
      entity.kind === "order" &&
      entity.stableKey === orderId &&
      entity.tenantId === context.session.tenantId &&
      entity.userId === context.session.userId &&
      entity.sessionId === context.session.id
    );
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasCurrentProductField(product: Record<string, unknown>, field: string): boolean {
  if (["name", "spec", "price", "stock"].includes(field)) return typeof product[field] === "string" && String(product[field]).trim().length > 0;
  if (["material", "color", "size"].includes(field)) return currentProductAttribute(product, field as "material" | "color" | "size").length > 0;
  return false;
}

function currentProductField(product: Record<string, unknown>, field: string): string {
  if (["name", "spec", "price", "stock"].includes(field)) return String(product[field] ?? "");
  return currentProductAttribute(product, field as "material" | "color" | "size").join("、");
}

function productLabel(field: string): string {
  return { name: "名称", spec: "规格", price: "价格", stock: "库存", material: "材质", color: "颜色", size: "尺寸" }[field] ?? "商品信息";
}

type SanitizedToolFailureResult = {
  success: false;
  error: string;
  message: string;
  status?: number | undefined;
};
