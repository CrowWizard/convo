---
name: seller-reception-sop-builder
description: 为某商家查看、上传、下载、修改、删除、定制、重建接待 SKILL / reception strategy。适用于从商家 SOP、话术表、培训 PPT、产品知识库、产品手册、商家 IM 对话、线上已有 SKILL 中提炼店铺专属接待 SKILL 矩阵；也适用于管理线上 Skill 库中的自动接待 / 辅助接待策略，包括通过 workflow 下载线上策略、本地修改、商家确认后用 workflow 覆盖上传，或经商家确认后删除指定策略。触发词：商家 SOP、商家接待 skill、接待策略、自动接待、辅助接待、话术库、知识库转 skill、从对话历史提炼 skill、修改接待 skill、删除接待 skill、删除接待策略、查看有哪些接待 skill、上传接待策略、帮我优化接待策略、reception strategy、build reception skills for this seller。
---

# Seller Reception SOP Builder

本入口只负责路由、强约束和最小工作流。细节按需读取 `seller-reception-sop-builder/` 下的 reference，避免把所有规则一次性塞进上下文。

## 任务边界

处理以下任务：

| 类型 | 用户意图 | 处理方式 |
|---|---|---|
| 新建 / 重建 SKILL 矩阵 | 从文件、知识库、培训材料、商家 IM 对话、原有线上 SKILL 中沉淀一套商家内部使用的接待 SKILL | 参考工作流A，先确认是否基于已有 SKILL，再读取 `input-sources-and-extraction.md`、`authoring-standard.md`、`quality-checklist.md` |
| 管理已有线上策略 | 查看、下载、修改、删除、覆盖上传商家 Skill 库里的接待策略 | 参考工作流B/C，先读取 `reception-strategy-management.md` 并检查目标场景本地快照；有效快照存在就复用，缺失或 stale 时才下载 |


不要处理邮件、WhatsApp、第三方平台聊天记录；不要执行真实买家消息发送；不要对接待策略做自动评估、benchmark 或模拟买家压测。用户说"优化接待策略"时，按"基于用户明确要求、上传材料、历史对话或已有线上策略进行修改 / 生成新版"处理。

## 先问清楚

当用户要新建 / 重建 SKILL 矩阵时，先确认这些信息；用户已经明确提供的不要重复问。需要确认接待场景时，调用 `ask_user` 的 `chat` 模式并使用规定的 `quickReplies`。

1. **接待情景**：自动接待还是辅助接待。默认自动接待：`sceneType="AUTO_RECEPTION"`；用户明确选择辅助接待时才用 `CHAT_RECEPTION`。用户尚未明确选择时，必须调用 `ask_user`，不得直接依赖 CLI 默认值：

```json
{
  "mode": "chat",
  "question": "现在的接待方案默认写入自动接待场景，请点击确认继续写入",
  "quickReplies": ["确认", "不，写入辅助接待"]
}
```

- 用户选择“确认”时，将本次唯一的 `TARGET_SCENE_TYPE` 设为 `AUTO_RECEPTION`。
- 用户选择“不，写入辅助接待”或此前已明确要求辅助接待时，将 `TARGET_SCENE_TYPE` 设为 `CHAT_RECEPTION`。
- 一旦确定，生成的每个新 `SKILL.md` frontmatter 都必须写入相同的 `sceneType: "<TARGET_SCENE_TYPE>"`，真实上传命令以及可选 dry-run（如执行）都必须显式传 `--scene-type <TARGET_SCENE_TYPE>`。不得省略参数后依赖 CLI 默认值，不得把用户选择的 `CHAT_RECEPTION` 改回 `AUTO_RECEPTION`。
- `<TARGET_SCENE_TYPE>` 只是本文档占位符。实际写文件和执行命令时必须替换成字面量 `AUTO_RECEPTION` 或 `CHAT_RECEPTION`，禁止把尖括号占位符或未定义的 shell 变量原样传入。
2. **操作方式**：
- 完全从零重建。（进入第三步）
- 基于已有线上 SKILL 生成 / 修改。（必须先检查目标场景本地快照；有效快照存在就直接作为参考底稿，缺失或 stale 时才下载当前线上内容。然后进入第三步，询问用户要结合什么内容重建）
3. **输入来源**：
- 文件模式：基于上传文件生成skill矩阵
- 对话模式：通过自动拉取近 7 天 IM 对话分析生成skill矩阵；只有用户明确指定更长时间时，才可在 IM 最近 30 天窗口内扩大范围
- 文件模式与对话模式混合

