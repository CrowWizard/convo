const app = document.getElementById("app");
const meta = document.getElementById("meta");
const copyButton = document.getElementById("copy");
let currentSnapshot = null;

void loadDebugSnapshot();

copyButton.addEventListener("click", async () => {
  if (currentSnapshot === null) return;
  await navigator.clipboard.writeText(JSON.stringify(currentSnapshot, null, 2));
  copyButton.textContent = "已复制";
  setTimeout(() => {
    copyButton.textContent = "复制 JSON";
  }, 1200);
});

async function loadDebugSnapshot() {
  const saved = await chrome.storage.local.get(["lastDebugSnapshot", "lastDebugSnapshotAt"]);
  currentSnapshot = saved.lastDebugSnapshot || null;
  if (currentSnapshot === null) {
    renderEmpty();
    return;
  }

  meta.textContent = `采集时间：${saved.lastDebugSnapshotAt || currentSnapshot.capturedAt || "-"}`;
  renderSnapshot(currentSnapshot);
}

function renderEmpty() {
  app.replaceChildren(section("暂无调试数据", text("请先在淘宝/天猫商品页打开插件，点击“只采集并查看调试数据”。")));
  copyButton.disabled = true;
}

function renderSnapshot(snapshot) {
  app.replaceChildren(
    section("核心字段", fieldGrid([
      ["站点", snapshot.siteType],
      ["Item ID", snapshot.itemId],
      ["标题", snapshot.title],
      ["副标题", snapshot.subtitle],
      ["价格", snapshot.priceText],
      ["库存", snapshot.stockText],
      ["URL", snapshot.sourceUrl],
      ["可见文本长度", String(snapshot.visibleText?.length || 0)]
    ])),
    section("SKU / 规格选项", chips(snapshot.skuOptions || [], "未抽取到 SKU")),
    section("SKU 明细", skuDetails(snapshot.skuDetails || [])),
    section("详情参数", attributes(snapshot.detailAttributes || {})),
    section("主图", imageGrid(snapshot.mainImages || [])),
    section("详情图", imageGrid(snapshot.descImages || [])),
    section("全部图片", imageGrid(snapshot.images || [])),
    section("Selector 命中", selectorTable(snapshot.debugSignals?.selectorMatches || [])),
    section("脚本数据信号", scriptHints(snapshot.scriptDataHints || [])),
    section("可见文本摘要", pre(snapshot.visibleText || "")),
    section("原始 JSON", pre(JSON.stringify(snapshot, null, 2)))
  );
}

function section(title, content) {
  const element = document.createElement("section");
  element.className = "section";
  const heading = document.createElement("h2");
  heading.textContent = title;
  element.append(heading, content);
  return element;
}

function fieldGrid(entries) {
  const grid = document.createElement("div");
  grid.className = "grid";
  for (const [label, value] of entries) {
    const item = document.createElement("div");
    item.className = "field";
    const labelElement = document.createElement("div");
    labelElement.className = "label";
    labelElement.textContent = label;
    const valueElement = document.createElement("div");
    valueElement.className = "value";
    valueElement.textContent = String(value || "-");
    item.append(labelElement, valueElement);
    grid.append(item);
  }
  return grid;
}

function chips(values, emptyText) {
  const wrap = document.createElement("div");
  wrap.className = "chips";
  if (values.length === 0) return text(emptyText);
  for (const value of values) {
    const item = document.createElement("span");
    item.className = "chip";
    item.textContent = String(value);
    wrap.append(item);
  }
  return wrap;
}

function skuDetails(values) {
  if (values.length === 0) return text("未抽取到 SKU 价格库存明细。");
  const table = document.createElement("table");
  table.append(row(["skuId", "选项", "价格", "优惠价", "库存", "库存文案", "状态"], "th"));
  for (const sku of values) {
    table.append(row([
      sku.skuId,
      formatSkuOptions(sku.options || []),
      sku.price || "-",
      sku.promotionPrice || "-",
      sku.quantity === undefined ? "-" : String(sku.quantity),
      sku.quantityText || "-",
      sku.available ? "可售" : "无货"
    ], "td"));
  }
  return table;
}

function formatSkuOptions(values) {
  const text = values
    .map((item) => item && typeof item === "object" ? item.value || item.name || "" : "")
    .filter(Boolean)
    .join(" / ");
  return text || "-";
}

function attributes(record) {
  const entries = Object.entries(record);
  if (entries.length === 0) return text("未抽取到详情参数。");
  return fieldGrid(entries.map(([key, value]) => [key, String(value)]));
}

function imageGrid(values) {
  const urls = values.filter((value) => typeof value === "string" && value.length > 0);
  if (urls.length === 0) return text("未抽取到图片。");
  const grid = document.createElement("div");
  grid.className = "images";
  for (const url of urls) {
    const card = document.createElement("a");
    card.className = "image";
    card.href = url;
    card.target = "_blank";
    card.rel = "noreferrer";
    const image = document.createElement("img");
    image.src = url;
    image.alt = "商品图";
    image.loading = "lazy";
    const caption = document.createElement("div");
    caption.textContent = url;
    card.append(image, caption);
    grid.append(card);
  }
  return grid;
}

function selectorTable(rows) {
  if (rows.length === 0) return text("没有 selector 调试数据。");
  const table = document.createElement("table");
  table.append(row(["名称", "Selector", "命中数", "样本"], "th"));
  for (const item of rows) {
    table.append(row([
      item.name,
      item.selector,
      String(item.count),
      (item.samples || []).join(" | ") || "-"
    ], "td"));
  }
  return table;
}

function scriptHints(values) {
  if (values.length === 0) return text("未发现脚本数据信号。");
  return fieldGrid(values.map((item, index) => [
    `脚本 ${index + 1}`,
    `length=${item.length}; keys=${(item.matchedKeys || []).join(", ") || "-"}`
  ]));
}

function row(values, tagName) {
  const tr = document.createElement("tr");
  for (const value of values) {
    const cell = document.createElement(tagName);
    cell.textContent = String(value || "-");
    tr.append(cell);
  }
  return tr;
}

function pre(value) {
  const element = document.createElement("pre");
  element.textContent = value;
  return element;
}

function text(value) {
  const element = document.createElement("p");
  element.className = "muted";
  element.textContent = value;
  return element;
}
