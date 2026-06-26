---
name: convo-admin
description: 克制、可信、状态清晰的工作流引擎管理后台设计系统
colors:
  background: "oklch(98.7% 0.006 260)"
  foreground: "oklch(18.0% 0.012 270)"
  canvas: "oklch(92.0% 0.010 265)"
  card: "oklch(98.7% 0.006 260)"
  popover: "oklch(98.7% 0.006 260)"
  primary: "oklch(22.0% 0.014 270)"
  primary-foreground: "oklch(97.0% 0.006 260)"
  secondary: "oklch(96.0% 0.010 270)"
  muted: "oklch(96.0% 0.010 270)"
  muted-foreground: "oklch(52.0% 0.018 270)"
  accent: "oklch(93.8% 0.012 270)"
  accent-foreground: "oklch(22.0% 0.014 270)"
  border: "oklch(91.0% 0.011 270)"
  input: "oklch(91.0% 0.011 270)"
  destructive: "oklch(64.0% 0.220 28)"
  draft: "oklch(95.0% 0.044 80)"
typography:
  display:
    fontFamily: "Instrument Sans, system-ui, sans-serif"
    fontSize: "1.875rem"
    fontWeight: 600
    lineHeight: 1.2
  headline:
    fontFamily: "Instrument Sans, system-ui, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 600
    lineHeight: 1.3
  title:
    fontFamily: "Instrument Sans, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 600
    lineHeight: 1.4
  body:
    fontFamily: "Instrument Sans, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Instrument Sans, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.3
rounded:
  sm: "0.25rem"
  md: "0.375rem"
  lg: "0.5rem"
  xl: "0.75rem"
spacing:
  xs: "0.375rem"
  sm: "0.5rem"
  md: "0.75rem"
  lg: "1rem"
  xl: "1.5rem"
  xxl: "2rem"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-foreground}"
    rounded: "{rounded.md}"
    padding: "0.5rem 1rem"
    height: "2.25rem"
  button-outline:
    backgroundColor: "{colors.background}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.md}"
    padding: "0.5rem 1rem"
    height: "2.25rem"
  input-default:
    backgroundColor: "transparent"
    textColor: "{colors.foreground}"
    rounded: "{rounded.md}"
    padding: "0.25rem 0.75rem"
    height: "2.25rem"
  card-default:
    backgroundColor: "{colors.card}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.xl}"
---

# Design System: convo-admin

## 1. Overview

**Creative North Star: "Quiet Control Room"**

convo-admin 的后台视觉像一间安静的引擎控制室：操作者持续盯着 Flow DSL、Intent Adapter、Tool、LLM Slot Provider、Knowledge Provider 和租户配置，界面不能抢任务的注意力。系统用低饱和中性色、紧凑组件、明确边界和稳定状态帮助用户判断优先级。它不是品牌秀场，而是可以连续工作数小时的工具。

默认使用 Restrained color strategy：中性色承担 90% 以上界面面积，primary 只用于关键动作、当前选择和少量状态强调。后台主应用不跟随任何租户的品牌或主题色漂移，租户配置只在数据与命名上隔离，不污染全局视觉。

技术栈基于 React、Tailwind CSS、shadcn/ui、CSS Variables、Radix primitives、Lucide icons 和 Instrument Sans。落地时先建立 token 与基础组件语义，再构建管理页面。不要先堆业务页面。

**Key Characteristics:**

- 桌面优先的后台应用壳：icon rail、可折叠二级 sidebar、内容工作区。
- 克制中性色：背景、卡片、边框、muted 和 accent 承担层级。
- 组件状态完整：hover、focus、disabled、loading、empty、error、selected 都必须存在。
- 配置可读性优先：Flow DSL、Tool schema、Adapter 配置这类结构化内容必须保证可读、可校验、可回滚。
- 信息密度优先：表格、列表和配置树可以紧凑，但边界必须清晰。
- 租户隔离在配置层：不同租户的 Flow / Adapter / Provider 配置互不串改，UI 不切换主题色。

## 2. Colors

调色盘以冷灰中性色为主体，primary 是接近墨色的功能色，不是装饰色。token 集中定义在前端样式入口（CSS Variables / Tailwind theme），Tailwind 通过语义 token 消费。

### Primary

- **Control Ink** (`primary`): 用于主按钮、当前选择和关键系统操作。它必须稀有，出现时代表可执行动作或明确归属。
- **Control Ink Foreground** (`primary-foreground`): 用于 primary 上的文字和图标。保持接近纸白但带冷灰倾向，避免纯白刺眼。

### Secondary

- **Utility Mist** (`secondary`): 用于次级按钮、轻量背景和弱强调区域。它提供可点击感，不承担主操作。
- **Report Green** (`--vis-secondary-color`): 用于运行指标、图表正向数据和成功状态的少量强调，不用于普通装饰。

### Tertiary

