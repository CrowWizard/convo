import type { ZodType } from "zod";

/*
 * Admin API client — single fetch wrapper.
 * Cookie 会话由后端 httpOnly Set-Cookie 管理；前端只负责携带 credentials。
 */

const API_PREFIX = "/api/admin";
const TOKEN_STORAGE_KEY = "convo-admin:admin-token";
export const ADMIN_UNAUTHORIZED_EVENT = "convo-admin:unauthorized";

export class AdminApiError extends Error {
  public constructor(
    message: string,
    public readonly status: number,
    public readonly payload: unknown
  ) {
    super(message);
    this.name = "AdminApiError";
  }
}

export const adminTokenStore = {
  get(): string | null {
    if (typeof window === "undefined") return null;
    return window.localStorage.getItem(TOKEN_STORAGE_KEY);
  },
  set(token: string): void {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
  },
  clear(): void {
    if (typeof window === "undefined") return;
    window.localStorage.removeItem(TOKEN_STORAGE_KEY);
  }
};

type RequestOptions = {
  method?: "GET" | "POST" | "PUT" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
};

async function request<T>(path: string, schema: ZodType<T>, options: RequestOptions = {}): Promise<T> {
  const { method = "GET", body, signal } = options;
  const headers: Record<string, string> = {
    Accept: "application/json"
  };
  if (body !== undefined) headers["Content-Type"] = "application/json";

  let response: Response;
  try {
    response = await fetch(`${API_PREFIX}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      credentials: "include",
      signal
    });
  } catch (cause) {
    if (cause instanceof DOMException && cause.name === "AbortError") throw cause;
    throw new AdminApiError("网络请求失败，请检查后端是否可达", 0, { cause: String(cause) });
  }

  if (response.status === 401) {
    if (typeof window !== "undefined" && path !== "/auth/me" && path !== "/auth/login") {
      window.dispatchEvent(new CustomEvent(ADMIN_UNAUTHORIZED_EVENT));
    }
    throw new AdminApiError("登录已过期，请重新登录", 401, null);
  }

  let json: unknown = null;
  const text = await response.text();
  if (text.length > 0) {
    try {
      json = JSON.parse(text);
    } catch {
      json = text;
    }
  }

  if (!response.ok) {
    const message =
      typeof json === "object" && json !== null && "message" in json && typeof (json as { message: unknown }).message === "string"
        ? (json as { message: string }).message
        : `请求失败 (${response.status})`;
    throw new AdminApiError(message, response.status, json);
  }

  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    throw new AdminApiError("响应结构不符合契约（前后端类型漂移）", response.status, parsed.error.format());
  }
  return parsed.data;
}

/* Convenience verbs */
export const api = {
  get: <T>(path: string, schema: ZodType<T>, signal?: AbortSignal) => request(path, schema, { method: "GET", signal }),
  post: <T>(path: string, schema: ZodType<T>, body?: unknown, signal?: AbortSignal) =>
    request(path, schema, { method: "POST", body, signal }),
  put: <T>(path: string, schema: ZodType<T>, body?: unknown, signal?: AbortSignal) =>
    request(path, schema, { method: "PUT", body, signal }),
  del: <T>(path: string, schema: ZodType<T>, signal?: AbortSignal) => request(path, schema, { method: "DELETE", signal })
};
