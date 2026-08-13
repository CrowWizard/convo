export type OpenAIResponsesInputItem = {
  role: "system" | "user" | "assistant";
  content: string;
};

export type OpenAIJsonSchemaFormat = {
  type: "json_schema";
  name: string;
  strict: true;
  schema: Record<string, unknown>;
};

export type OpenAIResponsesRequest = {
  model: string;
  input: string | OpenAIResponsesInputItem[];
  temperature?: number;
  text?: { format: OpenAIJsonSchemaFormat };
};

export type OpenAIResponsesClientConfig = {
  baseURL?: string;
  apiKey?: string;
  timeoutMs?: number;
};

export async function streamOpenAIResponse(
  config: OpenAIResponsesClientConfig,
  request: OpenAIResponsesRequest
): Promise<string> {
  const baseURL = config.baseURL ?? "https://api.openai.com/v1";
  const url = `${baseURL.replace(/\/+$/, "")}/responses`;
  const headers: Record<string, string> = {
    Accept: "text/event-stream",
    "Content-Type": "application/json"
  };

  if (config.apiKey !== undefined && config.apiKey.length > 0) {
    headers.Authorization = `Bearer ${config.apiKey}`;
  }

  const response = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify({ ...request, stream: true }),
    ...(config.timeoutMs === undefined ? {} : { signal: AbortSignal.timeout(config.timeoutMs) })
  });

  if (!response.ok) {
    const rawText = await response.text();
    throw new Error(`HTTP ${response.status}: ${rawText.slice(0, 200)}`);
  }

  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("text/event-stream")) {
    return readCompletedResponse(await response.json());
  }

  if (response.body === null) {
    throw new Error("Responses API 返回空响应流");
  }

  return readEventStream(response.body);
}

async function readEventStream(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let output = "";
  let completed = false;

  while (true) {
    const { done, value } = await reader.read();
    buffer = `${buffer}${decoder.decode(value, { stream: !done })}`.replaceAll("\r\n", "\n");
    const events = buffer.split("\n\n");
    buffer = events.pop() ?? "";

    for (const event of events) {
      const parsed = readEvent(event);
      output += parsed.delta;
      completed ||= parsed.completed;
    }

    if (done) break;
  }

  if (buffer.trim().length > 0) {
    const parsed = readEvent(buffer);
    output += parsed.delta;
    completed ||= parsed.completed;
  }

  if (!completed) throw new Error("Responses API 响应流未正常完成");
  return output.trim();
}

function readEvent(event: string): { delta: string; completed: boolean } {
  const data = event.split("\n")
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trimStart())
    .join("\n");

  if (data.length === 0 || data === "[DONE]") return { delta: "", completed: false };

  const payload = JSON.parse(data) as {
    type?: string;
    delta?: string;
    error?: { message?: string };
    response?: {
      error?: { message?: string };
      incomplete_details?: { reason?: string };
    };
  };

  if (payload.type === "response.output_text.delta") {
    return { delta: payload.delta ?? "", completed: false };
  }

  if (payload.type === "error" || payload.type === "response.failed") {
    throw new Error(payload.error?.message ?? payload.response?.error?.message ?? "Responses API 流式调用失败");
  }

  if (payload.type === "response.incomplete") {
    const reason = payload.response?.incomplete_details?.reason;
    throw new Error(reason === undefined ? "Responses API 输出不完整" : `Responses API 输出不完整: ${reason}`);
  }

  return { delta: "", completed: payload.type === "response.completed" };
}

function readCompletedResponse(value: unknown): string {
  if (typeof value !== "object" || value === null) return "";
  const response = value as {
    status?: string;
    error?: { message?: string };
    incomplete_details?: { reason?: string };
    output_text?: string;
    output?: Array<{ content?: Array<{ type?: string; text?: string }> }>;
  };

  if (response.status === "failed") {
    throw new Error(response.error?.message ?? "Responses API 调用失败");
  }

  if (response.status === "incomplete") {
    const reason = response.incomplete_details?.reason;
    throw new Error(reason === undefined ? "Responses API 输出不完整" : `Responses API 输出不完整: ${reason}`);
  }

  if (response.status !== "completed") {
    throw new Error(`Responses API 非流式响应状态无效: ${response.status ?? "missing"}`);
  }

  if (typeof response.output_text === "string") return response.output_text.trim();

  return (response.output ?? [])
    .flatMap((item) => item.content ?? [])
    .filter((item) => item.type === "output_text" && typeof item.text === "string")
    .map((item) => item.text)
    .join("")
    .trim();
}
