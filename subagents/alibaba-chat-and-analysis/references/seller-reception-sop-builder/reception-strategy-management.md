# Reception Strategy Management

用于查看、上传、下载、修改、删除、优化商家 Skill 库里的接待策略。

## 核心原则

- task 顶部 `[DELIVERY_CONTEXT]` 中的 `DELIVERY_ROOT_ABS` 是唯一交付根目录；本文出现的 `DELIVERY_ROOT_ABS` 均必须替换为 task 注入的实际绝对路径值，不得把该字面文本传给工具。策略快照只能位于 `<DELIVERY_ROOT_ABS>/reception_strategies/{auto_reception|chat_reception}`。所有文件检查使用绝对路径；每次策略 workflow 的 shell 工具调用都必须把 `cwd` / `workdir` 参数设置为该绝对路径，并显式传绝对 `--output-dir`。命令正文只包含一条 `workctl ...`，不得拼接 `cd`、`Set-Location` 或其它 shell 专属切目录语法。禁止根据默认 cwd 使用相对路径，禁止在 AccioWork 根目录或 delivery 父目录搜索、创建、删除或刷新 `reception_strategies`。
- 接待策略的下载、上传和删除一律通过 `workctl workflow chat-analysis reception-strategy` 子命令处理。普通查看、修改准备、重建准备、生成草稿、可选 dry-run 和等待用户确认时，先复用有效本地快照，不重复 download。真实 `save --yes` 和 `delete --yes` 已在 CLI 内部完成线上变更后的整场景原子刷新；Agent 不负责触发成功后的刷新。只有命令明确返回 `snapshot_refresh_failed`，或快照缺失、带 `.stale.json`、线上一致性校验报冲突时，才允许单独执行恢复性 download。
- Agent 主流程不要直接在 bash 中调用底层 `workctl icbu tm list-reception-strategies`、`save-reception-strategy`、`delete-reception-strategy` 或 `workctl artifact get`。
- 这条限制只针对接待策略的 list / save / delete / artifact 读写链路；账号探测、会话列表、消息采集、cache clean 等非策略读写命令，按主 prompt 或对应 reference 的规定可以直接调用 workctl。
- workflow 内部负责调用底层 workctl、处理大结果 / artifact，并按场景落成多个只读快照 `SKILL.md` 文件。
- `auto_reception/` 与 `chat_reception/` 只保存线上快照，不是编辑区。新建、重建和修改后的候选版本统一写入 `draft_strategies/<商家或seller>/<场景>/SKILL.md`；上传的 `--file` 只能指向已经向用户展示并确认的草稿文件。
- 修改或基于已有策略生成新版时，必须先检查对应场景本地快照；有效快照存在就直接作为只读基线，不重复下载。快照缺失或 stale 时才下载当前线上内容，再在草稿目录修改，商家确认后才上传。
- 覆盖已有策略时必须保留下载文件中的原 `gmtModified`，并以 `--expected-gmt-modified` 交给 CLI。CLI 在真实保存前直接重新查询线上列表并比较版本，不把客户端版本字段发送给后端。
- 版本不一致、目标不存在、版本为空或查询失败时必须停止；不得自动换用最新版重试。
- save 返回 `business_error`、`reception_strategy_mutation_outcome_unknown`、超时或断连时，写入结果可能不确定：禁止自动重试，禁止移除更新草稿中的 `strategyId / gmtModified` 后改成新建，禁止覆盖原草稿。按 workflow 的只读对账结果处理；不确定状态未解决前不再发起任何 save。
- 删除已有策略时，使用现有场景快照唯一定位并展示目标；商家确认后 `--yes` 会独立查询线上、校验快照一致性、真实删除并原子刷新整个场景快照。删除不强制 dry-run，Agent 不得手工删除缓存目录。
- 每次显式拉取线上策略成功后，必须告知用户“线上策略的本地快照保存在：<绝对路径>”，优先使用可点击目录/索引链接，并说明后续操作会优先复用该快照。新建、重建和修改候选版本在上传确认前必须展示草稿绝对路径，优先使用可点击文件链接。

