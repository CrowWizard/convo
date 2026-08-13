# 可嵌入客服 Web 前端方案

> 状态：已完成并归档。当前采用 LibreDesk 官方 live chat Widget 和坐席后台，本项目只维护 Webhook、
> Runtime 与 Agent API 桥接。原自研 iframe/Shadow DOM Widget 方案已取消，不纳入后续待办；Widget 的安装、
> 主题、可信域名和使用说明直接采用 LibreDesk 官方文档，本项目只记录桥接所需的 Webhook/API 配置。
> 人工接管的 tag、team、custom attribute 同步属于可选运营增强，不影响本方案完成状态。

## 目标

为现有 Conversational Workflow Engine 增加第一版可嵌入第三方网站的客服前端。前端以“访客咨询前台”为核心形态，直接复用现有 `POST /api/chat`、Flow DSL、产品目录、测试额度和商务留资流程。

## 当前项目依据

- 后端是 Node.js 22 + TypeScript + Fastify，当前只暴露 `GET /health` 和 `POST /api/chat`。
- `POST /api/chat` 输入包含 `userId`、`sessionId`、`tenantId`、`channel`、`message`、`metadata`，返回 `reply` 和公开 `state`。
- 现有 flow 已覆盖产品查询、测试额度、批量采购、物流和退货。
- 现有业务数据偏向 AI 模型通道售前咨询，例如 Claude、GPT、Gemini、Seedance、CCAMX。
- 当前没有浏览器前端、静态资源托管、CORS、认证或运营查询接口。

## LibreDesk 调研结论

LibreDesk 是 self-hosted omnichannel customer support desk，已内置 live chat widget、匿名访客会话、JWT 身份校验、可信嵌入域名、WebSocket 实时消息、坐席后台、Webhook 和 Agent API。

关键发现：

- LibreDesk 的 widget 嵌入代码已经是标准 script 形态：`window.LibredeskSettings` + `widget.js`。
- Widget 请求的是 LibreDesk 自己的 `/api/v1/widget/chat/*` 和 `/widget/ws`，不能直接改成当前项目的 `POST /api/chat`。
- LibreDesk 支持 `message.created`、`conversation.created` 等 Webhook，可把访客消息推送给外部系统。
- LibreDesk 支持 Agent API，可用 `POST /api/v1/conversations/{cuuid}/messages` 把机器人回复写回会话。
- LibreDesk 仓库许可证是 AGPL-3.0；如果修改并通过网络提供服务，需要评估开源合规义务。作为独立未修改服务集成，风险低很多。

因此，若目标是“可嵌入别人网站的客服前端 + 坐席后台”，优先使用 LibreDesk，当前项目只做自动回复/业务流程引擎更划算。

## 更新后的推荐方案

采用“LibreDesk 负责客服前端和坐席后台，当前项目负责 Agent Runtime，新增桥接层”。

商业化部署推荐采用“客户自部署 LibreDesk + 我方 SaaS 后端”的边界：

```text
客户自有环境：LibreDesk、PostgreSQL、Redis、widget、坐席后台
我方环境：Conversational Workflow Engine、租户配置、产品/Flow 管理后台、计费与运营能力
连接方式：LibreDesk Webhook -> 我方 SaaS；我方 SaaS -> LibreDesk Agent API
```

该模型的优势：

- 客户拥有客服数据和客服基础设施，符合 self-hosted 定位。
- 我方不修改 LibreDesk 源码，只使用公开配置、Webhook 和 API，AGPL 传染风险更低。
- 我方 SaaS 后端和管理后台是独立作品，不需要因为集成 LibreDesk API 就自动开源。
- 后续可为客户提供代部署、配置、运维、升级和桥接服务。
- 如果客户要求私有化，也可以把我方引擎以独立服务部署到客户环境，但仍不改 LibreDesk。

需要保留的合规边界：

- 不把 LibreDesk 源码复制进我方闭源仓库。
- 不分发修改版 LibreDesk，除非准备按 AGPL 提供修改源码。
- 不移除 LibreDesk 原有版权、许可和源码入口提示。
- 不把 LibreDesk 与我方后端编译或链接成一个不可分割的闭源程序。
- API key、Webhook secret 只存服务端，不能下发到客户网站或浏览器。

消息路径：

```text
访客网站 -> LibreDesk widget -> LibreDesk conversation/message
                                  |
                                  v
                           LibreDesk webhook
                                  |
                                  v
                    当前项目 /api/integrations/libredesk/webhook
                                  |
                                  v
                         RuntimeService.handleMessage
                                  |
                                  v
                       LibreDesk Agent API 写回回复
                                  |
                                  v
                         访客 widget / 坐席后台
```

这样可以省掉自研 widget、WebSocket、匿名访客、坐席后台、可信域名配置和基础客服 UI。

