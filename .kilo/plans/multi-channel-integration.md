# 多渠道客服接入改造计划

> 当前范围决策（2026-08-13）：正式渠道以 LibreDesk 为主。企业微信客服和微信公众号暂缓，不纳入当前版本
> 的交付标准；已有企业微信代码保留但不继续扩展，微信公众号不实施。阶段 6、阶段 7 及相关 48 小时窗口、
> cursor、XML/加解密要求仅作为未来重新启用这些渠道时的参考。

## 目标

将当前 Conversational Workflow Engine 改造成统一的渠道消息引擎。当前正式交付：

- Libredesk

暂缓渠道：

- 企业微信客服
- 微信公众号

核心方向是统一内部消息模型、渠道适配器、异步队列和多租户配置。当前系统继续作为 AI 对话和业务流程引擎，外部客服平台只作为消息入口、坐席后台和消息触达通道。

## 当前项目依据

- 当前 `POST /api/chat` 是同步返回：controller 直接调用 `RuntimeService.handleMessage()`。
- 现有输入模型已包含 `userId`、`sessionId`、`tenantId`、`channel`、`message`、`metadata`。
- Runtime 内部已有 Redis session、PostgreSQL event store、用户表、flow result、FSM、slot、intent、tool 等能力。
- 项目已引入 `ioredis`，后续接 Redis 队列成本较低。
- 当前已有租户字段，但还缺租户配置表、渠道凭证表、渠道会话映射和严格的跨租户用户唯一约束。

## 推荐方案

采用“统一消息核心，渠道只做适配”的方案。

不推荐为 Libredesk、企业微信客服、微信公众号分别写三套完整业务流程，因为这会导致重复代码、AI 逻辑分叉和后续维护成本上升。

推荐架构：

```text
Libredesk Webhook
企业微信客服 Callback
微信公众号 Callback
        |
        v
Channel Webhook Controller
        | 验签 / 解密 / 解析
        v
Normalized Message
        |
        v
Message Queue
        |
        v
Runtime Worker
        | 调用现有 RuntimeService.handleMessage()
        v
Outbound Message
        |
        v
ChannelAdapter.send()
        |
        +-- Libredesk API
        +-- 企业微信客服 send_msg
        +-- 微信公众号客服消息 / 被动回复
```

## 阶段 1：统一消息模型

新增内部标准模型：

```ts
type ChannelType = "libredesk" | "wecom_kf" | "wechat_official" | "api";

type NormalizedIncomingMessage = {
  tenantId: string;
  channel: ChannelType;
  userId: string;
  sessionId: string;
  messageId: string;
  text: string;
  raw: unknown;
  metadata: Record<string, unknown>;
};
```

字段映射：

| 内部字段 | Libredesk | 企业微信客服 | 微信公众号 |
| --- | --- | --- | --- |
| `tenantId` | inbox / instance config | corpId / openKfId | appId |
| `userId` | contact.external_user_id | external_userid | FromUserName openid |
| `sessionId` | conversation.uuid | open_kfid + external_userid | openid 或 openid + scene |
| `messageId` | message.uuid | msgid | MsgId |
| `text` | text_content | text.content | Content |

该模型只表达当前系统真正需要处理的消息，不直接泄漏各平台原始字段。原始 payload 存入 `raw`，方便审计和排障。

## 阶段 2：渠道适配器接口

新增统一接口：

```ts
interface ChannelAdapter {
  verify(request: unknown): Promise<boolean>;
  normalize(payload: unknown): Promise<NormalizedIncomingMessage[]>;
  send(message: OutboundMessage): Promise<void>;
}
```

建议目录：

```text
src/channels/libredesk/libredesk.adapter.ts
src/channels/wecom-kf/wecom-kf.adapter.ts
src/channels/wechat-official/wechat-official.adapter.ts
```

职责边界：

| 渠道 | 入站方式 | 出站方式 |
| --- | --- | --- |
| Libredesk | webhook `message.created` | `POST /api/v1/conversations/{uuid}/messages` |
| 企业微信客服 | callback 通知后 `sync_msg` 拉消息 | `POST /cgi-bin/kf/send_msg` |
| 微信公众号 | POST XML / 加密 XML | 被动回复 XML 或客服消息 API |

## 阶段 3：异步队列和 Worker

当前同步链路需要改成：

```text
Webhook 收到消息
  -> 验签
  -> 记录 raw event
  -> 入队
  -> 立即返回 200 / success
```

worker 处理流程：