## 默认情景

workflow 运行时需要的 scene-type 字段，默认使用 `AUTO_RECEPTION`（自动接待）。用户尚未明确选择时，必须按主 reference 的 `ask_user` 二选一确认：选择“确认”后令 `TARGET_SCENE_TYPE=AUTO_RECEPTION`；选择“不，写入辅助接待”或用户已明确要求辅助接待时，令 `TARGET_SCENE_TYPE=CHAT_RECEPTION`。后续生成文件和上传命令必须始终使用这个值，不得依赖 CLI 默认值。

```bash
workctl workflow chat-analysis reception-strategy download --scene-type AUTO_RECEPTION --output-dir "<DELIVERY_ROOT_ABS>/reception_strategies/auto_reception" --format json
```

```bash
workctl workflow chat-analysis reception-strategy download --scene-type CHAT_RECEPTION --output-dir "<DELIVERY_ROOT_ABS>/reception_strategies/chat_reception" --format json
```

如果用户不确定，可分别检查两套固定快照并说明每条策略来自自动接待还是辅助接待；每套都只在快照缺失或 stale 时运行对应 download。用户明确要求重新拉取两套策略时才无条件分别下载。

统一目录结构：

```text
DELIVERY_ROOT_ABS/reception_strategies/
├── auto_reception/
│   ├── index.json
│   └── <序号>_<topic>/SKILL.md
├── chat_reception/
│   ├── index.json
│   └── <序号>_<topic>/SKILL.md
└── draft_strategies/
    └── <商家名或seller>/
        └── <场景>/SKILL.md
```

## 下载当前策略

用户明确要求“拉取/下载线上策略”时，运行对应 sceneType 的 download。成功后必须把实际输出目录解析为绝对路径，并告知用户：`线上策略的本地快照保存在：<绝对路径>`；同时说明后续查看、修改、重建和删除会先检查并优先复用这里的快照。

其他策略操作开始前，只检查目标 sceneType 的固定快照：`AUTO_RECEPTION` 对应 `DELIVERY_ROOT_ABS/reception_strategies/auto_reception/index.json`，`CHAT_RECEPTION` 对应 `DELIVERY_ROOT_ABS/reception_strategies/chat_reception/index.json`。目录和 `index.json` 存在且没有同级 `.stale.json` 时视为有效快照，即使索引显示线上策略为空也不得重复下载；只有快照缺失、stale、用户明确要求重新拉取，或 CLI 返回线上一致性/版本冲突时才执行 download。

普通查看、生成或修改草稿、上传 dry-run、等待确认都不得刷新快照。只有以下成功写操作刷新对应场景：新建策略上传成功、修改或重建上传成功、策略删除成功。刷新必须整体原子替换该场景目录，不得把新旧文件拼在一起。

下载 workflow 会：

1. 调用线上接待策略列表能力。
2. 遇到 `truncated=true` / artifact 摘要时，在 workflow 内部读取完整 artifact。
3. 将每个线上策略拆成独立目录：`<output-dir>/<序号>_<topic>/SKILL.md` 进行保存。
4. 在每个 `SKILL.md` frontmatter 中写入 `name / description / strategyId / sceneType / gmtModified`，正文为线上策略 content。
5. 同时生成 `<output-dir>/index.json`，只包含 `topic / strategyId / path / gmtModified / description / contentChars` 等轻量索引。

Agent 只把 `index.json` 的轻量摘要放入上下文。需要修改具体策略时，读取对应快照 `SKILL.md` 作为只读基线，再在 `draft_strategies` 中生成候选版本；不得直接编辑快照文件。

不要把完整下载结果直接展开到对话上下文，也不要额外保存一个大 JSON 作为主编辑对象。

## 修改已有策略流程