数值写法按 `authoring-standard.md` 的内容规则处理。新建、重建和修改产生的候选版本统一写入 `DELIVERY_ROOT_ABS/reception_strategies/draft_strategies/<商家或seller>/<场景>/SKILL.md`，不要为路径单独追问；商家名无法从上下文推断时，目录名用 `seller`。

## 强约束

- **策略目录唯一锚点**：先从 task 的 `[DELIVERY_CONTEXT]` 读取 `DELIVERY_ROOT_ABS`，策略根目录只能是 `<DELIVERY_ROOT_ABS>/reception_strategies`。检查快照、读取索引、创建草稿以及执行 download/save/delete 时一律使用这个绝对根目录，禁止使用相对路径 `reception_strategies/...`，禁止在 AccioWork 项目根目录或 delivery 父目录查找、创建或修补同名目录。每次策略 workflow 的 shell 工具调用都必须把 `cwd` / `workdir` 参数设置为 `DELIVERY_ROOT_ABS`，并显式传绝对 `--output-dir`；命令正文只写一条 `workctl ...`，禁止拼接 `cd` 或 `Set-Location`。
- **禁止静默写回 / 删除**：任何真实上传或删除都必须在展示摘要或 diff 并获得确认后执行。
- **快照只读、候选版本统一进草稿**：`auto_reception/` 和 `chat_reception/` 是线上快照，生成或修改时不得直接编辑。新建、重建和修改后的完整候选 `SKILL.md` 都必须先写入 `draft_strategies/<商家或seller>/<场景>/SKILL.md`，向用户展示该文件路径后才可请求上传确认。
- **差异展示门禁**：重建和修改必须基于明确的旧版 `SKILL.md`，在上传确认前展示前后重点差异，至少覆盖保留、新增、删除/重写、触发条件或边界变化。没有旧版基线的任务按新建处理，不得声称“重建”。
- **快照优先复用并展示路径**：用户明确拉取策略时执行对应 sceneType 的 download，成功后必须告知“线上策略的本地快照保存在：<绝对路径>”，并说明后续操作优先复用。其他查看、修改、重建和删除操作先检查固定 `index.json`；目录和索引存在且没有 `.stale.json` 时不得重复下载，即使索引为空也视为有效快照。
- **上传下载只走 workflow**：接待策略下载 / 上传必须通过 `workctl workflow chat-analysis reception-strategy download/save`。真实 save 自身负责在成功或可对账的部分成功后整体刷新同一 `sceneType` 的本地快照，禁止把 save 与额外 download 用 `&&` 串联，也不要在成功后再重复下载。检查 save 返回的 `snapshotRefreshed` 和 `refreshedSnapshot`，再按返回的 `strategyId` 唯一读取新索引中的 `file/path`，把新线上快照 `SKILL.md` 的绝对路径（优先可点击文件链接）交付给用户。Agent 主流程不要直接 bash 调底层 `workctl icbu tm list-reception-strategies`、`save-reception-strategy` 或 artifact 命令；账号探测、会话采集、cache clean 等非策略读写命令仍按主 prompt 或对应 reference 执行。
- **删除策略只走 workflow**：删除接待策略必须严格执行“读取场景快照 → 唯一定位并展示目标 → 商家明确确认 → 带 `--yes` 在线校验并真实删除 → CLI 原子刷新整个场景快照”的完整流程。删除不强制 dry-run，Agent 不得手工删除任何策略目录。
- **默认自动接待**：不要再默认 `CHAT_RECEPTION`。如果用户不确定，可分别查询两套策略，但要告诉用户结果属于哪一套。
- **基于已有策略必须有有效快照**：无论是修改已有，还是基于旧版生成新版，都要先从目标场景有效本地快照获取当前 `strategyId/topic/description/content`；只有快照缺失、stale、用户明确要求重新拉取或发生线上冲突时才运行 download。
- **覆盖必须有 `strategyId`**：修改已有策略时，目标 `SKILL.md` frontmatter 或上传参数中必须有原 `strategyId`；上传完整修改后 `content`，不是 diff 片段。
- **覆盖前检查线上版本**：修改已有策略时必须保留下载文件中的原 `gmtModified`，并在真实上传以及可选 dry-run（如执行）中以同一个 `--expected-gmt-modified` 交给 CLI。CLI 在真实保存前立即重新查询同场景策略；只有线上 `gmtModified` 与本地预期值一致才继续保存。目标不存在、版本为空、查询失败或版本不一致都必须停止。该参数只在 CLI 内使用，不发送给后端。
- **冲突禁止自动重试**：CLI 返回 `STRATEGY_VERSION_CONFLICT` 时，不得自动换用线上新版本号重试。先保留本地修改、重新下载最新版、展示 diff，再由用户决定合并、基于最新版重做或放弃。
- **写入异常禁止改写语义重试**：save 返回 `business_error`、`reception_strategy_mutation_outcome_unknown`、超时、断连或其它没有明确证明“线上未发生变更”的错误时，一律视为写入结果不确定。不得自动或建议直接重试 save，不得从草稿删除 `strategyId / gmtModified` 后改成新建，不得覆盖原草稿；必须保留原始更新证据并按 CLI 返回的对账状态、快照和错误信息向用户说明。即使用户随后要求新建，也要先明确解决这次不确定写入，之后另存一份新建草稿，不能原地改造更新草稿。
- **不要把大 JSON 塞进上下文**：下载 workflow 会把每个线上策略拆成独立 `SKILL.md`，并输出轻量 `index.json`；Agent 只把索引摘要放进上下文。
- **不编造数值**：只保留用户输入、上传文件、默认近 7 天对话（用户明确指定时最多扩到近 30 天窗口）、线上已有 SKILL 中明确出现的稳定信息。实时价格、库存、运费、交期、规格参数等不确定内容，按 `authoring-standard.md` 写成运行时查询口径。
- **商家信息保留，买家信息脱敏**：保留商家的产品线、价格区间、MOQ、SKU、工厂能力；删除买家姓名、联系方式、地址等个人信息。
- **不做主动跟进 / 平台风控 / 多语言策略**：这些由外层 Agent 或平台能力处理，本 skill 不沉淀。
- 仅当用户要求写回 / 上传时确认。生成或修改完成后，必须等商家明确确认后才写回 Skill 库。

