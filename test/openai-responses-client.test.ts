import { afterEach, describe, expect, it, vi } from "vitest";
import { streamOpenAIResponse } from "../src/llm/openai-responses-client.js";

describe("streamOpenAIResponse", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([400, 401, 429, 500])("reports HTTP %i response details", async (status) => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("upstream failure", { status })));

    await expect(streamOpenAIResponse({}, { model: "test-model", input: "hello" }))
      .rejects.toThrow(`HTTP ${status}: upstream failure`);
  });

  it("reports failed and incomplete terminal events", async () => {
    const failed = createEventStream([
      { type: "response.failed", response: { error: { message: "model failed" } } }
    ]);
    const incomplete = createEventStream([
      { type: "response.incomplete", response: { incomplete_details: { reason: "max_output_tokens" } } }
    ]);
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(failed)
      .mockResolvedValueOnce(incomplete);
    vi.stubGlobal("fetch", fetchMock);

    await expect(streamOpenAIResponse({}, { model: "test-model", input: "hello" }))
      .rejects.toThrow("model failed");
    await expect(streamOpenAIResponse({}, { model: "test-model", input: "hello" }))
      .rejects.toThrow("Responses API 输出不完整: max_output_tokens");
  });

  it("parses CRLF events when a UTF-8 character crosses chunks", async () => {
    const encoder = new TextEncoder();
    const bytes = encoder.encode(
      `data: ${JSON.stringify({ type: "response.output_text.delta", delta: "你好" })}\r\n\r\n` +
      `data: ${JSON.stringify({ type: "response.completed" })}\r\n\r\n`
    );
    const chineseByte = bytes.findIndex((value) => value >= 0x80);
    const response = new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(bytes.slice(0, chineseByte + 1));
        controller.enqueue(bytes.slice(chineseByte + 1));
        controller.close();
      }
    }), { headers: { "Content-Type": "text/event-stream" } });
    vi.stubGlobal("fetch", vi.fn(async () => response));

    await expect(streamOpenAIResponse({}, { model: "test-model", input: "hello" })).resolves.toBe("你好");
  });

  it("parses nested non-streaming output content", async () => {
    const response = new Response(JSON.stringify({
      status: "completed",
      output: [{ content: [
        { type: "refusal", refusal: "ignored" },
        { type: "output_text", text: "nested output" }
      ] }]
    }), { headers: { "Content-Type": "application/json" } });
    vi.stubGlobal("fetch", vi.fn(async () => response));

    await expect(streamOpenAIResponse({}, { model: "test-model", input: "hello" }))
      .resolves.toBe("nested output");
  });

  it.each(["queued", "in_progress", undefined])("rejects non-streaming status %s", async (status) => {
    const response = new Response(JSON.stringify({
      ...(status === undefined ? {} : {status}),
      output_text: "premature"
    }), { headers: { "Content-Type": "application/json" } });
    vi.stubGlobal("fetch", vi.fn(async () => response));

    await expect(streamOpenAIResponse({}, { model: "test-model", input: "hello" }))
      .rejects.toThrow(`Responses API 非流式响应状态无效: ${status ?? "missing"}`);
  });

  it("rejects an empty SSE body", async () => {
    const response = new Response(null, { headers: { "Content-Type": "text/event-stream" } });
    vi.stubGlobal("fetch", vi.fn(async () => response));

    await expect(streamOpenAIResponse({}, { model: "test-model", input: "hello" }))
      .rejects.toThrow("Responses API 返回空响应流");
  });

  it("rejects a stream that ends without response.completed", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => createEventStream([
      { type: "response.output_text.delta", delta: "partial" }
    ], false)));

    await expect(streamOpenAIResponse({}, { model: "test-model", input: "hello" }))
      .rejects.toThrow("Responses API 响应流未正常完成");
  });
});

function createEventStream(events: unknown[], completed = false): Response {
  const encoder = new TextEncoder();
  const allEvents = completed ? [...events, {type: "response.completed"}] : events;
  const content = allEvents.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
  return new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(content));
      controller.close();
    }
  }), { headers: { "Content-Type": "text/event-stream" } });
}