```text
取消息
  -> 去重
  -> 转换为现有 IncomingMessage
  -> runtime.handleMessage()
  -> 调用对应 ChannelAdapter.send()
```

推荐使用 `BullMQ + Redis` 或 `Redis Streams`。项目已有 `ioredis`，第一版使用 BullMQ 的实现成本最低。

关键要求：

- 同一个 `sessionId` 的消息尽量串行处理，避免上下文错乱。
- 不同用户可以并发处理。
- webhook 必须快速返回，不能等待 LLM、DB、工具调用和第三方发送接口。
- 失败消息进入重试队列；多次失败后至少保留 BullMQ failed Job，独立死信队列按运维规模后续启用。

## 阶段 4：多租户配置

不建议把三类渠道凭证写死在 `.env` 中。`.env` 只保留系统级默认配置，租户级渠道配置进入数据库。

建议新增表：

```text
tenants
channel_integrations
channel_conversations
channel_message_receipts
outbound_messages
```

核心字段：

```text
tenants:
  id
  name
  status

channel_integrations:
  id
  tenant_id
  channel
  external_id
  config_encrypted
  enabled

channel_conversations:
  tenant_id
  channel
  internal_session_id
  external_conversation_id
  external_user_id
  metadata

channel_message_receipts:
  tenant_id
  channel
  external_message_id
  direction
  status

outbound_messages:
  id
  tenant_id
  channel
  external_conversation_id
  content
  status
  retry_count
```

需要重点修正：当前 `users.id` 是单主键，但代码逻辑是按 `tenantId + userId` 查询用户。未来外部平台的用户 ID 在不同租户下可能重复，建议改为复合唯一：

```text
unique(tenant_id, external_user_id)
```

## 阶段 5：Libredesk 接入

Libredesk 是三类渠道里最简单的一类，因为它提供标准 HTTP API 和 webhook。

流程：

```text
Libredesk message.created webhook
  -> 验 X-Libredesk-Signature
  -> 过滤 sender_type=contact
  -> 入队
  -> AI 回复
  -> POST /api/v1/conversations/{uuid}/messages
```

注意事项：

- 不处理 `sender_type=agent` 的消息，避免机器人回复触发自己造成死循环。
- 使用 `message.uuid` 做幂等。
- 发回 Libredesk 时使用 `sender_type=agent`。
- API 认证使用 Libredesk Agent API key 和 secret。
- Libredesk webhook 文档要求快速响应，且失败不会自动重试，因此本系统必须自行入队和持久化。

## 阶段 6：企业微信客服接入（暂缓）

企业微信客服不是直接在 webhook 中携带完整消息并同步回复，而是先通知有新消息，再调用 `sync_msg` 拉取消息。

流程：

```text
企业微信 callback kf_msg_or_event
  -> 验签 / 解密
  -> 获取 token / open_kfid
  -> 入队 sync_msg 任务
  -> worker 调 sync_msg 拉消息
  -> AI 回复
  -> send_msg 发回 external_userid
```

注意事项：

- `sync_msg` 的 `next_cursor` 必须保存，避免重复拉取或漏消息。
- callback 中的 `token` 有效期有限，需要尽快拉取。
- 用户主动发消息后 48 小时内可发客服消息。
- 每次用户消息最多下发 5 条。
- `send_msg` 返回成功不代表最终送达，需要处理发送失败事件。
- 需要保存 `open_kfid`、`external_userid`、`msgid`、`cursor` 等渠道元数据。

## 阶段 7：微信公众号接入（暂缓）

微信公众号比 Libredesk 更容易踩超时和回复窗口限制。

流程：

```text
公众号 POST XML
  -> 验签 / 解密
  -> 如果是 URL 校验，返回 echostr
  -> 如果是用户消息，入队
  -> 立即返回 success 或空响应
  -> worker 处理后用客服消息 API 发回
```

注意事项：

- 被动回复要求快速返回，AI 生成不适合阻塞在被动回复链路里。
- 第一版建议统一走异步客服消息 API，避免同步 AI 超时。
- 客服消息也有 48 小时窗口限制。
- 超过窗口不能随意触达用户，需要使用模板消息、订阅消息等合规方式。
- 需要支持明文模式、兼容模式和安全模式。
- XML 解析和加解密必须隔离在微信公众号 adapter 内，不能污染 Runtime 核心。

## 阶段 8：幂等、重试、限流和审计

本阶段针对当前正式使用的 LibreDesk 链路。企业微信和微信公众号特有约束不在当前范围。

优先级说明：

