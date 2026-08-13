import { afterEach, describe, expect, it, vi } from "vitest";
import { OpenAIResponsesCustomerChatProvider } from "../src/agent/customer-chat-provider.js";
import { createRuntimeContext, createSessionState } from "../src/runtime/runtime-context.js";
import { message } from "./helpers.js";

function streamingResponse(deltas: string[]): Response {
  const encoder = new TextEncoder();
  const events = deltas.map((delta) =>
    `event: response.output_text.delta\ndata: ${JSON.stringify({ type: "response.output_text.delta", delta })}\n\n`
  ).join("") + `data: ${JSON.stringify({ type: "response.completed" })}\n\n`;
  return new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(events));
      controller.close();
    }
  }), { headers: { "Content-Type": "text/event-stream" } });
}

describe("OpenAIResponsesCustomerChatProvider", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("orders the main system, safe state, history and current user message", async () => {
    const fetchMock = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
      streamingResponse(["收", "到"]));
    vi.stubGlobal("fetch", fetchMock);
    const incoming = message("当前问题");
    const context = createRuntimeContext(
      incoming,
      createSessionState(incoming),
      { id: "user-1", tenantId: "tenant-1", profile: {} }
    );
    context.temp.customerChatContext = {
      history: [
        { role: "user", content: "历史问题原文" },
        { role: "assistant", content: "历史回答原文" }
      ],
      state: {
        slots: { service_need: "灭鼠" },
        references: [{ kind: "service", display: "商铺灭鼠" }],
        userSignal: {
          signals: ["side_question"],
          isInterruptingActiveFlow: false,
          isAnsweringActiveSlot: false
        }
      },
      historyStatus: "available"
    };
    context.temp.toolResults = { secretTool: { price: "1 元" } };
    context.temp.knowledgeResults = [{ internal: "知识原文" }];
    context.temp.commercialEvidence = [{
      id: "evidence-1",
      claim: "listed_price",
      subject: { tenantId: "tenant-1", subjectKey: "internal-subject" },
      classification: "tenant_tool_result",
      status: "authoritative",
      value: { amount: "1", currency: "CNY" },
      source: { sourceId: "source-1", toolName: "secretTool" },
      observedAt: "2026-08-13T00:00:00.000Z",
      constraints: []
    }];
    const provider = new OpenAIResponsesCustomerChatProvider({
      model: "test-model",
      baseURL: "https://model.test/v1"
    });

    await expect(provider.reply("当前问题", context)).resolves.toBe("收到");

    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://model.test/v1/responses");
    const request = fetchMock.mock.calls[0]?.[1] as RequestInit;
    const body = JSON.parse(String(request.body)) as {
      input: Array<{ role: string; content: string }>;
      stream: boolean;
    };
    expect(body.stream).toBe(true);
    expect(body).not.toHaveProperty("temperature");
    expect(body.input.map((item) => item.role)).toEqual(["system", "system", "user", "assistant", "user"]);
    expect(body.input.slice(2)).toEqual([
      { role: "user", content: "历史问题原文" },
      { role: "assistant", content: "历史回答原文" },
      { role: "user", content: "当前问题" }
    ]);
    expect(body.input[1]?.content).toContain("当前会话上下文");
    expect(body.input[1]?.content).toContain('"references":[{"display":"商铺灭鼠","kind":"service"}]');
    expect(JSON.stringify(body.input)).not.toContain("secretTool");
    expect(JSON.stringify(body.input)).not.toContain("internal-subject");
    expect(body.input.filter((item) => item.content === "当前问题")).toHaveLength(1);
  });

  it("omits the state system message when safe state is absent", async () => {
    const fetchMock = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
      streamingResponse(["收到"]));
    vi.stubGlobal("fetch", fetchMock);
    const incoming = message("本轮问题");
    const context = createRuntimeContext(
      incoming,
      createSessionState(incoming),
      { id: "user-1", tenantId: "tenant-1", profile: {} }
    );
    context.temp.customerChatContext = { history: [], historyStatus: "empty" };
    const provider = new OpenAIResponsesCustomerChatProvider({ model: "test-model" });

    await provider.reply("本轮问题", context);

    const request = fetchMock.mock.calls[0]?.[1] as RequestInit;
    const body = JSON.parse(String(request.body)) as { input: Array<{ role: string; content: string }> };
    expect(body.input.map((item) => item.role)).toEqual(["system", "user"]);
  });

  it("rejects incomplete streamed responses instead of returning partial text", async () => {
    const encoder = new TextEncoder();
    const events = [
      { type: "response.output_text.delta", delta: "截断内容" },
      { type: "response.incomplete", response: { incomplete_details: { reason: "max_output_tokens" } } }
    ].map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
    const fetchMock = vi.fn(async () => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(events));
        controller.close();
      }
    }), { headers: { "Content-Type": "text/event-stream" } }));
    vi.stubGlobal("fetch", fetchMock);
    const incoming = message("本轮问题");
    const context = createRuntimeContext(
      incoming,
      createSessionState(incoming),
      { id: "user-1", tenantId: "tenant-1", profile: {} }
    );
    const provider = new OpenAIResponsesCustomerChatProvider({ model: "test-model" });

    await expect(provider.reply("本轮问题", context)).resolves.toBeUndefined();
  });
});
