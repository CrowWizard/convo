# Authoring Standard

用于编写本地 `DELIVERY_ROOT_ABS/reception_strategies/draft_strategies/<商家或seller>/<场景>/SKILL.md`。格式参考真实接待策略成品：结构自然递进，先讲逻辑，再讲概念和高频情况；不要一上来机械罗列"场景一 / 场景二 / 场景三"。

## 场景拆分

固定 3 个场景必须有：

- 询盘开场
- 商品报价
- 物流

动态场景从商家数据中选择 3-5 个高频项，常见包括：

- 样品确认
- OEM/Logo 定制
- 规格答疑
- MOQ 与议价
- 下单与付款
- 认证与质检

通常 6-8 个 SKILL。超过 9 个优先检查是否拆得过碎，单个 SKILL 明显超过约 120 行时再考虑拆分。

## 目录结构

```text
DELIVERY_ROOT_ABS/reception_strategies/
└── draft_strategies/
    └── <商家或seller>/
        ├── 询盘开场/SKILL.md
        ├── 商品报价/SKILL.md
        ├── 物流/SKILL.md
        └── <动态场景>/SKILL.md
```

默认每个场景只有一个 `SKILL.md`，不加 README、索引文件、references、assets 或 scripts，除非用户明确要求。

## SKILL.md 结构

```markdown
---
name: <场景名>
description: <商家名或品类词>在<场景>下使用。包含买家常见英文原话、产品关键词、中文同义词和边界条件。必须写成单行。
sceneType: <AUTO_RECEPTION 或 CHAT_RECEPTION，必须使用本轮 ask_user 的选择>
---

### 这一步在解决什么

### <必要时写具体术语/规格/类型标题>

### <本场景的接待思路标题>

### <真实高频情况标题>

### 信息不全时的过渡话

### 几个红线 / 常见错误
```

新建 / 重建 SKILL 的 frontmatter 写入 `name`、`description` 和本轮经 `ask_user` 确认的 `sceneType`；`sceneType` 只能是 `AUTO_RECEPTION` 或 `CHAT_RECEPTION`。下载线上策略得到的文件继续保留 `strategyId`、`sceneType`、`gmtModified` 供覆盖上传使用；修改正文时不得修改或删除这三个字段，其中原 `gmtModified` 供 CLI 上传前检查线上版本。`description` 用来判断何时使用，因此正文里不要再写单独的"何时使用"章节。正文标题一律从 `###` 起步，不要用一级标题或二级标题。`name` 不带商家前缀，路径已经表达归属。

强制递进：

1. `### 这一步在解决什么` 放第一节，原样保留标题。用一两段讲清买家通常想要什么、业务员目标是什么、最容易翻车的点。
2. 如果本场景有必须先分清的概念，写一个具体标题，例如 `### 贸易术语 EXW/DDP/CIF 区别`、`### 关键规格与术语`、`### 包装定制方案与起订量对照`。不要把 `[换成...]`、`若干个真实高频情况` 这类说明文字泄漏到成品。
3. 写推进思路，例如 `### 报价推进顺序`、`### 开场收单顺序`、`### 定制服务接待与设计推进思路`。
4. 主体直接写多个具体 `###` 小节，标题像人话，例如 `### 买家只说 how much 时`、`### 买家拿参考图要同款`、`### 嫌运费贵`。禁止用"场景一 / 场景二 / 场景三"。
5. 需要时用 `### 信息不全时的过渡话` 和 `### 几个红线 / 常见错误` 收尾。

## 内容规则

- 视角写给接待 Agent，不是写给买家，也不是写给当前操作者。
- 必须保留输入材料或线上已有 SKILL 中明确出现的稳定商家信息：产品线、SKU、价格区间、MOQ、工厂能力、认证、包装、交期等。
- 生成 / 修改阶段通常看不到运行时商品知识、商家知识和物流知识，不要假装已经查过。价格、MOQ、运费、时效、库存、规格参数等具体值，只有在用户输入、上传文件、默认近 7 天对话（用户明确指定时最多近 30 天窗口）或线上已有 SKILL 中明确出现时才能写死。
- 买家个人信息必须移除：姓名、手机号、WhatsApp、WeChat、详细地址、邮箱等。
- 具体数字没有来源时，不要写 `（待补充）` 占位；改写成接待 AI 在运行时"先查商品知识 / 商家知识 / 物流知识确认"，再用过渡话稳住买家。
- 话术尽量来自商家文件或真实对话，可轻微润色，但不要变成通用八股。
- 每条话术 1-2 句，可分多条消息发；避免长段落和 `Dear Sir/Madam`。
- 同一种情况给 2-3 种不同说法，避免接待 AI 每次只会同一句。
- 不强调语种，外层 Agent 负责翻译；示例话术可用英文。
- 不写主动多日跟进、平台风控、拉线下、安全合规类策略。

## 知识优先口径

生成的 SKILL 正文尽量不要出现软件/系统意义的"工具""接口"字样，商家看不懂。统一写成接待 AI 可参考三类知识：

| 知识 | 包含什么 |
|---|---|
| 商家基础知识 | 公司、所在地、工厂/贸易商属性、认证、合作方式 |
| 商品知识 | 型号、规格、材质、价格、MOQ、包装、定制、样品、库存 |
| 物流知识 | 可发国家、运输方式、运费、时效、清关、轨迹 |

涉及实时价格、库存、运费、交期时，要求接待 AI 先从对应知识里确认。拿不到时，用过渡话稳住买家：

- `Let me double-check the latest price with our factory and get back to you shortly.`
- `Good question. I want to give you accurate shipping cost, so let me verify it first.`
- `One moment, I am checking the current stock and earliest shipping time.`

禁止让接待 Agent 编造实时结果。

## 典型场景写法

每个高频情况小节至少包含：

- 怎么判断：买家怎么说或发了什么。
- 怎么接：先做什么、再问什么、何时才能报价/承诺。
- English 短句话术：2-3 条自然短句。
- 边界：何时不要直接承诺、何时需要先确认知识。

目标长度约 75-120 行。太短通常说明没有学透真实对话；太长通常说明应该拆方向或精简。

## 写入 Skill 库字段映射

上传必须通过 `workctl workflow chat-analysis reception-strategy save`。不要在 Agent 主流程直接 bash 调底层 workctl 上传。

上传 workflow 会读取本地 `SKILL.md`：

| 本地 SKILL.md | 上传 workflow 映射 |
|---|---|
| frontmatter `name` | topic |
| frontmatter `description` | description |
| frontmatter `strategyId` | 覆盖已有策略的目标 ID；新建策略为空或不写 |
| frontmatter `sceneType` | 接待情景；用户确认默认场景时写 `AUTO_RECEPTION`，用户选择辅助接待时必须写 `CHAT_RECEPTION` |
| frontmatter `gmtModified` | 下载时的线上版本；覆盖时作为 CLI 即时查询比较的预期值，不发送给后端；新建策略不写 |
| 正文，去掉 frontmatter | content |
| 命令行 `--scene-type` | 上传时始终显式传入，并与 frontmatter `sceneType` 保持一致 |
| 命令行 `--expected-gmt-modified` | 仅覆盖已有策略时显式传原 `gmtModified`；CLI 内部使用，不属于后端 schema |

商家看到草稿路径（重建/修改时还包括重点差异）并明确确认后，才传 `--yes` 真正写回。dry-run 仅为可选本地诊断，不是强制前置步骤。