## 最小可执行信息

如果 reference 没有成功读取，也必须按以下方式完成线上策略管理。

**下载当前线上策略：**

```bash
workctl workflow chat-analysis reception-strategy download --scene-type AUTO_RECEPTION --output-dir "<DELIVERY_ROOT_ABS>/reception_strategies/auto_reception" --format json
```

辅助接待仅在用户明确选择时使用：

```bash
workctl workflow chat-analysis reception-strategy download --scene-type CHAT_RECEPTION --output-dir "<DELIVERY_ROOT_ABS>/reception_strategies/chat_reception" --format json
```

下载 workflow 会把每条策略拆成 `<output-dir>/<序号>_<topic>/SKILL.md`，并生成轻量 `index.json`。只读取索引做概览；要改哪条策略，就读取对应目录下的 `SKILL.md` 作为只读基线，再把修改后的完整版本写入 `draft_strategies`，不得直接编辑快照文件。

下载成功后必须把 `<output-dir>` 转成当前 `DELIVERY_ROOT_ABS` 下的绝对路径，并向用户明确展示：`线上策略的本地快照保存在：<绝对路径>`。之后的普通查看、修改、重建和删除先检查这个场景的目录、`index.json` 和 `.stale.json`；有效快照存在就直接复用，不得重复拉取。