## 原自研方案（已取消）

该方案原本用于“不采用 LibreDesk”时自行实现 hosted iframe Widget。当前已确定使用 LibreDesk 官方 Widget，
因此不再实现 loader script、iframe React app、`web_widget` channel、静态托管和 Widget UI 测试。

嵌入方只需要加入一段脚本：

```html
<script
  src="https://客服域名/widget.js"
  data-tenant-id="novaris"
  data-title="在线咨询"
  data-position="bottom-right"
></script>
```

`widget.js` 在宿主网站创建固定定位的 iframe，iframe 加载同域托管的 React widget 页面。widget 页面在 iframe 内调用当前服务的 `/api/chat`。

## 方案对比

### 方案 A：iframe widget（历史备选，不实施）

优点：

- CSS 和 JS 与宿主站强隔离，不容易被客户网站样式污染。
- widget iframe 与后端 API 同源部署时不需要复杂 CORS。
- 可统一升级，客户只保留一段 script。
- 更适合第三方网站嵌入和多租户配置。

缺点：

- 与宿主页面深度联动需要 `postMessage`。
- iframe 尺寸、移动端安全区域和焦点管理要专门处理。

适用场景：第三方网站客服、售前咨询、跨站点复用组件。

### 方案 B：Shadow DOM 直嵌 Web Component

优点：

- DOM 更贴近宿主页面，视觉融合度更高。
- 不需要 iframe 通信层。

缺点：

- 仍可能受宿主 CSP、全局事件、字体加载和网络策略影响。
- 直接跨域调用 `/api/chat` 时需要配置 CORS。
- 依赖冲突和调试成本高于 iframe。

适用场景：主要嵌入自家站点，且需要深度定制宿主页面交互。

### 方案 C：完整网站前台

优点：

- 更适合官网、SEO、产品落地页。
- 页面叙事能力更强。

缺点：

- 不满足“嵌入别人网站”的首要诉求。
- 上线周期和设计范围更大。

适用场景：后续需要官网、定价页、案例页时再补。

## LibreDesk 集成第一版范围

### 用户体验

- 使用 LibreDesk 官方 live chat widget 嵌入客户网站。
- 访客消息进入 LibreDesk conversation。
- 当前 Agent Runtime 自动回复常见售前咨询、产品查询、测试额度、批量采购等 flow。
- 坐席可在 LibreDesk 后台看到完整会话，并在必要时人工接管。
- 当引擎无法处理或需要人工时，桥接层停止自动回复，并给会话打标签或分配团队。

### 桥接层技术实现

- 新增 LibreDesk webhook endpoint，例如 `POST /api/integrations/libredesk/webhook`。
- 验证 `X-Libredesk-Signature` HMAC-SHA256，拒绝签名缺失或不匹配请求。
- 只处理 `message.created` 中来自 contact/visitor 的公开文本消息，忽略 agent/bot outgoing 消息，避免消息回环。
- 映射会话：`sessionId = conversation_uuid`，`userId = contact_id` 或 `external_user_id`，`tenantId` 根据 inbox 或配置映射。
- 调用当前 `RuntimeService.handleMessage`，`channel = libredesk_livechat`。
- 使用 LibreDesk API key/secret 调用 `POST /api/v1/conversations/{cuuid}/messages` 写回机器人回复。
- 回复消息带 `echo_id` 或固定标记，后续 webhook 收到时可快速忽略。
- 将 flow 状态、意图、slot 摘要写入 LibreDesk custom attributes 或 tags，便于坐席识别上下文。

### 配置项

- `LIBREDESK_BASE_URL`
- `LIBREDESK_API_KEY`
- `LIBREDESK_API_SECRET`
- `LIBREDESK_WEBHOOK_SECRET`
- `LIBREDESK_INBOX_TENANT_MAP`，用于 inbox 到 tenantId 的映射
- `LIBREDESK_BOT_AGENT_ID`，可选，用于标识机器人坐席

### 风险与注意事项

- Webhook 文档说明失败投递不会自动重试，因此桥接 endpoint 必须快速返回，并把耗时处理异步化或保证幂等。
- 必须防回环，只消费访客 incoming 消息，忽略自己通过 Agent API 写回的消息。
- AGPL-3.0 需要合规评估，建议优先不改 LibreDesk 源码，通过配置、Webhook 和 API 集成。
- LibreDesk 的 API key/secret 只能放服务端环境变量，绝不能下发到浏览器。
- 如果要让机器人和人工无缝接管，需要定义明确的 handoff 规则。

## 自研 widget 第一版范围（已取消）

### 用户体验

