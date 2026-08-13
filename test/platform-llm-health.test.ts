import {afterEach, describe, expect, it, vi} from "vitest";
import {PlatformLlmHealthService} from "../src/admin/platform-llm-health.js";

describe("PlatformLlmHealthService", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("报告全局配置状态且不暴露 API Key", () => {
    const service = new PlatformLlmHealthService(
      {model: "intent-model", apiKey: "intent-secret", baseURL: "https://intent.test/v1"},
      {model: "chat-model", apiKey: "chat-secret"}
    );

    expect(service.status()).toEqual({
      intent: {
        configured: true,
        model: "intent-model",
        baseURL: "https://intent.test/v1",
        hasApiKey: true,
        capabilities: ["responses", "streaming", "strict_json_schema"]
      },
      customerChat: {
        configured: true,
        model: "chat-model",
        baseURL: "https://api.openai.com/v1",
        hasApiKey: true,
        capabilities: ["responses", "streaming"]
      }
    });
    expect(JSON.stringify(service.status())).not.toContain("secret");
  });

  it("真实测试 Intento 的 Responses Streaming 和 strict JSON Schema 请求", async () => {
    const fetchMock = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
      streamingResponse('{"ok":true}'));
    vi.stubGlobal("fetch", fetchMock);
    const service = new PlatformLlmHealthService(
      {model: "intent-model", apiKey: "secret", baseURL: "https://intent.test/v1"},
      {}
    );

    await expect(service.test("intent")).resolves.toMatchObject({
      capabilities: ["responses", "streaming", "strict_json_schema"]
    });
    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://intent.test/v1/responses");
    const request = fetchMock.mock.calls[0]?.[1] as RequestInit;
    const body = JSON.parse(String(request.body)) as {
      stream: boolean;
      text: {format: {type: string; strict: boolean; name: string}};
    };
    expect(body.stream).toBe(true);
    expect(body.text.format).toMatchObject({type: "json_schema", strict: true, name: "platform_llm_health"});
  });

  it("拒绝未完整配置的目标", async () => {
    const service = new PlatformLlmHealthService({}, {});

    await expect(service.test("customer_chat")).rejects.toThrow("CustomerChat LLM 未配置完整");
  });
});

function streamingResponse(text: string): Response {
  const encoder = new TextEncoder();
  const content = [
    {type: "response.output_text.delta", delta: text},
    {type: "response.completed"}
  ].map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
  return new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(content));
      controller.close();
    }
  }), {headers: {"Content-Type": "text/event-stream"}});
}