**拉取策略结束后，扫描所有策略，如果存在topic相似的策略，则通过`askuser`询问用户现有策略存在重叠是否要删除冗余策略，给出topic相似策略的不同点什么，让商家选择保留哪个策略，还是要进行融合重建（见`reception-strategy-management.md`的`基于已有策略生成新版`部分）**

**本地校验和上传：**

```bash
workctl workflow chat-analysis reception-strategy save --file "<草稿 SKILL.md 绝对路径>" --scene-type <TARGET_SCENE_TYPE> --output-dir "<DELIVERY_ROOT_ABS>/reception_strategies/<auto_reception或chat_reception>" --yes --format json
```
Agent-facing 命令统一使用 `--file`，并且 `--file` 必须指向已向用户展示路径的 `draft_strategies/.../SKILL.md`。真实上传必须先给商家看文件路径及摘要；重建/修改还必须展示前后重点差异并获得确认。`--dry-run` 只在需要诊断本地输入时可选使用，不是上传前置步骤，不能替代真实 `--yes` 的即时校验。新建策略使用 `ask_user` 确定的 `TARGET_SCENE_TYPE`，覆盖已有策略使用草稿文件中从只读基线保留且已经核验的 `sceneType`。草稿 `SKILL.md` frontmatter 与 `--scene-type` 必须一致；覆盖已有策略时还必须保留原 `strategyId / gmtModified`。workflow 上传的是完整正文，不是 diff。

新建策略上传、修改上传或重建上传的真实 save 返回 `status: success, snapshotRefreshed: true` 后，直接使用 save 已刷新到 `reception_strategies/auto_reception` 或 `reception_strategies/chat_reception` 的结果，不再追加 download。读取新 `index.json`，确认 save 返回的 `strategyId` 唯一存在，并核对 `topic / gmtModified`；不得按旧序号或 topic 猜路径。随后从该索引项读取 `file`（缺失时用 `path`），把刷新后快照中对应 `SKILL.md` 的绝对路径以可点击文件链接再次展示给用户。若返回 `partial_success` 且 `mutationReconciled: true, snapshotRefreshed: true`，说明“服务端写入响应异常，但线上期望内容已核验可见且快照已刷新”，仍直接使用已刷新快照并禁止重试 save。若明确是 `snapshot_refresh_failed`，说明“线上上传已成功，但本地快照刷新失败”，只补做同一 sceneType 的 download。若是 `reception_strategy_mutation_outcome_unknown`，不得声称成功或失败，不得重试、不得转为新建，保留原草稿并向用户报告对账结果。除上述恢复场景外，Agent 不主动刷新快照。

覆盖已有策略还必须保留本轮下载文件中的原 `gmtModified`：

```bash
workctl workflow chat-analysis reception-strategy save --file "<草稿 SKILL.md 绝对路径>" --scene-type <原 sceneType> --expected-gmt-modified "<原 gmtModified>" --output-dir "<DELIVERY_ROOT_ABS>/reception_strategies/<auto_reception或chat_reception>" --yes --format json
```

真实上传前 CLI 会绕过本地策略缓存重新查询线上版本；版本不一致或无法确认时，不调用保存接口。

**上传检查：无论什么情况下，需要把策略skill写入商家库时，都需要进行去重检查，查看当前场景下的所有接待策略中是否存在topic相似的策略，若存在，则把新版与旧版同时呈现给商家，让商家决定是否要融合，还是覆盖，还是直接用旧版就可以**

