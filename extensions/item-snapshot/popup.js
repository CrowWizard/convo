const fields = {
  uploadCode: document.getElementById("uploadCode")
};
const uploadButton = document.getElementById("upload");
const debugButton = document.getElementById("debug");
const statusBox = document.getElementById("status");

void restoreSettings();
uploadButton.addEventListener("click", () => void collectAndUpload());
debugButton.addEventListener("click", () => void collectAndDebug());

async function restoreSettings() {
  const saved = await chrome.storage.sync.get(["uploadCode"]);
  fields.uploadCode.value = saved.uploadCode || "";
}

async function collectAndUpload() {
  setStatus("正在采集当前淘宝页...", "hint");
  setBusy(true);
  try {
    await chrome.storage.sync.set({
      uploadCode: fields.uploadCode.value.trim()
    });
    const snapshot = await collectCurrentSnapshot(false);
    setStatus("正在上传快照...", "hint");
    const response = await chrome.runtime.sendMessage({
      type: "uploadSnapshot",
      serverOrigin: window.ITEM_SNAPSHOT_SERVER_ORIGIN,
      uploadCode: fields.uploadCode.value,
      snapshot
    });
    if (!response || response.ok !== true) throw new Error(response?.message || "上传失败");
    setStatus(`上传成功，jobId: ${response.result.id}\n正在打开后台导入任务预览...`, "success");
    await chrome.runtime.sendMessage({
      type: "openImportJob",
      serverOrigin: window.ITEM_SNAPSHOT_SERVER_ORIGIN,
      jobId: response.result.id
    });
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "采集或上传失败", "error");
  } finally {
    setBusy(false);
  }
}

async function collectAndDebug() {
  setStatus("正在采集调试数据...", "hint");
  setBusy(true);
  try {
    const snapshot = await collectCurrentSnapshot(true);
    await chrome.storage.local.set({
      lastDebugSnapshot: snapshot,
      lastDebugSnapshotAt: new Date().toISOString()
    });
    setStatus("调试数据已生成，正在打开调试页...", "success");
    await chrome.tabs.create({ url: chrome.runtime.getURL("debug.html") });
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "调试采集失败", "error");
  } finally {
    setBusy(false);
  }
}

async function collectCurrentSnapshot(debug) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || tab.id === undefined) throw new Error("未找到当前标签页");
  if (!/^https:\/\/(item\.taobao\.com|detail\.tmall\.com)\//.test(tab.url || "")) {
    throw new Error("请在淘宝或天猫商品详情页使用插件");
  }

  const [result] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: collectSnapshot,
    args: [debug]
  });
  if (!result || !result.result) throw new Error("页面快照采集失败");
  return result.result;
}

function setBusy(value) {
  uploadButton.disabled = value;
  debugButton.disabled = value;
}

function setStatus(message, className) {
  statusBox.textContent = message;
  statusBox.className = `status ${className}`;
}

