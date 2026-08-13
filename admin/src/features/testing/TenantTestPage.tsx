import { PageHeader, FieldGroup } from "@/components/page";
import { AsyncBoundary } from "@/components/state-view";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Textarea } from "@/components/ui/input";
import type { ConversationEvent, TenantDialogueSettings, TenantTestMessageResult } from "@/lib/contracts";
import { adminEndpoints } from "@/lib/endpoints";
import { useAsync, useMutation } from "@/lib/use-async";
import { useActiveTenant } from "@/lib/use-tenant";
import { MessageSquare, RefreshCw, Send, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

const HISTORY_PAGE_SIZE = 5;

type TestTurn = {
  message: string;
  reply: string;
  sessionId: string;
  latencyMs?: number;
};

export function TenantTestPage() {
  const { activeTenantId } = useActiveTenant();
  const settings = useAsync((signal) => adminEndpoints.getTenantDialogueSettings(activeTenantId, signal), [activeTenantId]);
  const conversations = useAsync(
    (signal) => adminEndpoints.listTenantTestConversations(activeTenantId, signal),
    [activeTenantId]
  );
  const send = useMutation<TenantTestMessageResult>();
  const save = useMutation<TenantDialogueSettings>();
  const generateGreeting = useMutation<{greetingReply: string}>();
  const removeConversation = useMutation<{ ok: boolean }>();
  const [message, setMessage] = useState("你好");
  const [sessionId, setSessionId] = useState(() => createSessionId());
  const [draft, setDraft] = useState<TenantDialogueSettings | undefined>(undefined);
  const [currentTurns, setCurrentTurns] = useState<TestTurn[]>([]);
  const [selectedConversationId, setSelectedConversationId] = useState<string | undefined>(undefined);
  const [visibleHistoryTurns, setVisibleHistoryTurns] = useState(HISTORY_PAGE_SIZE);
  const selectedEvents = useAsync(
    (signal) => selectedConversationId === undefined
      ? Promise.resolve([])
      : adminEndpoints.listConversationEvents(selectedConversationId, signal),
    [selectedConversationId]
  );

  useEffect(() => {
    if (settings.data !== undefined) setDraft(settings.data);
  }, [settings.data]);

  useEffect(() => {
    setSessionId(createSessionId());
    setCurrentTurns([]);
    setSelectedConversationId(undefined);
    send.reset();
  }, [activeTenantId, send.reset]);

  const canSend = message.trim().length > 0 && !send.submitting;
  const selectedTurns = useMemo(() => toTestTurns(selectedEvents.data ?? []), [selectedEvents.data]);
  const visibleSelectedTurns = selectedTurns.slice(Math.max(0, selectedTurns.length - visibleHistoryTurns));
  const canLoadMoreHistory = visibleSelectedTurns.length < selectedTurns.length;

  useEffect(() => {
    setVisibleHistoryTurns(HISTORY_PAGE_SIZE);
  }, [selectedConversationId]);

  return (
    <>
      <PageHeader
        title="测试"
        description="用受控 admin-test 渠道验证真实回复效果，并维护租户默认问候、身份回答与称呼收集话术。"
      />

      <div className="mt-5 grid gap-5 xl:grid-cols-[minmax(0,1.1fr)_minmax(360px,0.9fr)]">
        <Card>
          <CardHeader>
            <CardTitle>试聊</CardTitle>
            <CardDescription>测试消息会标记为 admin-test，不进入普通客户会话列表。</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <FieldGroup label="测试消息" helper="复用真实运行时，适合验证问候、身份问题、业务 Flow 和工具回复。">
              <Textarea
                rows={4}
                value={message}
                onChange={(event) => setMessage(event.target.value)}
                placeholder="输入一条客户消息，例如：你好 / 你是谁 / Claude 有么 / 我姓王"
              />
            </FieldGroup>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="primary"
                disabled={!canSend}
                onClick={async () => {
                  const outgoing = message.trim();
                  const result = await send.submit(() =>
                    adminEndpoints.sendTenantTestMessage({ message: outgoing, sessionId }, activeTenantId)
                  );
                  if (result === undefined) return;
                  setCurrentTurns((items) => [...items, {
                    message: outgoing,
                    reply: result.reply,
                    sessionId: result.sessionId,
                    latencyMs: result.latencyMs
                  }]);
                  conversations.reload();
                }}
              >
                <Send size={16} />
                {send.submitting ? "发送中..." : "发送测试消息"}
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  setSessionId(createSessionId());
                  setCurrentTurns([]);
                  setSelectedConversationId(undefined);
                  send.reset();
                }}
              >
                <RefreshCw size={16} />
                重置会话
              </Button>
               <Badge variant={selectedConversationId === undefined ? "outline" : "secondary"}>
                 {selectedConversationId === undefined ? "新会话" : "继续此会话"} · session: {sessionId}
               </Badge>
              {send.error ? <span className="text-xs text-destructive">{send.error.message}</span> : null}
            </div>

            {currentTurns.length > 0 ? (
              <div className="space-y-3 rounded-lg border bg-muted/20 p-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-medium">当前试聊</h3>
                  <span className="text-xs text-muted-foreground">{currentTurns.length} 轮</span>
                </div>
                {currentTurns.map((item, index) => (
                  <TestTurnView key={`${item.sessionId}:${index}`} turn={item} />
                ))}
              </div>
            ) : null}

            <AsyncBoundary loading={conversations.loading} error={conversations.error} data={conversations.data} onRetry={conversations.reload}>
              {(items) => (
                <div className="border-t pt-4">
                  <div className="mb-3 flex items-center justify-between">
                    <h3 className="text-sm font-medium">最近测试记录</h3>
                    <Button variant="ghost" size="sm" onClick={conversations.reload}>刷新</Button>
                  </div>
                  {items.length === 0 ? (
                    <p className="text-sm text-muted-foreground">暂无测试记录。</p>
                  ) : (
                    <div className="space-y-2">
                      {items.map((item) => (
                        <div key={item.id}>
                        <div
                           className={`flex w-full items-center justify-between rounded-md border px-3 py-2 text-left text-sm transition-colors hover:bg-muted/40 ${selectedConversationId === item.id ? "rounded-t-md rounded-b-none bg-primary/15" : ""}`}
                          role="button"
                          tabIndex={0}
                            onClick={() => {
                              const isSelected = selectedConversationId === item.id;
                              setSelectedConversationId(isSelected ? undefined : item.id);
                              setSessionId(isSelected ? createSessionId() : item.id);
                              setCurrentTurns([]);
                              send.reset();
                            }}
                          onKeyDown={(event) => {
                             if (event.key === "Enter" || event.key === " ") {
                               event.preventDefault();
                                const isSelected = selectedConversationId === item.id;
                                setSelectedConversationId(isSelected ? undefined : item.id);
                                setSessionId(isSelected ? createSessionId() : item.id);
                                setCurrentTurns([]);
                               send.reset();
                             }
                          }}
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            <MessageSquare size={14} className="shrink-0 text-muted-foreground" />
                            <span className="font-mono text-xs">{item.id.slice(0, 8)}</span>
                          </span>
                           <span className="flex items-center gap-2">
                             <span className="text-muted-foreground">{new Date(item.updatedAt).toLocaleString()}</span>
                             <Button
                              variant="ghost"
                              size="sm"
                              className="text-destructive hover:text-destructive"
                              disabled={removeConversation.submitting}
                              onClick={async (event) => {
                                event.stopPropagation();
                                const result = await removeConversation.submit(() =>
                                  adminEndpoints.deleteTenantTestConversation(item.id, activeTenantId)
                                );
                                if (result === undefined) return;
                                 if (selectedConversationId === item.id) {
                                   setSelectedConversationId(undefined);
                                   setSessionId(createSessionId());
                                 }
                                conversations.reload();
                              }}
                            >
                              <Trash2 size={14} />
                              删除
                            </Button>
                          </span>
                          </div>
                         {selectedConversationId === item.id ? (
                             <div className="-mt-2 rounded-b-md border border-t-0 rounded-b-md bg-primary/5 p-4">
                             <AsyncBoundary
                               loading={selectedEvents.loading}
                               error={selectedEvents.error}
                               data={selectedTurns}
                               onRetry={selectedEvents.reload}
                             >
                               {(turns) => turns.length === 0 ? (
                                 <p className="text-sm text-muted-foreground">这条测试记录暂无可展示的问答内容。</p>
                               ) : (
                                 <div className="space-y-3">
                                   <div className="flex items-center justify-between gap-2">
                                     <h3 className="text-sm font-medium">测试记录内容</h3>
                                     <span className="text-xs text-muted-foreground">
                                       显示 {visibleSelectedTurns.length} / {turns.length} 轮
                                     </span>
                                   </div>
                                   {canLoadMoreHistory ? (
                                     <Button
                                       variant="ghost"
                                       size="sm"
                                       className="w-full"
                                       onClick={(event) => {
                                         event.stopPropagation();
                                         setVisibleHistoryTurns((count) => count + HISTORY_PAGE_SIZE);
                                       }}
                                     >
                                       继续加载 5 轮
                                     </Button>
                                   ) : null}
                                   {visibleSelectedTurns.map((turn, index) => (
                                     <TestTurnView key={`${turn.sessionId}:${index}`} turn={turn} />
                                    ))}
                                 </div>
                               )}
                             </AsyncBoundary>
                            </div>
                          ) : null}
                        </div>
                        ))}
                    </div>
                  )}
                  {removeConversation.error ? <p className="mt-2 text-xs text-destructive">{removeConversation.error.message}</p> : null}

                </div>
              )}
            </AsyncBoundary>
          </CardContent>
        </Card>

        <AsyncBoundary loading={settings.loading} error={settings.error} data={draft} onRetry={settings.reload}>
          {(value) => (
            <Card>
              <CardHeader>
                <CardTitle>基础话术设置</CardTitle>
                <CardDescription>保存问候语会同步生成并发布 greeting Flow。</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                <FieldGroup label="机器人身份" helper="必填。问候语、身份回答和 AI 自由回复统一使用这个名称。">
                  <Input
                    value={value.agentName}
                    onChange={(event) => setDraft({ ...value, agentName: event.target.value })}
                    placeholder="例如：小安客服"
                  />
                </FieldGroup>
                <FieldGroup label="默认问候回复" helper="必须与机器人身份一致，保存后同步发布 greeting Flow。">
                  <Textarea
                    rows={4}
                    value={value.greetingReply}
                    onChange={(event) => setDraft({ ...value, greetingReply: event.target.value })}
                  />
                </FieldGroup>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="outline"
                    disabled={generateGreeting.submitting || value.agentName.trim().length === 0}
                    onClick={() => generateGreeting.submit(async () => {
                      const result = await adminEndpoints.generateTenantGreeting({agentName: value.agentName}, activeTenantId);
                      setDraft({...value, greetingReply: result.greetingReply});
                      return result;
                    })}
                  >
                    {generateGreeting.submitting ? "生成中..." : "AI 生成问候语"}
                  </Button>
                  {generateGreeting.error ? <span className="text-xs text-destructive">{generateGreeting.error.message}</span> : null}
                </div>
                <FieldGroup label="身份回复模板" helper="支持 {{agentName}}，例如：我是{{agentName}}。">
                  <Input
                    value={value.identityReplyTemplate}
                    onChange={(event) => setDraft({ ...value, identityReplyTemplate: event.target.value })}
                  />
                </FieldGroup>
                <FieldGroup label="问姓追加话术" helper="首轮业务回复后非阻塞追加，留空则不追加。">
                  <Input
                    value={value.askCustomerLastNamePrompt}
                    onChange={(event) => setDraft({ ...value, askCustomerLastNamePrompt: event.target.value })}
                  />
                </FieldGroup>
                <FieldGroup label="称呼后缀" helper="用户回复姓氏后用于确认，例如：王总。">
                  <Input
                    value={value.customerTitleSuffix}
                    onChange={(event) => setDraft({ ...value, customerTitleSuffix: event.target.value })}
                  />
                </FieldGroup>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={value.collectCustomerLastName}
                    onChange={(event) => setDraft({ ...value, collectCustomerLastName: event.target.checked })}
                  />
                  <span>启用通用称呼收集</span>
                </label>
                <div className="flex items-center gap-2">
                  <Button
                    variant="primary"
                    disabled={save.submitting || value.agentName.trim().length === 0 ||
                      !value.identityReplyTemplate.includes("{{agentName}}") ||
                      !value.greetingReply.includes(value.agentName.trim())}
                    onClick={() => save.submit(async () => {
                      const result = await adminEndpoints.putTenantDialogueSettings(value, activeTenantId);
                      setDraft(result);
                      settings.reload();
                      return result;
                    })}
                  >
                    {save.submitting ? "保存中..." : "保存话术"}
                  </Button>
                  {save.result ? <Badge variant="success">已保存</Badge> : null}
                  {save.error ? <span className="text-xs text-destructive">{save.error.message}</span> : null}
                  {value.agentName.trim().length > 0 && !value.greetingReply.includes(value.agentName.trim())
                    ? <span className="text-xs text-destructive">问候语必须包含完整机器人身份</span>
                    : null}
                </div>
                <p className="text-xs text-muted-foreground">当前租户：{value.tenantId} · 最近更新：{value.updatedAt}</p>
              </CardContent>
            </Card>
          )}
        </AsyncBoundary>
      </div>
    </>
  );
}

 function createSessionId(): string {
   return createBrowserId();
}