**无 frontmatter 的本地文件：**

```bash
workctl workflow chat-analysis reception-strategy save --file "<草稿 SKILL.md 绝对路径>" --topic "<场景名>" --description "<description>" --scene-type <TARGET_SCENE_TYPE> --output-dir "<DELIVERY_ROOT_ABS>/reception_strategies/<auto_reception或chat_reception>" --dry-run --format json
```

最小 frontmatter 约定：`name` 映射为 topic，`description` 映射为 description，新建 / 重建文件还必须写入本轮已确认的 `sceneType`；`strategyId` 表示覆盖目标。`sceneType` 必须与上传命令中的 `--scene-type` 一致。

**删除线上策略：**

删除必须按以下 1–5 步执行，不得跳步：

1. 读取目标场景现有 `index.json`；不存在或存在同级 `.stale.json` 时，先用目标 `--scene-type` 下载完整快照。不要为了删除前校验而重复落盘。
2. 根据用户给出的 topic、序号或 strategyId 唯一定位目标，核验 `topic / strategyId / sceneType / description`；不唯一时先让用户选择。
3. 向用户展示快照中的实际 `strategyId / sceneType / topic / description / gmtModified`，提醒删除后线上策略不可用，再通过 `ask_user` 请求最终确认。
4. 只有用户明确确认后，才执行真实删除：

```bash
workctl workflow chat-analysis reception-strategy delete --strategy-id <策略ID> --scene-type <策略类型> --snapshot-index "<DELIVERY_ROOT_ABS>/reception_strategies/<auto_reception或chat_reception>/index.json" --output-dir "<DELIVERY_ROOT_ABS>/reception_strategies/<auto_reception或chat_reception>" --yes --format json
```

5. `--yes` 会在删除前比较本地与线上快照，删除成功后把完整线上列表写入临时目录并原子替换对应场景缓存。检查返回的 `snapshotRefreshed: true`，并从新 `index.json` 确认目标 `strategyId` 已不存在，再向用户报告完成。
   - `RECEPTION_SNAPSHOT_CONFLICT`：停止删除，刷新快照、重新定位并展示目标，再重新获得商家确认，禁止沿用旧确认。
   - `snapshot_refresh_failed`：线上删除已经成功，禁止重试删除；先单独 download 刷新该场景快照。Agent 不得手工 `rm` 目标目录、场景目录或其它策略目录。

`sceneType` 仅允许 `AUTO_RECEPTION` 或 `CHAT_RECEPTION`。`--dry-run` 仅作为可选诊断能力，不是标准删除流程的前置步骤；没有拿到真实删除成功回执和第 5 步核验结果前，不得告诉用户“已删除”。


**生成 SKILL.md 的成品底线：**

- 场景矩阵优先是 3 个固定场景（询盘开场 / 商品报价 / 物流）+ 3-5 个商家高频动态场景，通常总数 6-8 个，超过 9 个先合并。
- 每个场景一个目录、一个 `SKILL.md`；frontmatter 至少包含 `name` 和 `description`。`description` 要包含买家常见英文原话、产品/场景关键词、中文同义词和边界条件。
- 正文必须面向运行时接待 Agent，写清何时使用、标准动作、短句话术、典型场景、红线；不要写成给商家的说明书。
- 话术保持真人短句，避免长段模板；涉及实时价格、库存、运费、交期、规格参数时，按 `authoring-standard.md` 写运行时查询和拖延话术，不编数字。

## 工作流 A：新建或重建 SKILL 矩阵