1. 确认 sceneType：用户已明确时使用对应值；未明确时按“默认情景”的 `ask_user` 二选一确定 `TARGET_SCENE_TYPE`。
2. 检查目标场景有效本地快照；存在就直接复用，缺失或 stale 时才运行 download，把当前策略拆成多个本地 `SKILL.md` 文件。若本步实际执行了 download，立即向用户展示快照绝对路径。
3. 读取 `index.json` 并展示概览：`topic / strategyId / gmtModified / description / path`。
4. 根据用户意图匹配 `topic`；多个候选时让用户选择。
5. 读取目标快照 `SKILL.md` 作为只读基线，定位要修改的章节或句子；不得原地编辑。
6. 先提供至少 2 个修改方案，让用户选择具体修改方向。
7. 按用户选择保留原 `strategyId / sceneType / gmtModified`，将修改后的完整候选版本写入 `DELIVERY_ROOT_ABS/reception_strategies/draft_strategies/<商家或seller>/<场景>/SKILL.md`。
8. 向用户展示草稿文件的绝对路径（优先使用可点击文件链接）及前后重点差异，至少包括保留、新增、删除/重写、触发条件或边界变化。
9. 用户看到文件路径、差异和实际覆盖目标并明确确认后，以该草稿文件、原 `gmtModified` 和完整内容执行 `save --yes`。dry-run 仅在需要诊断本地输入时可选执行，不是前置步骤，也不产生可供 `--yes` 信任的确认状态。
10. 若版本检查失败，按下方“版本冲突恢复”处理，不得静默重试。

禁止在没有有效快照基线时覆盖、禁止只上传 diff、禁止修改已有策略时缺少 `strategyId` 或原 `gmtModified`。首次 download 生成的文件已在 frontmatter 中携带这两个字段；有效快照存在时无需为了修改再次下载。

## 基于已有策略生成新版

用户可能要求"生成新 skill"，但希望参考原有线上 SKILL。此时不是从零生成：

1. 先检查目标场景有效本地快照；存在就直接复用，缺失或 stale 时才运行 download。若实际下载，向用户展示快照绝对路径。
2. 将旧版 `topic/description/content` 作为 baseline。
3. 结合用户新要求、文件、对话数据生成新版本地 SKILL，并写入 `draft_strategies/<商家或seller>/<场景>/SKILL.md`；不得覆盖线上快照。
4. 向用户展示每个草稿文件的绝对路径，以及相对旧版的“保留 / 新增 / 删除或重写 / 触发条件或边界变化”重点差异。
5. 用户看到草稿路径和差异并确认后再决定上传方式：
   - 覆盖旧策略：上传文件必须保留原 `strategyId / sceneType / gmtModified`；显式覆盖参数时，同时传原 `--strategy-id`、`--scene-type` 和 `--expected-gmt-modified`。
   - 另存为新策略：上传 workflow 不传 `strategyId`，但必须让用户确认新 `topic`，避免和旧策略混淆。

不要因为任务叫"生成新 skill"就忽略原有 SKILL。只要用户提到基于原有、沿用、优化当前、不要推倒重来，就必须参考旧版。

## 上传与可选本地诊断

需要单独诊断本地文件、frontmatter、参数或正文长度时，可以执行 dry-run：

```bash
workctl workflow chat-analysis reception-strategy save --file "<草稿 SKILL.md 绝对路径>" --scene-type <TARGET_SCENE_TYPE> --output-dir "<DELIVERY_ROOT_ABS>/reception_strategies/<auto_reception或chat_reception>" --dry-run --format json
```

dry-run 不写回线上，也不是强制步骤。它的结果不会被真实上传复用；用户确认后执行的 `save --yes` 会重新校验本地输出目录，并对覆盖操作即时查询线上版本。由下载 workflow 生成的 `SKILL.md` 已带 `strategyId / sceneType / gmtModified`；覆盖时必须保留这些原值，并把原 `gmtModified` 作为 CLI 的预期版本。

如果本地 `SKILL.md` 没有 frontmatter，必须显式传：

```bash
workctl workflow chat-analysis reception-strategy save --file "<草稿 SKILL.md 绝对路径>" --topic "<场景名>" --description "<description>" --scene-type <TARGET_SCENE_TYPE> --output-dir "<DELIVERY_ROOT_ABS>/reception_strategies/<auto_reception或chat_reception>" --dry-run --format json
```

