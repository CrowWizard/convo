import { afterEach, describe, expect, it, vi } from "vitest";
import { OpenAICompatibleCustomerChatProvider } from "../src/agent/customer-chat-provider.js";
import { createRuntimeContext, createSessionState } from "../src/runtime/runtime-context.js";
import { message } from "./helpers.js";

describe("OpenAICompatibleCustomerChatProvider", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("orders the main system, safe state, history and current user message", async () => {
    const fetchMock = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(JSON.stringify({
      choices: [{ message: { content: "收到" } }]
    })));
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
    const provider = new OpenAICompatibleCustomerChatProvider({
      model: "test-model",
      baseURL: "https://model.test/v1"
    });

    await expect(provider.reply("当前问题", context)).resolves.toBe("收到");

    const request = fetchMock.mock.calls[0]?.[1] as RequestInit;
    const body = JSON.parse(String(request.body)) as { messages: Array<{ role: string; content: string }> };
    expect(body.messages.map((item) => item.role)).toEqual(["system", "system", "user", "assistant", "user"]);
    expect(body.messages.slice(2)).toEqual([
      { role: "user", content: "历史问题原文" },
      { role: "assistant", content: "历史回答原文" },
      { role: "user", content: "当前问题" }
    ]);
    expect(body.messages[1]?.content).toContain("当前会话上下文");
    expect(body.messages[1]?.content).toContain('"references":[{"display":"商铺灭鼠","kind":"service"}]');
    expect(JSON.stringify(body.messages)).not.toContain("secretTool");
    expect(JSON.stringify(body.messages)).not.toContain("internal-subject");
    expect(body.messages.filter((item) => item.content === "当前问题")).toHaveLength(1);
  });

  it("omits the state system message when safe state is absent", async () => {
    const fetchMock = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(JSON.stringify({
      choices: [{ message: { content: "收到" } }]
    })));
    vi.stubGlobal("fetch", fetchMock);
    const incoming = message("本轮问题");
    const context = createRuntimeContext(
      incoming,
      createSessionState(incoming),
      { id: "user-1", tenantId: "tenant-1", profile: {} }
    );
    context.temp.customerChatContext = { history: [], historyStatus: "empty" };
    const provider = new OpenAICompatibleCustomerChatProvider({ model: "test-model" });

    await provider.reply("本轮问题", context);

    const request = fetchMock.mock.calls[0]?.[1] as RequestInit;
    const body = JSON.parse(String(request.body)) as { messages: Array<{ role: string; content: string }> };
    expect(body.messages.map((item) => item.role)).toEqual(["system", "user"]);
  });
});
