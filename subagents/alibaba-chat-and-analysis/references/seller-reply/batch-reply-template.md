# 批量回复输出模板

批量回复结果必须使用本文件的 HTML 宽表模板输出，不使用普通 Markdown 管道表。普通 Markdown 表格无法声明列宽，容易把「沉寂时长」「回复策略」等列压成竖排。

本文件只用于 `delivery_mode=preview`。`delivery_mode=direct_send` 时不得使用本模板、不得生成重点买家多方案，也不得展示下方发送确认提示；每个获批买家只生成一个 `reply_default.txt`，发送后按 `seller-reply.md` 的“直接发送结果”汇总。

## 输出要求

- 表格外层必须带 `overflow-x:auto`，表格必须设置 `min-width`，让表格优先横向拓展/横向滚动，而不是把列压窄导致内容纵向拉长。
- 表格列优先级：买家名称 > 沉寂时长 > 沟通现状 > 完整回复策略 > 完整回复话术与译文 > 跳转链接。
- 输出必须先说明本次圈选买家数、重点买家多方案详细回复数、批量表格回复数、跳过买家数。
- 仅排除已在表格前进行多方案详细展示的重点买家。重点买家若只有 1 个回复方案，必须进入批量表格。生成 `<tbody>` 前，优先按 `contactAliId`、其次按 `conversationId`、最后按 `contactName` 从批量数据集中排除已多方案详细展示的重点买家，并校验重点买家多方案详细回复集合与批量表格回复集合没有交集。
- 沉寂时长列需展示买家沉寂时长。
- 沟通现状列需概括买家当前所处阶段、明确需求、沉寂原因或主要卡点，不要写成回复策略。
- 回复策略列需包含策略方向名 + 简要策略分析，不要只写一个词。
- 建议回复列需先展示买家语种的完整话术原文，再用 `<br><blockquote>译文：...</blockquote>` 展示用户 query 语种译文；不要在单元格内使用 `> 译文：...`。
- 若买家语种与用户语种一致，则省略译文。
- 表格中每个买家的话术内容应当完整展示，不要截断。
- 发送回复列必须使用 `<a href="完整链接">复制并打开聊天</a>`，链接必须使用完整的 URL 编码后的话术拼接，不要截断 `replyContent` 参数值。
- HTML 表格中不要手写换行把短列内容拆成竖排；买家、沉寂时长、发送回复等短列保持短文本，长内容集中在「沟通现状」「回复策略」「建议回复」列内自然换行。
- 输出后保留提示：`> 如需某个买家的完整 3 方案版本，请指定买家名称。是否需要我直接发送以上回复？你可以回复：全部发送 / 发送指定买家 / 暂不发送。`
- 表格后如需补充分析，只输出表格之外的新增洞察，例如整体买家分层、共性需求/异议、优先跟进顺序、风险提醒、下一步运营动作；不要逐个买家重复表格中的沟通现状、回复策略或话术建议。
- 若有被过滤/跳过买家，必须在回复建议表后输出「未生成回复的买家」列表，列出买家、contactAliId、sellerAliId、原因；不得静默省略。

## 模板

## 批量回复建议

本次圈选 **N** 个买家，其中 **D** 个重点买家已在上方进行多方案详细回复，**X** 个买家进入下方批量回复表格（包括仅生成 1 个方案的重点买家），**Y** 个因非当前账号对接或缺少必要字段未生成回复。

<div style="max-width:100%; overflow-x:auto;">
<table style="min-width:1500px; table-layout:fixed; border-collapse:collapse;">
  <colgroup>
    <col style="width:180px;">
    <col style="width:120px;">
    <col style="width:260px;">
    <col style="width:300px;">
    <col style="width:520px;">
    <col style="width:120px;">
  </colgroup>
  <thead>
    <tr>
      <th>买家</th>
      <th>沉寂时长</th>
      <th>沟通现状</th>
      <th>回复策略</th>
      <th>建议回复（买家语种）/ 译文（用户语种）</th>
      <th>发送回复</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td>Summer Zhang</td>
      <td>2.5h</td>
      <td>买家正在比价，重点关注 MOQ、单价和批量折扣</td>
      <td>促单助攻：价格确认 + MOQ 引导，通过报价和阶梯优惠锁定意向</td>
      <td>Hi Summer! The MOQ for this product is 20pcs at $12.4/pc. For orders over 100pcs, we can offer 10% off. Would you like a formal quotation?<br><blockquote>译文：嗨 Summer！这个产品 MOQ 是 20 件，单价 $12.4。超过 100 件可以打 9 折。需要我给你出一份正式报价单吗？</blockquote></td>
      <td><a href="完整chatLink&replyContent=完整URL编码后的买家语种回复原文">复制并打开聊天</a></td>
    </tr>
    <tr>
      <td>Mike Johnson</td>
      <td>5天</td>
      <td>买家已沉寂 5 天，近期关注针织品类但暂无明确新需求</td>
      <td>激活营销：新品推荐，结合近期关注品类推荐新款重新建联</td>
      <td>Hello Mike! We just launched new knit tops for the upcoming season. Want me to share some options?<br><blockquote>译文：你好 Mike！我们刚上了新一季的针织上衣款式，要不要我给你发一些选品？</blockquote></td>
      <td><a href="完整chatLink&replyContent=完整URL编码后的买家语种回复原文">复制并打开聊天</a></td>
    </tr>
  </tbody>
</table>
</div>

<!-- 仅当 Y > 0 时输出下方「未生成回复的买家」列表；若 Y = 0，不要输出本段。 -->

### 未生成回复的买家

| 买家 | contactAliId | sellerAliId | 原因 |
|---|---|---|---|
| <买家名称> | <contactAliId> | <sellerAliId> | <非当前账号对接 / 接待员不匹配 / 必要字段缺失 / 接口异常等真实原因> |

> 如需某个买家的完整 3 方案版本，请指定买家名称。是否需要我直接发送以上回复？你可以回复：全部发送 / 发送指定买家 / 暂不发送。