Agent-facing 命令统一使用 `--file <draft_strategies/.../SKILL.md>`，不要在文档或新命令中传播兼容别名。没有先向用户展示草稿文件路径时不得执行真实上传。

上传 workflow 读取的是完整正文，不是片段。若本地文件带 frontmatter，workflow 会把 `name` 映射为 topic、`description` 映射为 description、`strategyId` 映射为覆盖目标、`sceneType` 映射为接待情景，并只把正文写入 content。

真实 save workflow 自身会在写入后查询线上完整列表并原子替换同一场景的本地快照；禁止使用 `save && download`，也不要在 `snapshotRefreshed: true` 后重复 download。读取新 `index.json`，确认 save 返回的 `strategyId` 唯一存在，并核对 `topic / gmtModified` 已是线上新值。然后从这个唯一索引项读取 `file`（缺失时使用 `path`），把刷新后快照中对应 `SKILL.md` 的绝对路径以可点击文件链接展示给用户。不得沿用旧索引序号、按 topic 猜目录，或只重复展示上传前的草稿路径。

- `success: true, snapshotRefreshed: true`：线上写入和本地快照均已核验。
- `partial_success, mutationReconciled: true`：save 响应报错，但期望内容已在线上唯一可见且快照已刷新；说明该事实，禁止重试 save。
- `snapshot_refresh_failed`：线上写入已有成功回执但本地刷新失败；禁止重试 save，只允许同场景 download 修复快照。
- `reception_strategy_mutation_outcome_unknown`：旧目标消失、期望内容不可见或对账失败；不得声称写入成功或失败，不得重试或转为 create。保留原草稿全部 frontmatter，根据返回的 `snapshot_path / next_action` 向用户报告并进入人工恢复。

### 上传新策略

新建策略不传 `--strategy-id`。文件 frontmatter 必须写入已确认的 `sceneType`，真实上传以及可选 dry-run（如执行）均显式传 `--scene-type <TARGET_SCENE_TYPE>`；用户选择辅助接待时该值必须是 `CHAT_RECEPTION`。必须在用户确认后传 `--yes`。

真实上传成功后，使用 save 已刷新的对应场景快照，用返回的 `strategyId` 在新 `index.json` 中核验新策略，并向用户展示该索引项对应的本地快照 `SKILL.md` 路径。


### 覆盖已有策略

覆盖已有策略时，`SKILL.md` 必须保留下载 workflow 写入的 `strategyId / sceneType / gmtModified`。如果基于原文件手工新建文件，则需要显式传 `--strategy-id`、`--scene-type` 和原 `--expected-gmt-modified`。

```bash
workctl workflow chat-analysis reception-strategy save --file "<草稿 SKILL.md 绝对路径>" --scene-type <原 sceneType> --expected-gmt-modified "<原 gmtModified>" --output-dir "<DELIVERY_ROOT_ABS>/reception_strategies/<auto_reception或chat_reception>" --yes --format json
```

执行 `--yes` 时，CLI 会直接调用线上列表工具重新查询同一 sceneType，按 `strategyId` 唯一定位策略并比较 `gmtModified`。只有完全一致才调用保存工具；查询结果不唯一、没有 `gmtModified`、查询失败或版本不一致都停止。`expected-gmt-modified` 是 CLI 专用参数，不会进入后端保存参数。

覆盖上传成功后，使用 save 已刷新的对应场景快照，在新 `index.json` 中核验原 `strategyId` 的 `gmtModified` 已更新，并向用户展示该索引项对应的本地快照 `SKILL.md` 路径。


### 版本冲突恢复

收到 `STRATEGY_VERSION_CONFLICT` 或无法确认线上版本时：

1. 立即停止，不得声称更新成功，也不得自动替换预期版本重试。
2. 保持当前 `DELIVERY_ROOT_ABS/reception_strategies/draft_strategies/<商家或seller>/<场景>/SKILL.md` 草稿不变，避免重新下载覆盖。
3. 用相同 sceneType 重新下载最新版，展示本地修改与线上最新版的 diff。
4. 让用户选择合并、基于最新版重做或放弃本地修改。
5. 用户选择继续时以最新版为基线，保留其 `strategyId / sceneType / gmtModified`，重新展示差异并确认后才能上传；dry-run 仍仅为可选诊断。