1. 确认接待情景、是否基于已有线上 SKILL、输入来源、是否最终上传；不要追问输出路径。
2. 若基于已有线上 SKILL，先读取 [reception-strategy-management.md](seller-reception-sop-builder/reception-strategy-management.md) 检查目标场景本地快照；有效快照存在就直接作为参考底稿，缺失或 stale 时才下载当前策略。
3. 读取 [input-sources-and-extraction.md](seller-reception-sop-builder/input-sources-and-extraction.md)，按已有 SKILL / 文件 / 对话 / 混合模式采集和提取。
4. 读取 [authoring-standard.md](seller-reception-sop-builder/authoring-standard.md)，生成 3 个固定场景（询盘开场 / 商品报价 / 物流）+ 3-5 个动态场景。通常总数 6-8 个，超过 9 个先合并。
5. 输出到 `DELIVERY_ROOT_ABS/reception_strategies/draft_strategies/<商家或seller>/<场景>/SKILL.md`。每个场景目录默认只有一个 `SKILL.md`；新建不需要旧版差异，重建必须保留对应线上/用户提供旧版作为基线。
6. 读取 [quality-checklist.md](seller-reception-sop-builder/quality-checklist.md) 做自检；高风险项必须修复后再交付。
7. 向商家展示每个草稿 `SKILL.md` 的可查看路径、场景说明、风险摘要和统一口径；重建还必须逐项展示相对旧版的保留、新增、删除/重写及触发条件/边界变化。完成展示后再询问是否上传。
8. 只有商家在看到上述路径和差异后明确确认，才读取 [reception-strategy-management.md](seller-reception-sop-builder/reception-strategy-management.md)，以该草稿文件写入 Skill 库。

## 工作流 B：修改已有线上策略

1. 读取 [reception-strategy-management.md](seller-reception-sop-builder/reception-strategy-management.md)。
2. 确认自动接待 / 辅助接待；默认 `AUTO_RECEPTION`。
3. 检查目标场景固定快照；有效 `index.json` 存在且没有 `.stale.json` 时直接读取，缺失或 stale 时才运行 download。若实际下载，告知用户快照绝对路径。
4. 展示当前策略概览；若用户未指定具体 SKILL，先让用户选择。
5. 匹配 `topic`，读取对应快照 `SKILL.md` 的 `strategyId/content/description/sceneType/gmtModified` 作为只读基线，理解修改点；不得直接编辑该快照文件。
6. 先给出至少 2 个修改方案，让用户选择具体修改方向。
7. 按用户选择基于只读基线生成完整候选版本，保留原 `strategyId / sceneType / gmtModified`，写入 `DELIVERY_ROOT_ABS/reception_strategies/draft_strategies/<商家或seller>/<场景>/SKILL.md`。
8. 向商家展示草稿 `SKILL.md` 的可查看路径，以及前后重点差异：保留、新增、删除/重写、触发条件或边界变化。
9. 用户看到草稿路径、重点差异和实际覆盖目标并明确确认后，以该草稿文件、原 `gmtModified` 和完整 content 直接执行 `--yes`；dry-run 仅按需诊断，不强制执行，也不要求因 dry-run 再确认一次。
10. 若 CLI 返回 `STRATEGY_VERSION_CONFLICT` 或无法确认线上版本，立即停止且不得自动重试；草稿保持不变，重新下载最新版并展示“草稿 vs 最新线上版”的重点差异，让用户决定如何处理。
11. 若真实 save 返回任何写入错误，先读取其 `subreason / snapshot_path / next_action`。`reception_strategy_mutation_outcome_unknown` 时保持当前更新草稿及其 `strategyId / gmtModified` 原样，不再执行 save 或改成 create；向用户说明线上观测状态和恢复路径。
12. 检查是否有其他 SKILL 需要联动修改；有则分别生成草稿、展示路径和差异并确认。

## 工作流 C：删除已有线上策略