- **Draft Sand** (`draft`): 用于未发布 Flow 草稿、待审核配置和内部说明。它是少量暖色例外，用来在冷灰系统里标记“尚未生效”的内部语境。
- **Destructive Coral** (`destructive`): 用于删除、失败、危险配置和不可恢复动作。只在错误或破坏性语义中使用。

### Neutral

- **Workbench Canvas** (`canvas`): 主应用最外层画布。它让内部 `background` 工作区像嵌入的操作面板。
- **Task Surface** (`background`, `card`, `popover`): 页面、卡片、弹层和内容容器的主表面。默认平整，靠边框与 tonal layering 建立层级。
- **Soft Divider** (`border`, `input`): 表格、输入、侧栏和容器边界。边框应轻，不应成为视觉主角。
- **Muted Copy** (`muted-foreground`): 次要说明、空状态、表头、侧栏 label 和辅助信息。
- **Selection Wash** (`accent`): hover、active、selected、sidebar active 的低饱和填充。

### Named Rules

**The Token First Rule.** 页面禁止直接硬编码颜色。所有主色、中性色、边框、侧栏、输入、图表颜色必须通过语义 token 进入 Tailwind。

**The Tenant Boundary Rule.** 租户配置只在数据与命名层隔离，主应用 primary 与全套 token 保持系统统一，不随租户主题漂移。

**The Warm Exception Rule.** 暖色只用于 destructive、draft、warning 或真实业务状态。不要把暖色当装饰。

## 3. Typography

**Display Font:** Instrument Sans, system-ui, sans-serif

**Body Font:** Instrument Sans, system-ui, sans-serif

**Label/Mono Font:** Instrument Sans, system-ui, sans-serif

**Character:** 单一 sans 字体让后台像原生工具，减少跨屏差异。层级来自字号、字重、muted 色和间距，而不是花哨字体。

### Hierarchy

- **Display** (600, 1.875rem, 1.2): 只用于页面级标题、设置首页或空状态主句。后台中不要滥用超大标题。
- **Headline** (600, 1.25rem, 1.3): 用于页面 header、dialog title、配置区块和分组。
- **Title** (600, 1rem, 1.4): 用于卡片标题、表单分组、列表项主信息和二级导航标题。
- **Body** (400, 0.875rem, 1.5): 用于表格、表单说明和常规正文。长文最大行长控制在 65 到 75ch。
- **Label** (500, 0.75rem, 1.3): 用于按钮小尺寸、badge、表头、metadata、输入提示和状态标签。

### Named Rules

**The Single Tool Font Rule.** 后台不使用 display font、手写体或营销字体。Instrument Sans 或等价系统 sans 足够表达专业感。

**The Muted Metadata Rule.** 次要信息先用 `muted-foreground` 和 label scale 降噪，不要靠降低透明度制造不可读文本。

## 4. Elevation

convo-admin 使用轻阴影与 tonal layering 的混合策略。默认表面靠 `border`、`background`、`card`、`popover`、`canvas` 和 `accent` 区分层级，阴影只给可浮动组件、卡片、输入、下拉、dialog 和 command bar。不要制造厚重立体感。

### Shadow Vocabulary

- **Hairline Surface** (`border` + no shadow): 页面分区、表格行、侧栏分隔和普通容器。
- **Low Lift** (`shadow-sm`): 输入、outline button、DataTable 容器和轻量业务卡片。
- **Panel Lift** (`shadow`): 标准 Card，表示可独立阅读的内容块。
- **Overlay Lift** (`shadow-md` / `shadow-lg`): Dropdown、Select、Dialog、Sheet、Command bar 和 Popover。

### Named Rules

**The Flat Until Floating Rule.** 静态工作区默认平，只有浮层、hover 或独立容器可以获得阴影。

**The Border Carries Structure Rule.** 后台结构优先用轻边框和 tonal surface 表达，不用重阴影切页面。

## 5. Components

### Buttons

- **Shape:** 中等圆角，默认 `rounded-md`，高度 2.25rem。
- **Primary:** `bg-primary text-primary-foreground shadow hover:bg-primary/90`，用于保存、发布、创建、确认等主动作。
- **Hover / Focus:** hover 只调整 tonal 强度，focus 使用 1px ring。disabled 使用 `opacity-50` 且不可点击。
- **Secondary / Ghost / Link:** outline 用于常规次动作，ghost 用于工具栏和导航，link 只用于真实链接，不用于按钮伪装。

### Chips

- **Style:** Badge 使用 `rounded-md border px-2.5 py-0.5 text-xs font-semibold`。
- **State:** default、secondary、destructive、outline、draft 必须语义化。不要为普通标签制造随机颜色。

### Cards / Containers

- **Corner Style:** 标准 Card 使用柔和大圆角 `rounded-xl`，DataTable 使用 `rounded-lg`。
- **Background:** 普通容器使用 `bg-card` 或 `bg-background`，hover 使用 `bg-accent` 或 `bg-muted/30`。
- **Shadow Strategy:** 静态分区少阴影，独立内容块可使用 `shadow`，表格容器使用 `shadow-sm`。
- **Border:** 默认有 1px 语义边框。禁止用粗侧边条作为卡片强调。
- **Internal Padding:** 小列表项 0.5rem 到 0.75rem，业务卡片 1rem 到 1.5rem，dialog 1.5rem。

