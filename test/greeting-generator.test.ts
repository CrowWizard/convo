import {afterEach, describe, expect, it, vi} from "vitest";
import {OpenAIGreetingGenerator} from "../src/admin/greeting-generator.js";

describe("OpenAIGreetingGenerator", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("使用固定机器人身份生成问候语", async () => {
    const fetchMock = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
      streamingResponse("您好，我是小安客服，很高兴为您服务。"));
    vi.stubGlobal("fetch", fetchMock);
    const generator = new OpenAIGreetingGenerator({model: "test-model", apiKey: "test-key"});

    await expect(generator.generate({
      agentName: "小安客服",
      personaPrompt: "自然、专业",
      businessContext: "提供企业软件咨询"
    })).resolves.toBe("您好，我是小安客服，很高兴为您服务。");
    const request = fetchMock.mock.calls[0]?.[1] as RequestInit;
    const body = JSON.parse(String(request.body)) as {
      stream: boolean;
      input: Array<{role: string; content: string}>;
    };
    expect(body.stream).toBe(true);
    expect(body.input[0]?.content).toContain("机器人固定身份是“小安客服”");
    expect(body.input[1]?.content).toContain("提供企业软件咨询");
  });

  it("拒绝 AI 改写或遗漏机器人身份", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => streamingResponse("您好，请问有什么可以帮您？")));
    const generator = new OpenAIGreetingGenerator({model: "test-model", apiKey: "test-key"});

    await expect(generator.generate({agentName: "小安客服"}))
      .rejects.toThrow("AI 生成的问候语未包含固定客服身份");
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