- 入站幂等、出站重试、同用户顺序处理：当前生产链路的基础要求。
- 发送结果状态记录：建议在需要后台追踪“待发送/已发送/失败”或进行失败补偿前实施。
- 死信队列（DLQ）：建议在消息量增加、需要人工重放最终失败消息时实施；当前 BullMQ 已保留失败 Job，
  可作为第一阶段运维入口，不强制立即新增独立 DLQ Queue。
- 每渠道限流、每租户并发限制：建议在出现第三方 API 频率限制、队列堆积或多租户资源争抢时实施；
  当前单一 LibreDesk、低流量部署不作为上线阻断项。

当前基础要求：

- 入站 `messageId` 去重。
- 出站 `outboundMessageId` 去重。
- 发送失败重试。
- 每用户顺序处理。
- raw event 审计记录。

按规模启用的可靠性增强：

- 独立死信队列和人工重放入口。
- 每渠道限流。
- 每租户并发限制。
- 发送结果状态持久化。

关键策略：

- `messageId + tenantId + channel` 作为入站幂等键。
- `outbound_messages.id` 作为出站幂等键。
- 对 LLM 调用、第三方发送接口和 DB 写入分别设置超时。
- 出现不可恢复错误时记录事件，不阻塞后续消息。

## 阶段 9：保留现有 `/api/chat`

建议保留当前 `/api/chat` 作为调试渠道，但将其纳入统一消息模型。

第一阶段可以保留同步调试模式：

```text
/api/chat -> RuntimeService.handleMessage() -> HTTP 返回
```

正式渠道统一走：

```text
/api/chat async -> channel=api -> 入队 -> worker -> 返回结果查询或 webhook
```

保留调试接口的价值：

- 本地测试 Runtime。
- 自动化测试不依赖外部平台。
- 快速复现用户消息处理逻辑。

## 推荐实施顺序

1. 新增统一消息模型。
2. 新增渠道适配器接口和 registry。
3. 引入队列和 worker。
4. 把 `/api/chat` 纳入统一消息管线，但保留同步调试模式。
5. 先接 Libredesk，验证 webhook -> AI -> API 回复闭环。
6. 企业微信客服暂缓；重新启用时处理 `sync_msg`、cursor、48 小时窗口和发送失败事件。
7. 微信公众号暂缓；重新启用时处理 XML、加解密、URL 校验和客服消息窗口。
8. 按 LibreDesk 实际规模补齐会话映射、发送状态和消息幂等持久化。
9. 在出现实际容量或运维需求时增加限流、独立 DLQ 和运维指标。

## MVP 范围

第一版不建议一次做完整三渠道，推荐先交付最小闭环：

- `NormalizedIncomingMessage`
- `OutboundMessage`
- `ChannelAdapter`
- `BullMQ worker`
- `Libredesk webhook`
- `Libredesk sendMessage`
- `messageId` 去重
- 简单 `tenantId + channel` 配置
- 保留当前 Runtime 核心逻辑不变

企业微信客服和微信公众号暂缓；只有产品范围重新确认后才继续实施。

## 风险与规避

| 风险 | 影响 | 规避 |
| --- | --- | --- |
| webhook 同步等待 AI | 外部平台超时、重试或丢消息 | 统一入队，快速返回 |
| 多平台用户 ID 冲突 | 会话串租户、数据污染 | 使用 `tenantId + channel + externalUserId` 作为业务唯一键 |
| 机器人自触发死循环 | 消息无限回复 | 过滤 agent / bot 自己发送的消息 |
| 企业微信和公众号 48 小时窗口 | 回复失败 | 保存用户最近活跃时间，超窗走人工或合规模板能力 |
| 队列堆积 | 回复延迟 | 先监控 failed/waiting Job；达到实际容量后增加租户限流、worker 扩展和独立 DLQ |
| 第三方 API 失败 | 消息丢失 | 当前使用 BullMQ 重试和 failed Job；需要业务级追踪时再增加出站持久化和结果回写 |
| 凭证泄漏 | 安全事故 | 凭证加密存储，日志脱敏 |

## 最终结论

应按“渠道入口 + 异步队列 + Runtime Worker + 渠道发送适配器”的架构改造。

```text
当前系统 = AI 对话引擎
Libredesk / 企业微信客服 / 微信公众号 = 渠道入口
队列 worker = 解耦层
ChannelAdapter = 出入口适配层
```

该架构可以同时适配三类渠道，并为后续接入钉钉、飞书、WhatsApp、Telegram 等渠道保留扩展空间。