### 写入结果不确定恢复

收到 `reception_strategy_mutation_outcome_unknown` 或其它不能证明线上未变更的写入错误时：

1. 立即停止所有写入，不得直接重试，也不得把 UPDATE 草稿改成 CREATE。
2. 原样保留草稿的 `strategyId / sceneType / gmtModified` 和正文；这是恢复证据。
3. 使用 CLI 返回的已对账快照检查旧 ID、topic 和期望内容当前是否可见；只报告可观测事实，不推断“已删除”或“未写入”。
4. 若需恢复缺失策略，先由用户确认恢复方案，再另存恢复/新建草稿；原更新草稿不覆盖、不删元数据。
5. 后端问题排除并完成明确恢复前，不建议“稍后直接重试上传”。


## 删除已有策略

删除是线上真实操作，严格执行以下 1–5 步：

1. 确认目标 sceneType，读取对应场景现有 `index.json`；不存在或存在同级 `.stale.json` 时先运行 download 生成完整快照。
2. 根据用户给出的 topic、序号或 strategyId 匹配唯一目标，核验 `topic / strategyId / sceneType / description / path`；不唯一时必须让用户选择。
3. 展示快照中的实际 `strategyId / sceneType / topic / description / gmtModified`，提醒“删除后线上策略将不可用”，再通过 `ask_user` 请求最终确认。
4. 商家明确确认后执行：

```bash
workctl workflow chat-analysis reception-strategy delete --strategy-id <策略ID> --scene-type <策略类型> --snapshot-index "<DELIVERY_ROOT_ABS>/reception_strategies/<auto_reception或chat_reception>/index.json" --output-dir "<DELIVERY_ROOT_ABS>/reception_strategies/<auto_reception或chat_reception>" --yes --format json
```

5. `--yes` 会独立查询线上并校验快照，删除成功后把线上完整列表写入临时目录并原子替换相同 sceneType 的缓存目录。检查 `snapshotRefreshed: true`，并从新 `index.json` 确认目标 `strategyId` 已不存在。
   - `RECEPTION_SNAPSHOT_CONFLICT` 表示本地快照已过期：停止删除，download 刷新、重新定位目标并让商家重新确认，禁止复用旧确认。
   - `snapshot_refresh_failed` 表示线上删除已经成功但本地刷新失败：禁止重试删除，只运行相同 sceneType/output-dir 的 download 修复快照。
   - Agent 不得手工删除目标子目录、场景缓存根目录、另一场景缓存、`draft_strategies/` 或其他策略目录。

`sceneType` 仅允许 `AUTO_RECEPTION` 或 `CHAT_RECEPTION`，必须使用快照中对应策略的 sceneType。`--dry-run` 仅保留为可选诊断能力；没有真实删除成功回执、`snapshotRefreshed: true` 和新索引核验结果时，不得说“已删除”。

## 展示给商家的内容

查看列表时展示：

| 序号 | 情景 | topic | strategyId | 最后修改时间 |
|---|---|---|---|---|

修改前展示：

- 当前内容摘要
- 修改位置
- diff 或方案
- 是否影响其他 SKILL
- 草稿 `SKILL.md` 的可查看路径
- 前后重点差异：保留、新增、删除/重写、触发条件或边界变化

修改后展示：

- 已修改的 topic
- strategyId
- sceneType
- 实际上传的草稿 `SKILL.md` 路径
- 刷新后新 `index.json` 中该 `strategyId` 对应的本地快照 `SKILL.md` 路径
- 写回结果

删除前展示：

- 待删除的 topic
- strategyId
- sceneType
- description 摘要
- 是否已获得商家确认

删除后展示：

- 被删除的 topic
- strategyId
- sceneType
- 删除工具返回结果；没有成功回执时，不说"已删除"
