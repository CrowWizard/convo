import { randomUUID } from "node:crypto";
import type { RuntimeContext } from "../runtime/runtime-context.js";
import { slotReferenceSpecs } from "./slot-reference-spec.js";
import type { ReferenceEntity, ReferenceKind } from "./reference-types.js";

const MAX_ENTITIES = 50;
const MAX_BATCHES = 5;
const MAX_BATCH_ENTITIES = 20;

export class ReferenceRegistrar {
  public registerSlots(context: RuntimeContext, slotNames?: string[]): ReferenceEntity[] {
    const entities: ReferenceEntity[] = [];
    const specs = slotNames === undefined
      ? Object.entries(slotReferenceSpecs)
      : slotNames.flatMap((slotName) => {
          const spec = slotReferenceSpecs[slotName];
          return spec === undefined ? [] : [[slotName, spec] as const];
        });
    for (const [slotName, spec] of specs) {
      const value = context.session.activeFlow?.slots[slotName] ?? context.session.slots[slotName];
      if (typeof value !== "string" && typeof value !== "number") continue;
      const display = String(value).trim();
      if (display.length === 0) continue;
      entities.push(this.upsert(context, spec.kind, display, display, spec.sensitivity, { origin: "user", slotName }));
    }
    return entities;
  }

  public registerProducts(
    context: RuntimeContext,
    result: unknown,
    toolName: string,
    presented: boolean | string
  ): ReferenceEntity[] {
    if (!isRecord(result) || !Array.isArray(result.results)) return [];
    const entities = result.results.flatMap((item) => this.registerProduct(context, item, toolName));
    const presentedEntities = typeof presented === "string"
      ? entities
          .map((entity) => ({ entity, index: presented.indexOf(entity.display) }))
          .filter((item) => item.index >= 0)
          .sort((left, right) => left.index - right.index)
          .map((item) => item.entity)
      : presented ? entities : [];
    if (presentedEntities.length > 0) this.createBatch(context, presentedEntities.map((entity) => entity.id));
    return entities;
  }

  public focusProductDetail(context: RuntimeContext, result: unknown, toolName: string): ReferenceEntity | undefined {
    if (!isRecord(result) || result.found !== true) return undefined;
    const entity = this.registerProduct(context, result.product, toolName)[0];
    if (entity !== undefined) context.session.referenceState.focus = { entityId: entity.id, kind: entity.kind };
    return entity;
  }

  private registerProduct(context: RuntimeContext, value: unknown, toolName: string): ReferenceEntity[] {
    if (!isRecord(value) || typeof value.id !== "string" || typeof value.name !== "string") return [];
    return [this.upsert(context, "product", value.id, value.name, "low", {
      origin: "tool",
      toolName,
      turnId: context.temp.turnId
    }, isRecord(value.referenceHints) ? value.referenceHints : isRecord(value.referenceAttributes) ? value.referenceAttributes : undefined)];
  }

  private upsert(
    context: RuntimeContext,
    kind: ReferenceKind,
    stableKey: string,
    display: string,
    sensitivity: ReferenceEntity["sensitivity"],
    source: ReferenceEntity["source"],
    attributes?: Record<string, unknown>
  ): ReferenceEntity {
    const now = new Date().toISOString();
    const existing = context.session.referenceState.entities.find((entity) => entity.kind === kind && entity.stableKey === stableKey);
    if (existing !== undefined) {
      existing.tenantId = context.session.tenantId;
      existing.userId = context.session.userId;
      existing.sessionId = context.session.id;
      existing.display = display;
      existing.attributes = attributes ?? existing.attributes;
      existing.locatorAttributes = attributes ?? existing.locatorAttributes;
      existing.source = source;
      existing.lastMentionedAt = now;
      const state = context.session.referenceState;
      state.sequence += 1;
      state.entities = [...state.entities.filter((entity) => entity.id !== existing.id), existing];
      return existing;
    }
    const entity: ReferenceEntity = {
      id: randomUUID(),
      tenantId: context.session.tenantId,
      userId: context.session.userId,
      sessionId: context.session.id,
      kind,
      stableKey,
      display,
      attributes,
      locatorAttributes: attributes,
      source,
      sensitivity,
      createdAt: now,
      lastMentionedAt: now
    };
    context.session.referenceState.entities.push(entity);
    context.session.referenceState.sequence += 1;
    this.evict(context);
    return entity;
  }

  private createBatch(context: RuntimeContext, entityIds: string[]): void {
    context.session.referenceState.presentationBatches.push({ id: randomUUID(), kind: "product", entityIds: entityIds.slice(0, MAX_BATCH_ENTITIES), createdAt: new Date().toISOString() });
    context.session.referenceState.presentationBatches = context.session.referenceState.presentationBatches.slice(-MAX_BATCHES);
  }

  private evict(context: RuntimeContext): void {
    const state = context.session.referenceState;
    if (state.entities.length <= MAX_ENTITIES) return;
    const retained = state.entities.slice(-MAX_ENTITIES);
    const retainedIds = new Set(retained.map((entity) => entity.id));
    state.entities = retained;
    state.presentationBatches = state.presentationBatches
      .map((batch) => ({ ...batch, entityIds: batch.entityIds.filter((id) => retainedIds.has(id)) }))
      .filter((batch) => batch.entityIds.length > 0);
    if (state.focus !== undefined && !retainedIds.has(state.focus.entityId)) delete state.focus;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
