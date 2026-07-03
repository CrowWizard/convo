# 审计改进、模板演进与企业信息采集后续计划

## 背景

- 本计划覆盖暂缓需求 3、4、6，先作为后续方案留存，当前不要求立即执行。
- 当前系统已有 `conversations`、`conversation_events`、`flow_results`，可做基础会话回放，但没有标注、评分、改进建议、版本关联和发布验证闭环。
- 当前商品服务能力已有 `products.attributes`、`facts.answerable/status`、`serviceFields` 和 `product_manual_templates`，但系统模板仍是文本模板，没有字段 schema、版本、字段提案或平台审核机制。
- 当前已有 Tool 框架，但没有企业信息采集、授权、隐私边界、外部查询结果保存和降级策略。

## 目标

1. 建立类 Langfuse 的最小人工审计与改进 workflow。
2. 建立商品服务模板字段提案与平台审核机制，避免租户噪声污染系统模板。
3. 建立企业信息采集与外部服务适配器的安全边界，先支持线索补充，不阻断客服主链路。

## 非目标

- 不做自动 prompt/Flow 优化。
- 不自动把租户新增字段合并到系统模板。
- 不在没有授权和数据来源说明的情况下查询或保存法人、工商、经营风险等敏感信息。
- 不把外部企业查询作为客服回复的强依赖。
- 不替代现有 Flow、Intent、Product、Tool 编辑页面，只在其上增加审计和改进入口。

## 已确认方向

- 优先级建议：先做审计与改进闭环，再做模板字段提案，最后做外部企业信息采集。
- 审计系统先服务人工发现问题和验证修复，不直接自动改生产配置。
- 商品模板演进必须走平台审核和版本化。
- 企业信息采集必须可降级、可审计、可配置，并明确字段可见范围。

## 阶段一：审计与改进 workflow

### 核心对象

- `Trace`：一次真实会话或测试会话的完整运行链路，基于现有 conversation/event 数据派生。
- `Review`：人工对某次回复、意图、Flow 步骤、Tool 结果或商品事实的标注。
- `Issue`：结构化问题分类，例如意图错、缺问询、商品信息错、话术口吻差、工具失败。
- `Improvement Proposal`：可执行改进建议，指向 Flow、Intent、Product、话术或 Tool 配置。
- `Evaluation Case`：由问题样本沉淀出的回归测试用例，用于后续试聊重放。

### 建议数据表

- `conversation_reviews`
  - `id`
  - `tenant_id`
  - `conversation_id`
  - `event_id`
  - `reviewer_account_id`
  - `target_type`: `reply | intent | flow | tool | product_fact | tone`
  - `rating`: `good | bad | needs_review`
  - `issue_type`
  - `comment`
  - `status`: `open | converted | dismissed`
  - `created_at`

- `improvement_proposals`
  - `id`
  - `tenant_id`
  - `source_review_id`
  - `target_type`: `intent | flow | product | speech | tool`
  - `target_ref`
  - `summary`
  - `suggested_change`
  - `status`: `draft | accepted | applied | rejected`
  - `created_by`
  - `applied_by`
  - `created_at`
  - `updated_at`

- `evaluation_cases`
  - `id`
  - `tenant_id`
  - `source_review_id`
  - `input_text`
  - `expected_intent`
  - `expected_reply_contains`
  - `expected_slots`
  - `status`: `active | archived`
  - `created_at`

### 后台入口

- 在“会话与事件”中增加审计操作。
- 每条 `reply_sent`、`intent_detected`、`tool_completed`、`flow_completed` 事件旁增加“标记问题”。
- 增加“改进工作台”视图：按租户展示未处理问题、改进建议、验证用例。
- 改进建议只跳转到对应编辑入口，不自动改配置。
- 改完后通过“试聊与话术”或测试菜单重放 `evaluation_cases`。

### 验证标准

- 能从一条回复创建 Review。
- 能从 Review 转成 Improvement Proposal。
- 能从 Review 转成 Evaluation Case。
- 租户管理员只能看到自身租户数据。
- 平台管理员可在选定租户上下文中查看对应数据。
- 不影响普通 `/api/chat` 响应链路。

## 阶段二：商品服务模板字段提案

### 核心问题

- 当前系统模板只是文本，无法判断“某字段是否属于模板”。
- 租户新增家政、除虫、维修等相似服务时，可能会出现新的“客户需提供信息”字段。
- 这些字段不能自动污染系统模板，必须先形成提案，再由平台审核。

### 建议数据结构

- 为 `product_manual_templates` 增加版本化能力，或新增：
  - `product_template_versions`
  - `product_template_fields`
  - `product_template_field_suggestions`

- `product_template_fields` 建议字段：
  - `id`
  - `template_id`
  - `version`
  - `section`: `basic | options_pricing | details | customer_required`
  - `field_key`
  - `field_label`
  - `required`
  - `answerable_default`
  - `status`