1. 读取 [reception-strategy-management.md](seller-reception-sop-builder/reception-strategy-management.md)，确认目标 sceneType，读取现有场景快照；快照不存在或已标记 stale 时先完整下载。
2. 根据 `topic`、序号或 strategyId 匹配唯一目标，核验 `strategyId / sceneType / topic / description`；不唯一时先让用户选择。
3. 展示快照中的实际目标和删除风险，再通过 `ask_user` 请求最终确认。
4. 商家明确确认后执行带 `--yes` 的真实删除；CLI 会独立查询线上并校验快照，不依赖之前的 dry-run 结果。
5. 删除后 CLI 原子刷新整个 sceneType 缓存；检查 `snapshotRefreshed: true` 和新 `index.json`。Agent 禁止手工删除任何策略目录；冲突时刷新并重新确认，删除成功但刷新失败时只补做 download，禁止重试删除。

## 输出合同

新建 / 重建交付时，至少包含：

- 输入模式：已有 SKILL / 文件 / 商家 IM 对话 / 混合，以及输入材料摘要。
- 交付清单：每个 `DELIVERY_ROOT_ABS/reception_strategies/draft_strategies/<商家或seller>/<场景>/SKILL.md` 的绝对路径（优先使用可点击文件链接）+ 一句场景说明。
- 重建差异：按场景列出旧版来源，以及保留、新增、删除/重写、触发条件或边界变化；新建明确标记“无旧版基线，不适用差异对比”。
- 风险摘要：高 / 中风险数量，是否已修复。
- 写回状态：未上传 / 已确认上传 / 已更新的 strategyId 列表。
- 上传成功时的快照交付：按新 `index.json` 中匹配 save `strategyId` 的 `file/path`，展示刷新后的本地快照 `SKILL.md` 绝对路径；不得只重复上传前的草稿路径。

修改线上策略交付时，至少包含：

- 修改的是自动接待还是辅助接待。
- 被修改的 `topic` 和 `strategyId`。
- 草稿交付：`DELIVERY_ROOT_ABS/reception_strategies/draft_strategies/<商家或seller>/<场景>/SKILL.md` 的绝对路径，优先使用可点击文件链接。
- 前后重点差异：保留、新增、删除/重写、触发条件或边界变化；不需要在正文粘贴完整 content，用户通过草稿路径查看全文。
- 上传成功时的快照交付：按新 `index.json` 中匹配原 `strategyId` 的 `file/path`，展示刷新后的本地快照 `SKILL.md` 绝对路径；与上传前草稿路径明确区分。
- 上传结果；没有工具成功回执时，不说"已更新"。

删除线上策略交付时，至少包含：

- 删除的是自动接待还是辅助接待。
- 被删除的 `topic` 和 `strategyId`。
- 删除前的确认状态。
- 删除结果；没有工具成功回执时，不说"已删除"。

## Reference 读取规则

| 需要做什么 | 读取 |
|---|---|
| 判断已有 SKILL / 文件 / 商家 IM 对话 / 混合输入，采集 IM 对话，过滤文件噪声 | [input-sources-and-extraction.md](seller-reception-sop-builder/input-sources-and-extraction.md) |
| 编写 SKILL.md、拆场景、写 frontmatter、话术和红线 | [authoring-standard.md](seller-reception-sop-builder/authoring-standard.md) |
| 查看 / 下载 / 修改 / 删除 / 上传线上接待策略 | [reception-strategy-management.md](seller-reception-sop-builder/reception-strategy-management.md) |
| 交付前自检、风险评估、常见错误 | [quality-checklist.md](seller-reception-sop-builder/quality-checklist.md) |


只读取当前任务需要的 reference。不要批量读取无关文档。

## 中止条件

- 所有输入文件都与商家接待无关，且没有可用对话数据。
- 对话数据少于 30 通，用户不同意继续。
- 用户要求直接覆盖或基于线上策略生成，但没有可用本地快照且不同意下载当前内容，或不同意确认 diff。
- 需要查询超过 IM 最近 30 天窗口的聊天记录，且用户没有提供导出文件。