function createBrowserId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }

  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0"));
    return `${hex.slice(0, 4).join("")}-${hex.slice(4, 6).join("")}-${hex.slice(6, 8).join("")}-${hex.slice(8, 10).join("")}-${hex.slice(10).join("")}`;
  }

  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function TestTurnView({ turn }: { turn: TestTurn }) {
  return (
    <div className="space-y-2 rounded-md bg-background p-3 shadow-sm">
      <div className="max-w-[85%] rounded-md border bg-card px-3 py-2 text-sm leading-6">
        <p className="mb-1 text-xs text-muted-foreground">客户</p>
        <p className="whitespace-pre-wrap">{turn.message}</p>
      </div>
      <div className="ml-auto max-w-[85%] rounded-md bg-primary px-3 py-2 text-sm leading-6 text-primary-foreground">
        <p className="mb-1 text-xs opacity-75">回复{turn.latencyMs === undefined ? "" : ` · ${turn.latencyMs}ms`}</p>
        <p className="whitespace-pre-wrap">{turn.reply}</p>
      </div>
    </div>
  );
}

function toTestTurns(events: ConversationEvent[]): TestTurn[] {
  const turns: TestTurn[] = [];
  let pendingMessage: string | undefined;
  let pendingSessionId = "";

  for (const event of [...events].sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt))) {
    if (event.kind === "message_received") {
      const message = event.payload.message;
      if (typeof message === "string" && message.trim().length > 0) {
        pendingMessage = message;
        pendingSessionId = typeof event.payload.sessionId === "string" ? event.payload.sessionId : event.conversationId;
      }
      continue;
    }

    if (event.kind !== "reply_sent" || pendingMessage === undefined) continue;
    const reply = event.payload.reply;
    if (typeof reply !== "string" || reply.trim().length === 0) continue;
    turns.push({ message: pendingMessage, reply, sessionId: pendingSessionId });
    pendingMessage = undefined;
  }

  return turns;
}