- 右下角悬浮客服入口，默认收起为气泡。
- 展开后显示聊天面板，支持桌面端和移动端全屏/半屏适配。
- 首屏提供简短欢迎语和快捷入口：查询模型通道、申请测试额度、跑量商务、联系人工。
- 消息气泡展示用户输入和机器人回复。
- 发送中、失败重试、网络异常、后端 400 校验失败有明确状态。
- 本地持久化 `sessionId` 和匿名 `userId`，同一访客刷新后延续会话。

### 技术实现

- 新增 Vite + React + TypeScript 前端目录，例如 `web/widget`。
- 新增 widget loader 脚本，例如构建产物 `widget.js`。
- Fastify 增加静态资源托管，将构建后的 widget app 和 loader script 对外暴露。
- iframe 页面读取 URL 参数或 `postMessage` 配置，获得 `tenantId`、标题、主题、位置等配置。
- iframe 内调用 `POST /api/chat`，请求 `channel` 固定为 `web_widget`。
- 使用浏览器 `localStorage` 维护 `sessionId` 和 `userId`，按 `tenantId` 隔离。

### API 适配

- 第一版可以复用现有 `/api/chat`，不必新增业务 API。
- 建议增加请求来源元数据：`metadata.url`、`metadata.referrer`、`metadata.pageTitle`、`metadata.widgetVersion`。
- 若 widget iframe 与 API 不同源，才新增受控 CORS 配置。

### 安全与隔离

- `tenantId` 仅作为租户路由标识，不作为权限凭证。
- loader script 不内置密钥、Token 或私有配置。
- iframe 使用最小权限，不请求摄像头、麦克风、定位等敏感能力。
- 对嵌入参数做白名单校验，避免将任意字符串注入 DOM。

## 建议 UI 方向

使用偏产品工具的克制视觉，而不是传统“蓝白客服插件”。场景是假设访客在客户官网浏览 AI API 通道、价格和并发信息，需要快速判断是否能测试或跑量。

- 色彩：深墨绿色/石墨灰中性底，配一个高识别度的电光青或酸橙色作为操作强调。
- 排版：消息内容优先保证中文可读性，正文行长控制，快捷入口使用短句。
- 结构：避免堆叠卡片，首屏用紧凑的“问题轨道”或 chip 入口承载常见意图。
- 动效：气泡展开和消息进入使用轻量 ease-out，避免弹跳和过度装饰。

## 实施步骤

以下步骤属于已取消的自研方案，仅保留历史参考，不再执行。

1. 确认 widget 嵌入协议：script 属性、默认配置、iframe URL 参数、`postMessage` 消息类型。
2. 增加前端工程：Vite React TypeScript、构建脚本、最小样式系统。
3. 实现聊天状态：匿名用户/session 生成、消息列表、发送队列、错误重试。
4. 实现 widget shell：悬浮气泡、展开面板、移动端布局、快捷入口。
5. 增加 Fastify 静态资源托管：输出 `/widget.js` 和 `/widget/` 页面。
6. 对接 `/api/chat`：请求/响应类型复用后端契约，补充 `metadata`。
7. 增加基础测试：前端核心状态单测或组件测试、后端 build、现有 Vitest 回归。
8. 更新 README：增加嵌入代码、配置项、部署说明和本地调试方式。
9. 记录 `operations-log.md`：按项目要求记录变更与验证结果。

## 验证标准

以下标准只适用于已取消的自研方案，不作为当前 LibreDesk 集成交付标准。

- `npm run build` 通过。
- `npm run test:run` 通过。
- 本地启动后访问 widget 页面可发送消息并收到后端回复。
- 使用嵌入脚本的示例 HTML 能正常展示悬浮客服。
- 刷新页面后同一租户的会话能延续。
- 移动端宽度下 widget 不遮挡主要视口且输入框可用。

## 暂不纳入第一版

- 客户登录、API Key、用量账单、订单管理。
- 运营管理后台和会话检索。
- 多语言后台配置界面。
- 人工客服坐席接管。
- 自定义拖拽主题编辑器。

## 待确认点

- 已确认使用 LibreDesk 官方 Widget，不实施 hosted iframe 或 Shadow DOM 直嵌。
- Widget 主题、标题、欢迎语和嵌入域名使用 LibreDesk 自身配置能力。
- 本项目仅需记录 LibreDesk 官方 Widget 的部署前置条件和桥接配置，不维护 Widget 前端代码。

## 人工接管边界

人工接管同步不是自研 Widget 功能，而是 LibreDesk 桥接层的机器人控制能力：当 Runtime 判定需要人工处理时，
应避免机器人继续自动回复同一会话，并可选地通过 LibreDesk API 设置 tag、team 或 custom attribute，方便坐席识别。

当前最低要求是“人工接管状态下停止自动业务回复”；tag、team、custom attribute 同步属于运营增强，不影响
LibreDesk 官方 Widget 的使用，可按实际坐席协作需求后续实施。