- `product_template_field_suggestions` 建议字段：
  - `id`
  - `tenant_id`
  - `source_product_id`
  - `source_template_id`
  - `section`
  - `field_key`
  - `field_label`
  - `sample_value`
  - `occurrence_count`
  - `status`: `pending | accepted | rejected | merged`
  - `reviewed_by`
  - `created_at`
  - `updated_at`

### 工作流

1. 租户新增或编辑商品服务时，系统对比来源模板字段。
2. 如果发现模板里没有的新字段，创建字段提案。
3. 平台管理员在“商品服务模板”中查看字段提案。
4. 平台管理员可接受、拒绝或合并字段。
5. 接受后生成系统模板新版本。
6. 新建商品服务默认使用最新模板版本。
7. 已存在商品服务不强制迁移，只提示可应用新模板。

### 防污染规则

- 单个租户字段默认只影响该租户产品，不直接改系统模板。
- 字段提案必须记录样例商品服务和样例值。
- 高风险字段默认 `answerable_default=false` 或 `needs_review`。
- 系统模板每次变更必须生成新版本，保留回滚路径。

### 验证标准

- 租户新增模板外字段时产生提案。
- 平台管理员可审核字段提案。
- 接受提案后系统模板生成新版本。
- 旧商品服务不被强制改写。
- 新建商品服务可使用新模板版本。

## 阶段三：企业信息采集与外部服务适配器

### 设计边界

- 企业信息采集先作为线索补充，不作为客服主流程硬依赖。
- 外部查询需要明确授权、来源、查询时间和保存周期。
- 法人、经营状态、信用风险等字段默认仅后台可见，不进入客服 AI 回复上下文。
- 外部服务失败时不得阻断 Flow，应降级为“已记录，后续人工确认”。

### 建议对象

- `lead_records`
  - `id`
  - `tenant_id`
  - `conversation_id`
  - `user_id`
  - `company_name`
  - `contact_name`
  - `contact_info`
  - `service_address`
  - `business_need`
  - `authorization_status`: `unknown | granted | denied`
  - `status`: `open | enriched | failed | closed`
  - `created_at`

- `lead_enrichments`
  - `id`
  - `tenant_id`
  - `lead_id`
  - `provider`
  - `request_ref`
  - `result_summary`
  - `raw_result`
  - `visibility`: `internal_only | answerable`
  - `status`: `succeeded | failed | skipped`
  - `created_at`

- `external_service_configs`
  - `tenant_id`
  - `kind`: `enterprise_enrichment`
  - `provider`
  - `config`
  - `secret_ref`
  - `status`

### 工作流

1. Flow 收集公司名、联系人、联系方式、服务地址、需求类型。
2. 用户授权明确后，创建或更新 `lead_records`。
3. 如果租户配置了企业信息服务，异步执行 enrichment。
4. enrichment 成功后写入 `lead_enrichments`。
5. 后台线索详情展示企业信息来源、查询时间、字段可见范围。
6. 客服运行时默认不读取敏感 enrichment 字段。
7. 若外部查询失败，Flow 继续完成，后台标记 enrichment failed。

### 安全与合规

- 禁止硬编码外部服务密钥。
- 外部服务配置必须走租户配置或 Provider 配置。
- 敏感字段默认 `internal_only`。
- 原始结果保留需要明确脱敏策略。
- 查询必须记录 provider、时间、状态和错误摘要。
- 用户未授权时不触发外部查询。

### 验证标准

- 未配置外部服务时，Flow 可正常创建线索。
- 配置外部服务但调用失败时，客服回复不失败。
- 已授权线索可触发 enrichment。
- enrichment 结果不会默认进入客服可回复信息。
- 租户权限隔离有效。

## 推荐执行顺序

1. 先做阶段一：审计与改进 workflow。
2. 再做阶段二：商品服务模板字段提案。
3. 最后做阶段三：企业信息采集与外部服务适配器。

理由：审计与改进会提供真实问题样本，能反向验证模板字段缺口和外部信息采集是否真的必要。

## 主要风险

- 审计系统做成纯日志面板，没有改进闭环。
- 字段提案缺少审核，导致系统模板污染。
- 外部企业信息采集缺少授权和降级，带来隐私与合规风险。
- 改进建议自动改生产配置，导致不可控回归。
- 多租户数据隔离不足，造成跨租户会话或线索泄露。

## 后续开放问题

- 是否需要把测试会话和真实客户会话都纳入同一审计工作台。
- Review 的角色权限是否允许租户管理员直接创建改进建议。
- 系统模板字段是否需要支持行业标签，例如家政、除虫、维修、企业服务。
- 外部企业信息服务是否由平台统一配置，还是每个租户自行配置。
- 企业信息查询前的用户授权话术和存证方式需要单独确认。

## 当前状态

- 本计划仅作为后续实施参考。
- 当前未修改源码、数据库 schema 或前端页面。
- 真正执行前应重新核对当时的 Admin API、商品模板和会话事件实现状态。