function collectSnapshot(debug = false) {
  const compact = (value) => String(value || "").replace(/\s+/g, " ").trim();
  const rawBodyText = document.body?.innerText || "";
  const bodyText = compact(rawBodyText);
  const meta = (selector) => compact(document.querySelector(selector)?.getAttribute("content"));
  const unique = (values) => Array.from(new Set(values.filter(Boolean)));
  const hostname = location.hostname;
  const siteType = /(^|\.)tmall\.com$/.test(hostname) ? "tmall" : "taobao";
  const itemId = new URL(location.href).searchParams.get("id") || "";
  const toRecord = (value) => value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const readIceRes = () => {
    const context = window.__ICE_APP_CONTEXT__;
    return toRecord(toRecord(toRecord(toRecord(context).loaderData).home).data).res || null;
  };
  const normalizePriceText = (values) => {
    const prices = values.flatMap((value) => {
      const text = compact(value);
      const currencyMatches = Array.from(text.matchAll(/[¥￥]\s*\d+(?:\.\d+)?\s*(?:起)?/g))
        .map((matched) => compact(matched[0]));
      if (currencyMatches.length > 0) return currencyMatches;
      return /^\d+(?:\.\d+)?\s*(?:起)?$/.test(text) ? [`￥${text}`] : [];
    });
    return Array.from(new Set(prices)).slice(0, 3).join(" / ");
  };
  const extractStockText = (value) => {
    const text = compact(value);
    const quantityMatched = /数量\s*(有货|无货|缺货|库存紧张)/.exec(text);
    if (quantityMatched) return quantityMatched[1];
    const stockMatched = /(库存\s*\d+\s*件|现货|有货|无货|缺货|库存紧张)/.exec(text);
    return stockMatched ? compact(stockMatched[1]) : "";
  };
  const addAttributeLine = (result, line, maxCount) => {
    if (Object.keys(result).length >= maxCount) return;
    const matched = /^([^：:]{2,24})[：:]\s*(.{1,120})$/.exec(line);
    if (matched) result[matched[1].trim()] = matched[2].trim();
  };
  const addMatchedAttribute = (result, key, text, pattern) => {
    if (result[key]) return;
    const matched = pattern.exec(text);
    if (matched && matched[1]) result[key] = String(matched[1]).replace(/\s+/g, " ").trim().slice(0, 240);
  };
  const textOf = (selector) => compact(document.querySelector(selector)?.textContent || "");
  const textsOf = (selector) => Array.from(document.querySelectorAll(selector))
    .map((element) => compact(element.textContent))
    .filter(Boolean);
  const firstText = (selectors) => {
    for (const selector of selectors) {
      const text = textOf(selector);
      if (text.length > 0) return text;
    }
    return "";
  };
  const normalizeImageUrl = (value) => {
    const raw = compact(value).replace(/^\/\//, "https://");
    if (!/^https?:\/\//.test(raw) || !/(?:alicdn|taobao|tmall|tbcdn)/.test(raw)) return "";
    return raw
      .replace(/_(?:\d+x\d+(?:q\d+)?|q\d+|sum)\.jpg_\.webp$/i, "")
      .replace(/_(?:\d+x\d+(?:q\d+)?|q\d+|sum)\.[a-z]+(?:_\.webp|_.webp)?$/i, "")
      .replace(/_\.webp$/i, "");
  };
  const imageFrom = (image) => normalizeImageUrl(
    image.getAttribute("data-src")
      || image.getAttribute("data-ks-lazyload")
      || image.getAttribute("data-lazyload")
      || image.currentSrc
      || image.src
      || ""
  );
  const imagesOf = (selector) => unique(Array.from(document.querySelectorAll(selector))
    .filter((element) => element instanceof HTMLImageElement)
    .map(imageFrom));
  const sampleSelector = (name, selector) => {
    const nodes = Array.from(document.querySelectorAll(selector));
    return {
      name,
      selector,
      count: nodes.length,
      samples: nodes
        .map((element) => compact(element.textContent || element.getAttribute("content") || ""))
        .filter(Boolean)
        .slice(0, 5)
    };
  };
  const extractSkuGroups = () => {
    const groups = [];
    const skuItems = Array.from(document.querySelectorAll("#skuOptionsArea *"))
      .filter((element) => /\bskuItem--/.test(String(element.className || "")));
    for (const item of skuItems) {
      const label = compact(item.querySelector("[class*=ItemLabel] [title], [class*=labelWrapTitle] [title]")?.getAttribute("title"))
        || compact(item.querySelector("[class*=ItemLabel], [class*=labelWrapTitle]")?.textContent);
      const values = unique(Array.from(item.querySelectorAll("*"))
        .filter((element) => /\bvalueItem--/.test(String(element.className || "")))
        .map((element) => compact(
          element.querySelector("[class*=valueItemText]")?.getAttribute("title")
            || element.querySelector("[class*=valueItemText]")?.textContent
            || element.getAttribute("title")
            || element.textContent
        ))
        .map((value) => value.replace(/\s*推荐\s*$/, ""))
        .filter((value) => value.length >= 2 && value.length <= 80 && !/切换大图模式|数量有货/.test(value)));
      if (label.length > 0 && values.length > 0) groups.push({ label, values });
    }
    return groups;
  };
  const textFromPrice = (price) => {
    const record = toRecord(price);
    const text = record.priceText
      || record.price
      || record.value
      || record.text
      || record.priceMoney
      || record.cent
      || record.priceCent
      || record.priceTextList;
    if (typeof record.cent === "number") return `￥${(record.cent / 100).toFixed(2).replace(/0+$/, "").replace(/\.$/, "")}`;
    if (typeof record.priceCent === "number") return `￥${(record.priceCent / 100).toFixed(2).replace(/0+$/, "").replace(/\.$/, "")}`;
    return compact(Array.isArray(text) ? text.join("-") : text);
  };
  const numberFromStock = (value) => {
    const text = compact(value);
    const matched = /\d+/.exec(text);
    return matched ? Number(matched[0]) : Number.NaN;
  };
  const readStructuredSku = (res) => {
    const skuBase = toRecord(res.skuBase);
    const skuCore = toRecord(res.skuCore);
    const props = Array.isArray(skuBase.props) ? skuBase.props : [];
    const skuDimensions = props.map((prop) => {
      const values = Array.isArray(prop.values) ? prop.values : [];
      return {
        pid: compact(prop.pid || prop.propId || prop.name),
        name: compact(prop.name || prop.propName || prop.pid),
        values: values.map((value) => ({
          vid: compact(value.vid || value.valueId || value.name),
          name: compact(value.name || value.valueName || value.vid),
          image: normalizeImageUrl(value.image || value.img || value.url),
          selected: value.selected === true,
          empty: value.empty === true || value.disabled === true
        })).filter((value) => value.vid.length > 0 || value.name.length > 0)
      };
    }).filter((dimension) => dimension.name.length > 0 && dimension.values.length > 0);
    const dimensionMap = new Map(skuDimensions.flatMap((dimension) => dimension.values.map((value) => [
      `${dimension.pid}:${value.vid}`,
      { pid: dimension.pid, name: dimension.name, vid: value.vid, value: value.name }
    ])));
    const sku2info = toRecord(skuCore.sku2info);
    const skus = Array.isArray(skuBase.skus) ? skuBase.skus : [];
    const skuDetails = skus.map((sku) => {
      const skuId = compact(sku.skuId || sku.sku_id || sku.id);
      const propPath = compact(sku.propPath || sku.properties || "");
      const info = toRecord(sku2info[skuId]);
      const quantity = Number(info.quantity ?? info.stock ?? info.inventory ?? info.quantityText ?? info.stockText);
      const fallbackQuantity = Number.isFinite(quantity) ? quantity : numberFromStock(info.quantityText || info.stockText || info.title);
      const quantityText = compact(info.quantityText || info.stockText || info.title || info.stockDesc || "");
      const price = textFromPrice(info.price || info.originPrice || info.originalPrice || info.reservePrice || info);
      const promotionPrice = textFromPrice(info.promotionPrice || info.subPrice || info.finalPrice || info.activityPrice);
      return {
        skuId,
        propPath,
        options: propPath.split(";").map((part) => dimensionMap.get(part)).filter(Boolean),
        price,
        priceTitle: compact(toRecord(info.price).title || ""),
        promotionPrice,
        promotionPriceTitle: compact(toRecord(info.promotionPrice).title || ""),
        quantity: Number.isFinite(fallbackQuantity) ? fallbackQuantity : undefined,
        quantityText,
        available: quantityText ? !/无货|缺货|已售罄|暂时售罄|卖光|下架/.test(quantityText) : fallbackQuantity > 0,
        logisticsTime: compact(info.logisticsTime || "")
      };
    }).filter((sku) => sku.skuId.length > 0);
    return { skuDimensions, skuDetails };
  };
  const res = readIceRes();
  const structuredItem = toRecord(toRecord(res).item);
  const structuredSeller = toRecord(toRecord(res).seller);
  const structuredComponents = toRecord(toRecord(res).componentsVO);
  const structuredSku = res ? readStructuredSku(res) : { skuDimensions: [], skuDetails: [] };
  const title = firstText([
    "#SkuPanel_tbpcDetail_ssr2025 [class*=mainTitle]",
    "#right-content-area [class*=mainTitle]",
    "[class*=MainTitle] [class*=mainTitle]"
  ])
    || compact(structuredItem.title)
    || meta('meta[property="og:title"]')
    || meta('meta[name="title"]')
    || firstText(siteType === "tmall" ? [".tb-detail-hd h1"] : [".tb-main-title"])
    || compact(document.querySelector("h1")?.textContent)
    || compact(document.title);
  const metaDescription = meta('meta[name="description"]') || meta('meta[property="og:description"]');
  const subtitle = firstText(siteType === "tmall" ? [".tb-detail-hd p"] : [".tb-subtitle"]);
  const texts = Array.from(document.querySelectorAll("body *"))
    .map((element) => compact(element.textContent))
    .filter((text) => text.length > 1 && text.length <= 240);
  const firstBy = (patterns) => texts.find((text) => patterns.some((pattern) => pattern.test(text))) || "";
  const selectorPriceText = normalizePriceText(textsOf([
    "#SkuPanel_tbpcDetail_ssr2025 [class*=highlightPrice]",
    "#right-content-area [class*=highlightPrice]",
    "#SkuPanel_tbpcDetail_ssr2025 [class*=normalPrice]",
    ".tm-price",
    ".tb-rmb-num"
  ].join(", ")));
  const structuredPriceText = textFromPrice(toRecord(structuredComponents.priceVO));
  const priceText = structuredPriceText || selectorPriceText || normalizePriceText([firstBy([/[¥￥]\s*\d/]), bodyText]);
  const selectorStockText = firstText([
    "#SkuPanel_tbpcDetail_ssr2025 [class*=quantityTip]",
    "#right-content-area [class*=quantityTip]",
    "#J_EmStock",
    "#J_SpanStock"
  ]);
  const stockText = extractStockText(selectorStockText) || extractStockText(bodyText);
  const skuGroups = extractSkuGroups();
  const structuredSkuOptions = unique([
    ...structuredSku.skuDimensions.flatMap((dimension) => dimension.values.map((value) => value.name)),
    ...skuGroups.flatMap((group) => group.values)
  ]);
  const selectorSkuOptions = textsOf(".tb-sku li, .J_TSaleProp li, [data-property] li, [data-value] li");
  const fallbackSkuOptions = unique([
    ...selectorSkuOptions,
    ...texts
      .filter((text) => /(?:颜色分类|套餐类型|型号|规格|版本|功率|电压|电流)/.test(text))
      .flatMap((text) => text.replace(/^.*?颜色分类/, "").split(/[,，]/))
      .map((text) => compact(text).replace(/图文详情.*$/, ""))
      .filter((text) => text.length >= 2 && text.length <= 80)
  ]);
  const skuOptions = (structuredSkuOptions.length > 0 ? structuredSkuOptions : fallbackSkuOptions)
    .slice(0, 30);
  const detailAttributes = {};
  for (const group of skuGroups) {
    detailAttributes[group.label] = group.values.join(",");
  }
  for (const attribute of textsOf(".attributes-list li, #attributes li, .attributes li")) {
    addAttributeLine(detailAttributes, attribute, 40);
  }
  if (subtitle.length > 0) detailAttributes["推荐语"] = subtitle;
  for (const line of rawBodyText.split(/\n+/).map(compact)) {
    addAttributeLine(detailAttributes, line, 40);
  }
  addMatchedAttribute(
    detailAttributes,
    "颜色分类",
    bodyText,
    /颜色分类\s+(.+?)(?:图文详情|数量|立即购买|收藏|合并下单|规则协议|$)/
  );
  addMatchedAttribute(detailAttributes, "发货", bodyText, /(\d+小时内发货|\d+天内发货)/);
  addMatchedAttribute(detailAttributes, "销量", bodyText, /(已售\s*\d+)/);
  addMatchedAttribute(detailAttributes, "运费", bodyText, /(快递[:：]\s*\d+(?:\.\d+)?)/);
  const structuredMainImages = Array.isArray(structuredItem.images)
    ? unique(structuredItem.images.map(normalizeImageUrl))
    : [];
  const mainImages = unique([...structuredMainImages, ...imagesOf([
    "#picGalleryEle img",
    "#mainPicImageEl",
    ".tb-thumb img",
    "#J_UlThumb img",
    "[class*=thumbnailPic]"
  ].join(", "))]).slice(0, 24);
  const descImages = imagesOf([
    "#imageTextInfo-container img",
    "#imageTextInfo-content img",
    ".desc-root img",
    "img[data-name=singleImage]",
    "#description img",
    "#J_DivItemDesc img",
    "[class*=description] img"
  ].join(", ")).slice(0, 40);
  const allImages = unique([...mainImages, ...descImages, ...Array.from(document.images).map(imageFrom)]);
  const images = allImages.slice(0, 60);
  const facts = Object.entries(detailAttributes)
    .map(([key, value]) => ({ key, value: String(value), source: "dom", confidence: "medium" }));
  const delivery = toRecord(structuredComponents.deliveryVO);
  for (const [key, value] of [["发货地", delivery.from], ["发货时效", delivery.deliveryTime], ["运费", delivery.postage]]) {
    if (compact(value).length > 0) facts.push({ key, value: compact(value), source: "structured", confidence: "high" });
  }
  const scriptDataHints = Array.from(document.scripts)
    .map((script) => compact(script.textContent || ""))
    .filter((text) => /apiStack|sku|itemId|price|库存|title|商品|window\.__/.test(text))
    .map((text) => ({
      length: text.length,
      matchedKeys: unique(["apiStack", "sku", "itemId", "price", "库存", "title", "商品", "window.__"]
        .filter((key) => text.includes(key)))
    }))
    .slice(0, 6);

  const snapshot = {
    sourceUrl: location.href,
    capturedAt: new Date().toISOString(),
    siteType,
    itemId,
    title,
    subtitle,
    metaDescription,
    priceText,
    stockText,
    skuOptions,
    seller: {
      sellerId: compact(structuredSeller.sellerId),
      shopId: compact(structuredSeller.shopId),
      shopName: compact(structuredSeller.shopName),
      sellerNick: compact(structuredSeller.sellerNick || structuredSeller.nick),
      sellerType: compact(structuredSeller.sellerType)
    },
    skuDimensions: structuredSku.skuDimensions,
    skuDetails: structuredSku.skuDetails,
    facts,
    detailAttributes,
    mainImages,
    descImages,
    images,
    media: {
      mainImages,
      descImages: descImages.map((url) => ({ url }))
    },
    rawStructuredHints: {
      hasIceContext: Boolean(res),
      spuId: compact(structuredItem.spuId || "")
    },
    visibleText: bodyText.slice(0, 6000),
    scriptDataHints
  };

  if (debug) {
    snapshot.debugSignals = {
      bodyTextLength: rawBodyText.length,
      textNodeCount: texts.length,
      imageNodeCount: document.images.length,
      selectorMatches: [
        sampleSelector("淘宝标题", ".tb-main-title"),
        sampleSelector("天猫标题", ".tb-detail-hd h1"),
        sampleSelector("淘宝副标题", ".tb-subtitle"),
        sampleSelector("天猫副标题", ".tb-detail-hd p"),
        sampleSelector("新版标题", "#SkuPanel_tbpcDetail_ssr2025 [class*=mainTitle], #right-content-area [class*=mainTitle]"),
        sampleSelector("新版价格", "#SkuPanel_tbpcDetail_ssr2025 [class*=highlightPrice], #right-content-area [class*=highlightPrice]"),
        sampleSelector("新版库存", "#SkuPanel_tbpcDetail_ssr2025 [class*=quantityTip], #right-content-area [class*=quantityTip]"),
        sampleSelector("新版 SKU", "#skuOptionsArea [class*=valueItemText]"),
        sampleSelector("淘宝价格", ".tb-rmb-num"),
        sampleSelector("天猫价格", ".tm-price"),
        sampleSelector("淘宝库存", "#J_SpanStock"),
        sampleSelector("天猫库存", "#J_EmStock"),
        sampleSelector("属性列表", ".attributes-list li, #attributes li, .attributes li"),
        sampleSelector("SKU", ".tb-sku li, .J_TSaleProp li, [data-property] li, [data-value] li"),
        sampleSelector("主图", "#picGalleryEle img, #mainPicImageEl, .tb-thumb img, #J_UlThumb img, [class*=thumbnailPic]"),
        sampleSelector("详情图", "#imageTextInfo-container img, #imageTextInfo-content img, .desc-root img, img[data-name=singleImage], #description img, #J_DivItemDesc img, [class*=description] img")
      ]
    };
  }

  return snapshot;
}