### Inputs / Fields

- **Style:** 输入为 `h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm`。
- **Focus:** 使用 `focus-visible:ring-1 focus-visible:ring-ring`，不要用大面积 glow。
- **Error / Disabled:** 错误状态使用 destructive 文案和边界提示；disabled 必须降低不透明度并显示不可操作 cursor。

### Code / DSL Editor

- **Style:** Flow DSL（YAML）与 Tool schema 编辑使用等宽 fallback（`ui-monospace, SFMono-Regular, Menlo, monospace`），容器 `rounded-md border bg-card shadow-sm`，行高略宽以利阅读。
- **Validation:** 编辑器旁维持校验面板，错误使用 destructive 文案与行内定位；未通过校验时禁用发布按钮。
- **Draft vs Published:** 草稿态使用 draft 暖色边框/标签；已发布态使用 muted + success accent，避免误以为草稿已生效。

### Navigation

- **Style:** 主应用壳是 3rem icon rail 加 14rem 可折叠二级 sidebar。外层画布使用 `bg-canvas p-1.5`，内部工作区使用 `rounded-lg overflow-hidden bg-background`。
- **States:** active 和 hover 使用 `sidebar-accent`，图标保持 Lucide 线性风格。折叠状态依赖 tooltip 说明，不另造导航语法。
- **Tenant Switch:** 租户切换在顶部，只切换数据上下文，不切换主题色或 token。
- **Mobile:** 当前后台桌面优先，小屏显示提示或降级。需要移动端后台时必须重新规划结构，不要直接缩放 sidebar。

### Tables

- **Style:** 表格容器 `rounded-lg border bg-card shadow-sm`，表头 sticky，表头底色 `bg-muted/40`，行 hover `bg-muted/30`。
- **Density:** 默认 text-sm，单元格 `px-4 py-3`，估算行高 52px。高密度数据需要虚拟滚动而不是缩小字体。
- **States:** loading、empty、search、selected、sortable 必须保留。空状态可使用 Lucide Ghost 或等价轻量图标。

### Dialogs / Menus / Command Bar

- **Style:** Dialog 居中、`max-w-lg`、`p-6`、`shadow-lg`，Overlay 使用前景半透明或固定深遮罩。
- **Command Bar:** `CTRL+K` 式大弹窗，宽度约 50vw，高度约 50vh，底部展示快捷键提示，可快速跳转 Flow / Tool / 租户配置。
- **Rule:** 复杂配置必须落在页面或侧栏，不要被塞进多层 modal。

### Form & Config Patterns

- **Layout:** 配置页优先单栏 + 分组 Card，敏感项（端点、Key）使用密码化输入和“显示/隐藏”切换，不回显明文。
- **Test Action:** Adapter / Provider / Tool 配置页必须内置试运行（dry-run）按钮，结果以只读 Card + 表格呈现，成功用 Report Green、失败用 destructive。

## 6. Do's and Don'ts

### Do:

- **Do** 先建立 token 文件（CSS Variables → Tailwind semantic colors），再构建基础组件，最后做管理页面。
- **Do** 复用 shadcn/ui 的 Button、Input、Card、Table、Dialog、Sidebar、Badge、Tooltip 和 Form 词汇，统一而非散写。
- **Do** 保留桌面后台应用壳：icon rail、二级 sidebar、rounded 工作区、command bar。
- **Do** 为每个业务状态设计 loading、empty、error、disabled、selected 和 pending 表达。
- **Do** 让租户配置在数据与命名层隔离，后台保持统一中性色与低饱和状态色。
- **Do** 使用 Lucide 风格线性图标，尺寸通常为 16px 到 20px。
- **Do** 为 Flow / Tool / Adapter 配置提供校验与试运行反馈，避免直接发布未验证配置。

### Don't:

- **Don't** 使用大面积渐变、玻璃拟态、霓虹深色、英雄指标模板或相同图标卡片网格。
- **Don't** 用粗 `border-left` 或 `border-right` 做卡片强调。用背景 tint、完整边框、图标或 badge 表达语义。
- **Don't** 使用渐变文字。强调来自字重、尺寸、位置和语义色。
- **Don't** 把租户的品牌色、欢迎页或营销视觉搬到后台主应用。
- **Don't** 绕过 token 在业务页直接写随机 hex、HSL 或 Tailwind 色阶。
- **Don't** 把复杂配置默认做成 modal。先考虑页面、侧栏、内联展开和命令栏。
- **Don't** 牺牲表格的 sticky header、虚拟滚动、搜索、空状态和加载状态。
- **Don't** 允许未校验的 Flow DSL 或 Tool schema 直接发布生效。