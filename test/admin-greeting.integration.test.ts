import "dotenv/config";
import bcrypt from "bcryptjs";
import { createHash, randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import Fastify from "fastify";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { GreetingGeneratorInput } from "../src/admin/greeting-generator.js";
import { registerAdminRoutes } from "../src/admin/http/admin-routes.js";
import { createDatabase } from "../src/db/drizzle.js";
import {
  adminAccounts,
  adminSessions,
  conversationEvents,
  conversations,
  tenantAgents,
  tenantFlowVersions,
  tenantIntentVersions,
  tenants,
  users
} from "../src/db/schema/index.js";
import type { RuntimeService } from "../src/runtime/runtime.service.js";
import type { IncomingMessage } from "../src/types/message.js";

const runIntegration = process.env.RUN_INFRA_INTEGRATION === "1";
const suite = runIntegration ? describe.sequential : describe.skip;

suite("Admin Test 与 Greeting PostgreSQL 集成", () => {
  const suffix = randomUUID();
  const tenantId = `admin-greeting-${suffix}`;
  const otherTenantId = `admin-greeting-other-${suffix}`;
  const accountId = randomUUID();
  const platformAccountId = randomUUID();
  const disabledAccountId = randomUUID();
  const sessionToken = `admin-session-${suffix}`;
  const platformSessionToken = `platform-session-${suffix}`;
  const sessionHash = createHash("sha256").update(sessionToken).digest("hex");
  const platformSessionHash = createHash("sha256").update(platformSessionToken).digest("hex");
  const otherConversationId = randomUUID();
  const otherUserId = `other-user-${suffix}`;
  const database = createDatabase(process.env.DATABASE_URL ?? "postgres://integration-disabled");
  const handledMessages: IncomingMessage[] = [];
  const generatedInputs: GreetingGeneratorInput[] = [];
  const runtime = {
    handleMessage: vi.fn(async (message: IncomingMessage) => {
      handledMessages.push(message);
      return {reply: "测试回复", state: {sessionId: message.sessionId}};
    })
  } as unknown as RuntimeService;
  const greetingGenerator = {
    generate: vi.fn(async (input: GreetingGeneratorInput) => {
      generatedInputs.push(input);
      return `您好，我是${input.agentName}，很高兴为您服务。`;
    })
  };
  const platformLlmHealth = {
    status: () => ({
      intent: {configured: true, model: "intent-model", baseURL: "https://llm.test/v1", hasApiKey: true,
        capabilities: ["responses", "streaming", "strict_json_schema"]},
      customerChat: {configured: true, model: "chat-model", baseURL: "https://llm.test/v1", hasApiKey: true,
        capabilities: ["responses", "streaming"]}
    }),
    test: vi.fn(async (target: string) => ({output: target, capabilities: ["responses", "streaming"]}))
  };
  const intentDryRun = {
    recognize: vi.fn(async (requestedTenantId: string, text: string) => ({
      intent: "service_price_inquiry",
      confidence: 1,
      data: {text},
      source: "llm" as const,
      candidates: [{intent: "service_price_inquiry", confidence: 1}]
    }))
  };
  const app = Fastify({logger: false});

  beforeAll(async () => {
    const passwordHash = await bcrypt.hash("integration-pass", 4);
    await database.db.insert(tenants).values([
      {id: tenantId, name: "Greeting Test", settings: {businessContext: "提供企业软件咨询"}},
      {id: otherTenantId, name: "Other Tenant"}
    ]);
    await database.db.insert(adminAccounts).values([
      {
        id: accountId,
        email: `greeting-${suffix}@example.com`,
        passwordHash,
        role: "tenant_admin",
        tenantId,
        status: "active",
        displayName: "测试管理员"
      },
      {
        id: platformAccountId,
        email: `platform-${suffix}@example.com`,
        passwordHash,
        role: "platform_admin",
        tenantId: null,
        status: "active",
        displayName: "平台管理员"
      },
      {
        id: disabledAccountId,
        email: `disabled-${suffix}@example.com`,
        passwordHash,
        role: "tenant_admin",
        tenantId,
        status: "disabled",
        displayName: "停用管理员"
      }
    ]);
    await database.db.insert(adminSessions).values([
      {id: sessionHash, accountId, expiresAt: new Date(Date.now() + 60_000)},
      {id: platformSessionHash, accountId: platformAccountId, expiresAt: new Date(Date.now() + 60_000)}
    ]);
    await database.db.insert(tenantFlowVersions).values({
      tenantId,
      flowName: "greeting",
      version: 1,
      status: "published",
      definition: greetingFlow("已有自定义问候"),
      publishedAt: new Date()
    });
    await database.db.insert(users).values({tenantId: otherTenantId, id: otherUserId});
    await database.db.insert(conversations).values({
      id: otherConversationId,
      tenantId: otherTenantId,
      userId: otherUserId,
      channel: "admin-test",
      metadata: {isTest: true, source: "admin"}
    });
    await database.db.insert(conversationEvents).values({
      tenantId: otherTenantId,
      conversationId: otherConversationId,
      userId: otherUserId,
      sessionId: `admin-test:other:${suffix}`,
      type: "message_received",
      payload: {message: "其他租户敏感会话"}
    });
    await database.db.insert(tenantFlowVersions).values({
      tenantId: otherTenantId,
      flowName: "private-flow",
      version: 1,
      status: "published",
      definition: greetingFlow("其他租户 Flow"),
      publishedAt: new Date()
    });
    await registerAdminRoutes(app, {
      db: database.db,
      redisUrl: process.env.REDIS_URL ?? "redis://integration-disabled",
      runtime,
      greetingGenerator,
      platformLlmHealth: platformLlmHealth as never,
      intentDryRun
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await database.db.delete(adminSessions).where(eq(adminSessions.accountId, accountId));
    await database.db.delete(adminSessions).where(eq(adminSessions.accountId, platformAccountId));
    await database.db.delete(adminAccounts).where(eq(adminAccounts.id, accountId));
    await database.db.delete(adminAccounts).where(eq(adminAccounts.id, platformAccountId));
    await database.db.delete(adminAccounts).where(eq(adminAccounts.id, disabledAccountId));
    await database.db.delete(tenantIntentVersions).where(eq(tenantIntentVersions.tenantId, tenantId));
    await database.db.delete(conversationEvents).where(eq(conversationEvents.conversationId, otherConversationId));
    await database.db.delete(conversations).where(eq(conversations.id, otherConversationId));
    await database.db.delete(tenantFlowVersions).where(eq(tenantFlowVersions.tenantId, otherTenantId));
    await database.db.delete(users).where(and(eq(users.tenantId, otherTenantId), eq(users.id, otherUserId)));
    await database.db.delete(tenantFlowVersions).where(eq(tenantFlowVersions.tenantId, tenantId));
    await database.db.delete(tenantAgents).where(eq(tenantAgents.tenantId, tenantId));
    await database.db.delete(tenants).where(eq(tenants.id, tenantId));
    await database.db.delete(tenants).where(eq(tenants.id, otherTenantId));
    await database.client.end();
  });

  it("真实 Auth 会话和 Flow 校验满足安全契约", async () => {
    const wrongPassword = await app.inject({
      method: "POST",
      url: "/api/admin/auth/login",
      headers: {"content-type": "application/json"},
      payload: {email: `greeting-${suffix}@example.com`, password: "wrong-password"}
    });
    expect(wrongPassword.statusCode).toBe(401);
    expect(wrongPassword.json()).toMatchObject({code: "invalid_credentials", message: "邮箱或密码不正确"});

    const disabledLogin = await app.inject({
      method: "POST",
      url: "/api/admin/auth/login",
      headers: {"content-type": "application/json"},
      payload: {email: `disabled-${suffix}@example.com`, password: "integration-pass"}
    });
    expect(disabledLogin.statusCode).toBe(401);
    expect(disabledLogin.json()).toMatchObject({code: "invalid_credentials", message: "邮箱或密码不正确"});

    const login = await app.inject({
      method: "POST",
      url: "/api/admin/auth/login",
      headers: {"content-type": "application/json"},
      payload: {email: `greeting-${suffix}@example.com`, password: "integration-pass"}
    });
    expect(login.statusCode).toBe(200);
    const cookieHeader = login.headers["set-cookie"];
    const cookie = Array.isArray(cookieHeader) ? cookieHeader[0] : cookieHeader;
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
    const authCookie = cookie?.split(";")[0] ?? "";
    const me = await app.inject({method: "GET", url: "/api/admin/auth/me", headers: {cookie: authCookie}});
    expect(me.statusCode).toBe(200);

    const flowValidation = await app.inject({
      method: "POST",
      url: `/api/admin/flows/${encodeURIComponent(`${tenantId}:greeting`)}/validate`,
      headers: {cookie: authCookie, "content-type": "application/json"},
      payload: {yaml: "name: bad\nintent: bad\ninitial_state: missing\nstates:\n  done:\n    terminal: true"}
    });
    expect(flowValidation.statusCode).toBe(200);
    expect(flowValidation.json()).toMatchObject({ok: false});

    const logout = await app.inject({method: "POST", url: "/api/admin/auth/logout", headers: {cookie: authCookie}});
    expect(logout.statusCode).toBe(200);
    const expiredMe = await app.inject({method: "GET", url: "/api/admin/auth/me", headers: {cookie: authCookie}});
    expect(expiredMe.statusCode).toBe(401);
  });

  it("平台 LLM 状态、Tool Schema dry-run 和租户配置预检使用真实契约", async () => {
    const tenantHeaders = {cookie: `convo_admin_session=${sessionToken}`, "content-type": "application/json"};
    const platformHeaders = {cookie: `convo_admin_session=${platformSessionToken}`, "content-type": "application/json"};

    const forbiddenStatus = await app.inject({method: "GET", url: "/api/admin/providers/llm", headers: tenantHeaders});
    expect(forbiddenStatus.statusCode).toBe(403);

    const statusResponse = await app.inject({method: "GET", url: "/api/admin/providers/llm", headers: platformHeaders});
    expect(statusResponse.statusCode).toBe(200);
    expect(statusResponse.json()).toMatchObject({
      intent: {configured: true, model: "intent-model"},
      customerChat: {configured: true, model: "chat-model"}
    });

    const retiredLlmWrite = await app.inject({
      method: "PUT",
      url: "/api/admin/providers/llm",
      headers: platformHeaders,
      payload: {}
    });
    expect(retiredLlmWrite.statusCode).toBe(405);
    const retiredKnowledgeWrite = await app.inject({
      method: "PUT",
      url: "/api/admin/providers/knowledge",
      headers: platformHeaders,
      payload: {}
    });
    expect(retiredKnowledgeWrite.statusCode).toBe(410);

    const invalidTool = await app.inject({
      method: "POST",
      url: "/api/admin/tools/searchProducts/test",
      headers: tenantHeaders,
      payload: {input: {}}
    });
    expect(invalidTool.statusCode).toBe(200);
    expect(invalidTool.json()).toMatchObject({ok: false, dryRun: true});
    expect(invalidTool.json().error).toContain("query");

    const validTool = await app.inject({
      method: "POST",
      url: "/api/admin/tools/searchProducts/test",
      headers: tenantHeaders,
      payload: {input: {query: "灭鼠"}}
    });
    expect(validTool.statusCode).toBe(200);
    expect(validTool.json()).toMatchObject({
      ok: true,
      dryRun: true,
      result: {tool: "searchProducts", validatedInput: {query: "灭鼠"}}
    });

    await database.db.insert(tenantIntentVersions).values({
      tenantId,
      version: 1,
      status: "published",
      projectDescription: "测试业务",
      intents: [{
        intentCode: "greeting",
        name: "问候",
        description: "客户问候",
        keywords: ["你好"],
        examples: ["你好"],
        dataAttributes: []
      }],
      publishedAt: new Date()
    });
    const preflight = await app.inject({
      method: "POST",
      url: `/api/admin/tenants/${tenantId}/test`,
      headers: platformHeaders,
      payload: {}
    });
    expect(preflight.statusCode).toBe(200);
    const preflightBody = preflight.json() as {
      ok: boolean;
      steps: Array<{name: string; ok: boolean; detail?: string}>;
    };
    expect(preflightBody.steps.filter((step) => !step.ok)).toEqual([
      expect.objectContaining({name: "agent_identity", detail: "未设置默认机器人身份"})
    ]);
    expect(preflightBody.ok).toBe(false);
    expect(preflightBody.steps.map((step) => step.name)).toEqual([
      "tenant",
      "agent_identity",
      "published_flows",
      "published_intents",
      "tool_schemas",
      "platform_intent_llm",
      "platform_customer_chat_llm"
    ]);
  });

  it("真实 Intent dry-run 复用服务且租户管理员无法跨租户访问资源", async () => {
    const tenantHeaders = {cookie: `convo_admin_session=${sessionToken}`, "content-type": "application/json"};
    const platformHeaders = {cookie: `convo_admin_session=${platformSessionToken}`, "content-type": "application/json"};

    const recognition = await app.inject({
      method: "POST",
      url: `/api/admin/intents/recognize?tenantId=${otherTenantId}`,
      headers: tenantHeaders,
      payload: {text: "怎么收费"}
    });
    expect(recognition.statusCode).toBe(200);
    expect(recognition.json()).toMatchObject({
      ok: true,
      intent: "service_price_inquiry",
      source: "llm",
      data: {text: "怎么收费"}
    });
    expect(intentDryRun.recognize).toHaveBeenLastCalledWith(tenantId, "怎么收费");

    const updateIntent = await app.inject({
      method: "PUT",
      url: `/api/admin/intents/routing?tenantId=${otherTenantId}`,
      headers: tenantHeaders,
      payload: {
        tenantId: otherTenantId,
        defaultAdapter: "intento",
        intento: {model: "", projectDescription: "本租户更新"},
        rules: [{id: "greeting", intent: "greeting", adapter: "intento", examples: ["你好"]}]
      }
    });
    expect(updateIntent.statusCode).toBe(200);
    expect(updateIntent.json()).toMatchObject({tenantId});
    const otherIntentRows = await database.db.select().from(tenantIntentVersions)
      .where(eq(tenantIntentVersions.tenantId, otherTenantId));
    expect(otherIntentRows).toHaveLength(0);

    const flowRead = await app.inject({
      method: "GET",
      url: `/api/admin/flows/${encodeURIComponent(`${otherTenantId}:private-flow`)}`,
      headers: tenantHeaders
    });
    expect(flowRead.statusCode).toBe(403);

    const eventsRead = await app.inject({
      method: "GET",
      url: `/api/admin/conversations/${otherConversationId}/events`,
      headers: tenantHeaders
    });
    expect(eventsRead.statusCode).toBe(403);

    const deleteOther = await app.inject({
      method: "DELETE",
      url: `/api/admin/tenant-test/conversations/${otherConversationId}`,
      headers: tenantHeaders,
      payload: {}
    });
    expect(deleteOther.statusCode).toBe(404);
    const remaining = await database.db.select().from(conversations).where(eq(conversations.id, otherConversationId));
    expect(remaining).toHaveLength(1);

    const platformEvents = await app.inject({
      method: "GET",
      url: `/api/admin/conversations/${otherConversationId}/events`,
      headers: platformHeaders
    });
    expect(platformEvents.statusCode).toBe(200);
    expect(platformEvents.json()).toHaveLength(1);
  });

  it("保留已有 greeting，保存统一身份，并强制隔离 Admin Test Session", async () => {
    const headers = {cookie: `convo_admin_session=${sessionToken}`, "content-type": "application/json"};
    const settingsResponse = await app.inject({
      method: "GET",
      url: `/api/admin/tenant-test/settings?tenantId=${otherTenantId}`,
      headers
    });
    expect(settingsResponse.statusCode).toBe(200);
    expect(settingsResponse.json()).toMatchObject({tenantId, agentName: ""});
    expect(await greetingVersions()).toEqual([{version: 1, prompt: "已有自定义问候"}]);

    const blockedMessage = await app.inject({
      method: "POST",
      url: "/api/admin/tenant-test/messages",
      headers,
      payload: {message: "你好", sessionId: "customer-session"}
    });
    expect(blockedMessage.statusCode).toBe(409);
    expect(blockedMessage.json()).toMatchObject({code: "agent_identity_required"});

    const saveResponse = await app.inject({
      method: "PUT",
      url: "/api/admin/tenant-test/settings",
      headers,
      payload: {
        agentName: "小安客服",
        greetingReply: "您好，我是小安客服，很高兴为您服务。",
        identityReplyTemplate: "我是{{agentName}}",
        askCustomerLastNamePrompt: "",
        customerTitleSuffix: "总",
        collectCustomerLastName: false
      }
    });
    expect(saveResponse.statusCode).toBe(200);
    expect(saveResponse.json()).toMatchObject({tenantId, agentName: "小安客服"});
    const agents = await database.db.select().from(tenantAgents).where(and(
      eq(tenantAgents.tenantId, tenantId),
      eq(tenantAgents.isDefault, true)
    ));
    expect(agents).toHaveLength(1);
    expect(agents[0]?.displayName).toBe("小安客服");
    expect(await greetingVersions()).toEqual([
      {version: 1, prompt: "已有自定义问候"},
      {version: 2, prompt: "您好，我是小安客服，很高兴为您服务。"}
    ]);

    const generateResponse = await app.inject({
      method: "POST",
      url: "/api/admin/tenant-test/greeting/generate",
      headers,
      payload: {agentName: "小安客服"}
    });
    expect(generateResponse.statusCode).toBe(200);
    expect(generateResponse.json()).toEqual({greetingReply: "您好，我是小安客服，很高兴为您服务。"});
    expect(generatedInputs).toEqual([{
      agentName: "小安客服",
      businessContext: "提供企业软件咨询"
    }]);

    const messageResponse = await app.inject({
      method: "POST",
      url: "/api/admin/tenant-test/messages",
      headers,
      payload: {message: "你好", sessionId: "customer-session"}
    });
    expect(messageResponse.statusCode).toBe(200);
    expect(messageResponse.json().sessionId).toBe(`admin-test:${accountId}:customer-session`);
    expect(handledMessages).toEqual([expect.objectContaining({
      tenantId,
      userId: `admin-test:${accountId}`,
      sessionId: `admin-test:${accountId}:customer-session`,
      channel: "admin-test",
      metadata: {isTest: true, source: "admin", accountId}
    })]);

    const platformHeaders = {cookie: `convo_admin_session=${platformSessionToken}`, "content-type": "application/json"};
    const preflight = await app.inject({
      method: "POST",
      url: `/api/admin/tenants/${tenantId}/test`,
      headers: platformHeaders,
      payload: {}
    });
    const preflightBody = preflight.json() as {ok: boolean; steps: Array<{name: string; ok: boolean}>};
    expect(preflightBody.steps.filter((step) => !step.ok)).toEqual([]);
    expect(preflightBody.ok).toBe(true);
  });

  async function greetingVersions() {
    const rows = await database.db.select().from(tenantFlowVersions).where(and(
      eq(tenantFlowVersions.tenantId, tenantId),
      eq(tenantFlowVersions.flowName, "greeting")
    ));
    return rows.sort((a, b) => a.version - b.version).map((row) => ({
      version: row.version,
      prompt: row.definition.states.done?.prompt
    }));
  }
});

function greetingFlow(prompt: string) {
  return {
    name: "greeting",
    intent: "greeting",
    initial_state: "done",
    states: {done: {prompt, terminal: true}}
  };
}
