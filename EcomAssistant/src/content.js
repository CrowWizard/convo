(function () {
  const ROOT_ID = "our-page-analyzer-root";
  const PANEL_ID = "our-page-analyzer-panel";
  const SNAPSHOT_SCHEMA_VERSION = "ecom-product-snapshot/v1";
  const COLLECTOR_VERSION = "0.1.0";
  let pageContextData;
  let pendingSnapshot;

  function requestPageContextData(timeout = 1500) {
    const requestId = crypto.randomUUID();

    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        window.removeEventListener("message", handleMessage);
        resolve(pageContextData);
      }, timeout);

      function handleMessage(event) {
        if (event.source !== window || event.data?.type !== "OUR_PAGE_ANALYZER_CONTEXT" || event.data.requestId !== requestId) return;
        clearTimeout(timer);
        window.removeEventListener("message", handleMessage);
        pageContextData = event.data.data;
        resolve(pageContextData);
      }

      window.addEventListener("message", handleMessage);
      window.postMessage({ type: "OUR_PAGE_ANALYZER_GET_CONTEXT", requestId }, "*");
    });
  }

  function detectPlatform(url) {
    const host = url.hostname.toLowerCase();

    if (host.endsWith("1688.com")) return "1688";
    if (host.endsWith("alibaba.com")) return "icbu";
    if (host.endsWith("taobao.com")) return "taobao";
    if (host.endsWith("tmall.com")) return "tmall";

    return "unknown";
  }

  function detectPageType(url) {
    const href = url.href.toLowerCase();
    const hasJsonLd = Boolean(document.querySelector("script[type='application/ld+json']"));
    const hasProductUrl = /item|offer|product|goods|detail/.test(href);
    const hasProductDom = Boolean(document.querySelector("h1, [class*='price'], [data-pl*='price']"));

    if (hasJsonLd || hasProductUrl || hasProductDom) return "product_detail";
    if (/search|wholesale|list/.test(href)) return "search";

    return "unknown";
  }

  function isSupportedProductDetailPage(url = new URL(location.href)) {
    const platform = detectPlatform(url);
    const href = url.href;

    if (platform === "1688") return /\/offer\/\d+\.html(?:[?#]|$)/i.test(href);
    if (platform === "icbu") return /\/product-detail\/(?:[^/?#]*_)?\d+(?:\.html)?(?:[?#]|$)/i.test(href);
    if (platform === "taobao" || platform === "tmall") {
      return /(?:\/item\.htm|\/item\/\d+\.html)(?:[?#]|$)/i.test(url.pathname + url.search)
        && /^\d+$/.test(url.searchParams.get("id") || extractProductId(platform, url) || "");
    }

    return false;
  }

  function text(selector, root) {
    const element = (root || document).querySelector(selector);
    return element && element.textContent ? element.textContent.trim() || undefined : undefined;
  }

  function cleanText(value) {
    return value ? String(value).replace(/\s+/g, " ").trim() || undefined : undefined;
  }

  function attr(selector, name, root) {
    const element = (root || document).querySelector(selector);
    const value = element ? element.getAttribute(name) : undefined;
    return value ? value.trim() : undefined;
  }

  function absoluteUrl(value) {
    if (!value) return undefined;
    try {
      return new URL(value, location.href).href;
    } catch (_error) {
      return undefined;
    }
  }

  function uniqByUrl(items) {
    const seen = new Set();
    const result = [];

    for (const item of items) {
      if (!item.url || seen.has(item.url)) continue;
      seen.add(item.url);
      result.push(item);
    }

    return result;
  }

  function parseJsonLd() {
    const result = [];

    for (const script of document.querySelectorAll("script[type='application/ld+json']")) {
      try {
        const parsed = JSON.parse(script.textContent || "");
        if (Array.isArray(parsed)) result.push(...parsed);
        else result.push(parsed);
      } catch (_error) {
        // Third-party pages often contain broken JSON-LD. It is safe to skip.
      }
    }

    return result;
  }

  function parseScriptJsonObjects() {
    const result = [];
    const scriptTexts = Array.from(document.scripts)
      .map((script) => script.textContent || "")
      .filter((content) => /sku|Sku|SKU|saleProp|offer|price|spec/i.test(content));

    function pushJson(value) {
      if (value && typeof value === "object") result.push(value);
    }

    for (const content of scriptTexts) {
      const directJson = content.trim();
      if (directJson.startsWith("{") && directJson.endsWith("}")) {
        try {
          pushJson(JSON.parse(directJson));
        } catch (_error) {
          // Continue with assignment extraction.
        }
      }

      const assignmentMatches = content.matchAll(/(?:window\.)?[_$a-zA-Z][\w$]*(?:\.[_$a-zA-Z][\w$]*)?\s*=\s*(\{[\s\S]{80,}?\});?/g);
      for (const match of assignmentMatches) {
        try {
          pushJson(JSON.parse(match[1]));
        } catch (_error) {
          // Many sites embed JavaScript objects, not strict JSON.
        }
      }

      const jsonLikeMatches = content.matchAll(/<script[^>]*type=["']application\/json["'][^>]*>([\s\S]*?)<\/script>/gi);
      for (const match of jsonLikeMatches) {
        try {
          pushJson(JSON.parse(match[1]));
        } catch (_error) {
          // Ignore invalid embedded JSON.
        }
      }
    }

    return result;
  }

  function walkObjects(root, visit, maxNodes = 4000) {
    const stack = [root];
    const seen = new Set();
    let count = 0;

    while (stack.length && count < maxNodes) {
      const current = stack.pop();
      if (!current || typeof current !== "object" || seen.has(current)) continue;

      seen.add(current);
      count += 1;
      visit(current);

      if (Array.isArray(current)) {
        for (const item of current) stack.push(item);
      } else {
        for (const value of Object.values(current)) stack.push(value);
      }
    }
  }

  function findProductSchema() {
    const candidates = parseJsonLd().flatMap((item) => {
      if (item && Array.isArray(item["@graph"])) return item["@graph"];
      return [item];
    });

    return candidates.find((item) => {
      const type = item && item["@type"];
      return type === "Product" || (Array.isArray(type) && type.includes("Product"));
    });
  }

  function scoreTitleCandidate(value) {
    const title = cleanText(value);
    if (!title) return -100;

    let score = Math.min(title.length, 120);

    if (/公司|有限公司|店铺|旗舰店|供应商|生产厂家/.test(title)) score -= 80;
    if (/价格|批发|现货|供应|厂家|跨境|专供|定制|新款|热卖/.test(title)) score += 20;
    if (/[\u4e00-\u9fa5]{4,}/.test(title)) score += 10;
    if (title.length < 6) score -= 40;

    return score;
  }

  function extractTitle(productSchema) {
    const candidates = [
      productSchema?.name,
      attr("meta[property='og:title']", "content"),
      attr("meta[name='title']", "content"),
      attr("meta[name='keywords']", "content"),
      text("[class*='product-title']"),
      text("[class*='offer-title']"),
      text("[class*='item-title']"),
      text("[class*='title-text']"),
      text("h1"),
      document.title
    ]
      .map(cleanText)
      .filter(Boolean)
      .map((title) => title.replace(/[-_].*1688.*$/i, "").replace(/[-_].*Alibaba.*$/i, "").trim());

    return candidates.sort((left, right) => scoreTitleCandidate(right) - scoreTitleCandidate(left))[0];
  }

  function collectImages(selectors) {
    const images = [];

    for (const selector of selectors) {
      for (const element of document.querySelectorAll(selector)) {
        const url = absoluteUrl(element.currentSrc || element.src || element.dataset.src || element.dataset.original);
        if (!url) continue;
        images.push({
          url,
          type: "image",
          role: "main",
          width: element.naturalWidth || undefined,
          height: element.naturalHeight || undefined,
          alt: element.alt || undefined
        });
      }
    }

    return uniqByUrl(images).slice(0, 30);
  }

  function collectVideos() {
    const videos = [];

    for (const element of document.querySelectorAll("video, source[type*='video']")) {
      const url = absoluteUrl(element.currentSrc || element.src);
      if (url) videos.push({ url, type: "video", role: "unknown" });
    }

    return uniqByUrl(videos).slice(0, 10);
  }

  function extractPrice(productSchema) {
    const offers = Array.isArray(productSchema?.offers) ? productSchema.offers[0] : productSchema?.offers;
    const schemaPrice = offers?.price || offers?.lowPrice || offers?.highPrice;
    const textPrice = text("[class*='price'], [data-pl*='price'], [class*='Price']");
    const parsed = Number(String(schemaPrice || "").replace(/[^0-9.]/g, ""));

    return {
      min: Number.isFinite(parsed) && parsed > 0 ? parsed : undefined,
      text: textPrice || (schemaPrice ? String(schemaPrice) : undefined)
    };
  }

  function get1688ContextData() {
    return pageContextData || undefined;
  }

  function get1688Fields(key) {
    return get1688ContextData()?.[key] || undefined;
  }

  function extract1688Price() {
    const mainPrice = get1688Fields("mainPrice");
    const tradeWithoutPromotion = mainPrice?.finalPriceModel?.tradeWithoutPromotion;
    const priceModel = mainPrice?.priceModel;
    const min = Number(tradeWithoutPromotion?.offerMinPrice || priceModel?.currentPrices?.[0]?.price);
    const max = Number(tradeWithoutPromotion?.offerMaxPrice || priceModel?.currentPrices?.at?.(-1)?.price);

    return {
      min: Number.isFinite(min) && min > 0 ? min : undefined,
      max: Number.isFinite(max) && max > 0 && max !== min ? max : undefined,
      text: tradeWithoutPromotion?.offerPriceDisplay || priceModel?.currentPrices?.map((item) => item.price).join("-") || undefined
    };
  }

  function get1688SkuImageMap() {
    const skuModel = get1688Fields("rootDataJson")?.skuModel;
    const imageMap = new Map();

    for (const prop of skuModel?.skuProps || []) {
      for (const value of prop.value || prop.values || []) {
        const name = cleanText(value.name || value.value || value.text);
        const image = absoluteUrl(value.imageUrl || value.image || value.imgUrl || value.picUrl);
        if (name && image) imageMap.set(name, image);
      }
    }

    return imageMap;
  }

  function extractProductId(platform, url) {
    const href = url.href;

    if (platform === "aliexpress") {
      return url.pathname.match(/item\/(\d+)\.html/i)?.[1] || url.searchParams.get("productId") || undefined;
    }

      if (platform === "1688") {
        return href.match(/offer\/(\d+)\.html/i)?.[1] || undefined;
      }

      if (platform === "icbu") {
        return href.match(/product-detail\/[^/?#]*_(\d+)\.html/i)?.[1] || href.match(/product-detail\/(\d+)/i)?.[1] || undefined;
      }

      if (platform === "taobao" || platform === "tmall") {
        return url.searchParams.get("id") || href.match(/[?&]id=(\d+)/i)?.[1] || href.match(/item\/(\d+)\.html/i)?.[1] || undefined;
    }

    if (platform === "temu") {
      return url.searchParams.get("goods_id") || url.searchParams.get("product_id") || href.match(/goods_id=(\d+)/i)?.[1] || undefined;
    }

    return undefined;
  }

  function extractAttributes() {
    const attributes = [];

    function addAttribute(name, value) {
      const cleanName = cleanText(name)?.replace(/[:：]$/, "");
      const cleanValue = cleanText(value);

      if (!cleanName || !cleanValue) return;
      if (cleanName.length > 40 || cleanValue.length > 240) return;
      if (attributes.some((item) => item.name === cleanName && item.value === cleanValue)) return;

      attributes.push({ name: cleanName, value: cleanValue });
    }

    for (const row of document.querySelectorAll("table tr")) {
      const cells = Array.from(row.querySelectorAll("th,td"));
      if (cells.length >= 2) addAttribute(cells[0].textContent, cells.slice(1).map((cell) => cell.textContent).join(" "));
      if (attributes.length >= 40) return attributes;
    }

    for (const list of document.querySelectorAll("dl")) {
      const terms = Array.from(list.querySelectorAll("dt"));
      const descriptions = Array.from(list.querySelectorAll("dd"));
      terms.forEach((term, index) => addAttribute(term.textContent, descriptions[index]?.textContent));
      if (attributes.length >= 40) return attributes;
    }

    const rows = document.querySelectorAll("[class*='attribute'] li, [class*='property'] li, [class*='spec'] li, [class*='param'] li, [class*='props'] li");

    for (const row of rows) {
      const pairNodes = Array.from(row.querySelectorAll("span, div, label, b"))
        .map((node) => cleanText(node.textContent))
        .filter(Boolean);
      if (pairNodes.length >= 2) addAttribute(pairNodes[0], pairNodes.slice(1).join(" "));

      const value = cleanText(row.textContent) || "";
      const parts = value.split(/[:：]/);
      if (parts.length >= 2 && parts[0].length <= 40 && parts[1].length <= 200) {
        addAttribute(parts[0], parts.slice(1).join(":"));
      }
      if (attributes.length >= 40) break;
    }

    return attributes;
  }

  function extractSkuGroups() {
    const groups = [];
    const seenGroups = new Set();

    function normalizeValue(item) {
      if (typeof item === "string" || typeof item === "number") return { name: String(item) };
      if (!item || typeof item !== "object") return undefined;

      const name = cleanText(
        item.name ||
        item.value ||
        item.valueName ||
        item.propValue ||
        item.propertyValueName ||
        item.specValue ||
        item.text ||
        item.title
      );
      const image = absoluteUrl(
        item.image ||
        item.imageUrl ||
        item.img ||
        item.imgUrl ||
        item.picUrl ||
        item.skuImageUrl
      );

      if (!name && !image) return undefined;

      return {
        id: item.id || item.valueId || item.vid || item.propertyValueId || item.specValueId || undefined,
        name: name || "unknown",
        image
      };
    }

    function addGroup(name, values, id) {
      const cleanName = cleanText(name) || "规格";
      const normalizedValues = (Array.isArray(values) ? values : [])
        .map(normalizeValue)
        .filter(Boolean)
        .filter((value, index, array) => array.findIndex((item) => item.name === value.name && item.image === value.image) === index);

      if (normalizedValues.length === 0) return;

      const key = `${cleanName}:${normalizedValues.map((item) => item.name).join("|")}`;
      if (seenGroups.has(key)) return;

      seenGroups.add(key);
      groups.push({ id: id || undefined, name: cleanName, values: normalizedValues.slice(0, 80) });
    }

    for (const root of [...parseJsonLd(), ...parseScriptJsonObjects()]) {
      walkObjects(root, (node) => {
        const possibleGroupName = node.name || node.propName || node.propertyName || node.specName || node.title;
        const possibleValues = node.values || node.valueList || node.propValues || node.propertyValues || node.specValues || node.children;
        if (Array.isArray(possibleValues)) addGroup(possibleGroupName, possibleValues);

        const skuProps = node.skuProps || node.skuPropList || node.skuPropertyList || node.saleProp || node.saleProps || node.salePropList;
        if (Array.isArray(skuProps)) {
          for (const prop of skuProps) {
            addGroup(
              prop.name || prop.propName || prop.propertyName || prop.specName,
              prop.values || prop.valueList || prop.propValues || prop.propertyValues || prop.children,
              prop.id || prop.pid || prop.propId || prop.propertyId || prop.specId
            );
          }
        }
      });
    }

    const groupNodes = document.querySelectorAll("[class*='sku'], [class*='Sku'], [class*='variation'], [class*='Variation']");

    for (const groupNode of groupNodes) {
      const values = [];
      for (const valueNode of groupNode.querySelectorAll("button, span, img, li")) {
        const name = (valueNode.getAttribute("title") || valueNode.getAttribute("alt") || valueNode.textContent || "").trim();
        const image = absoluteUrl(valueNode.getAttribute("src") || valueNode.querySelector("img")?.getAttribute("src"));
        if (name || image) values.push({ name: name || "unknown", image });
        if (values.length >= 30) break;
      }
      if (values.length > 1) addGroup(cleanText(groupNode.getAttribute("aria-label")) || "规格", values);
      if (groups.length >= 5) break;
    }

    return groups;
  }

  function extract1688SkuGroups() {
    const tradeWithoutPromotion = get1688Fields("mainPrice")?.finalPriceModel?.tradeWithoutPromotion;
    const skuMapOriginal = tradeWithoutPromotion?.skuMapOriginal;
    const packageInfo = get1688Fields("productPackInfo")?.pieceWeightScale;
    const columnList = packageInfo?.columnList || [];
    const firstSkuColumn = columnList.find((column) => /^sku\d+$/i.test(column.name)) || columnList[0];
    const values = [];
    const seen = new Set();
    const skuImageMap = get1688SkuImageMap();

    function addValue(id, name) {
      const cleanName = cleanText(name);
      if (!cleanName || seen.has(cleanName)) return;
      seen.add(cleanName);
      values.push({ id: id ? String(id) : undefined, name: cleanName, image: skuImageMap.get(cleanName) });
    }

    if (Array.isArray(skuMapOriginal)) {
      for (const sku of skuMapOriginal) addValue(sku.skuId, sku.specAttrs);
    }

    if (Array.isArray(packageInfo?.pieceWeightScaleInfo)) {
      for (const item of packageInfo.pieceWeightScaleInfo) addValue(item.skuId, item[firstSkuColumn?.name || "sku1"]);
    }

    return values.length ? [{ name: firstSkuColumn?.label || "颜色分类", values }] : [];
  }

  function extractSkuItems() {
    const items = [];
    const seen = new Set();

    function addSkuItem(item) {
      if (!item || typeof item !== "object") return;

      const id = item.id || item.skuId || item.skuID || item.specId || item.offerSkuId || item.sku_id;
      const priceText = item.price || item.priceText || item.discountPrice || item.salePrice || item.priceCent;
      const stock = item.stock || item.stockNum || item.inventory || item.canBookCount || item.quantity;
      const image = absoluteUrl(item.image || item.imageUrl || item.img || item.picUrl || item.skuImageUrl);
      const selectedValues = {};

      for (const [key, value] of Object.entries(item)) {
        if (/prop|spec|value|name/i.test(key) && typeof value === "string" && value.length <= 80) selectedValues[key] = value;
      }

      const hasUsefulData = id || priceText || stock || image || Object.keys(selectedValues).length > 0;
      if (!hasUsefulData) return;

      const dedupeKey = `${id || ""}:${JSON.stringify(selectedValues)}:${priceText || ""}:${stock || ""}`;
      if (seen.has(dedupeKey)) return;
      seen.add(dedupeKey);

      items.push({
        id: id ? String(id) : undefined,
        selectedValues,
        price: priceText ? { text: String(priceText) } : undefined,
        stock: Number.isFinite(Number(stock)) ? Number(stock) : undefined,
        image
      });
    }

    for (const root of [...parseJsonLd(), ...parseScriptJsonObjects()]) {
      walkObjects(root, (node) => {
        const skuArrays = [
          node.skus,
          node.skuList,
          node.skuItems,
          node.skuPriceList,
          node.skuPriceStore,
          node.offerSkuList,
          node.inventoryList
        ].filter(Array.isArray);

        for (const skuArray of skuArrays) {
          for (const item of skuArray) addSkuItem(item);
        }

        if (node.skuMap && typeof node.skuMap === "object") {
          for (const [key, value] of Object.entries(node.skuMap)) {
            addSkuItem({ ...(typeof value === "object" && value ? value : {}), specKey: key });
          }
        }
      });
    }

    return items.slice(0, 200);
  }

  function extract1688SkuItems() {
    const tradeWithoutPromotion = get1688Fields("mainPrice")?.finalPriceModel?.tradeWithoutPromotion;
    const skuMapOriginal = Array.isArray(tradeWithoutPromotion?.skuMapOriginal) ? tradeWithoutPromotion.skuMapOriginal : [];
    const packageInfo = get1688Fields("productPackInfo")?.pieceWeightScale;
    const packageRows = Array.isArray(packageInfo?.pieceWeightScaleInfo) ? packageInfo.pieceWeightScaleInfo : [];
    const packageBySkuId = new Map(packageRows.map((row) => [String(row.skuId), row]));
    const skuImageMap = get1688SkuImageMap();

    return skuMapOriginal.map((sku) => {
      const packageRow = packageBySkuId.get(String(sku.skuId)) || {};
      const skuName = cleanText(sku.specAttrs || packageRow.sku1);
      const selectedValues = { specAttrs: sku.specAttrs };

      for (const [key, value] of Object.entries(packageRow)) {
        if (/^sku\d+$/i.test(key) && value) selectedValues[key] = String(value);
      }

      return {
        id: sku.skuId ? String(sku.skuId) : undefined,
        selectedValues,
        price: {
          text: sku.discountPrice || sku.price,
          min: Number.isFinite(Number(sku.discountPrice || sku.price)) ? Number(sku.discountPrice || sku.price) : undefined
        },
        stock: Number.isFinite(Number(sku.canBookCount)) ? Number(sku.canBookCount) : undefined,
        saleCount: Number.isFinite(Number(sku.saleCount)) ? Number(sku.saleCount) : undefined,
        image: skuImageMap.get(skuName),
        package: {
          weight: packageRow.weight,
          length: packageRow.length,
          width: packageRow.width,
          height: packageRow.height,
          volume: packageRow.volume
        }
      };
    });
  }

  function mergeByIdOrName(primary, fallback) {
    const result = [...primary];
    const seen = new Set(primary.map((item) => item.id || item.name || JSON.stringify(item.selectedValues || item)));

    for (const item of fallback) {
      const key = item.id || item.name || JSON.stringify(item.selectedValues || item);
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(item);
    }

    return result;
  }

  function preferPrimaryWhenAvailable(primary, fallback) {
    return primary.length > 0 ? primary : fallback;
  }

  function deepGetByKey(root, key, maxNodes = 5000) {
    let found;

    walkObjects(root, (node) => {
      if (found !== undefined || !node || typeof node !== "object") return;
      if (Object.prototype.hasOwnProperty.call(node, key)) found = node[key];
    }, maxNodes);

    return found;
  }

  function normalizeImageUrl(value) {
    const url = absoluteUrl(value);
    if (!url) return undefined;
    return url.replace(/_(?:sum|\d+x\d+q\d+|\d+x\d+)\.jpg$/i, ".jpg");
  }

  function extract1688MediaImagesReplica() {
    const images = [];
    const roots = [get1688Fields("gallery"), get1688Fields("rootDataJson")].filter(Boolean);

    function addImage(value) {
      const imageUrl = normalizeImageUrl(value);
      if (imageUrl && /alicdn|cbu01|alicdn\.com/.test(imageUrl)) images.push({ type: "image", imageUrl });
    }

    for (const root of roots) {
      walkObjects(root, (node) => {
        if (!node || typeof node !== "object") return;
        for (const key of ["imageUrl", "imgUrl", "picUrl", "url", "src", "originalUrl", "summImageUrl"]) {
          if (typeof node[key] === "string") addImage(node[key]);
        }
      });
    }

    for (const item of collectImages(["img[src*='cbu01']", "img[src*='alicdn']", "[class*='gallery'] img", "[class*='image'] img"])) {
      addImage(item.url);
    }

    return uniqByUrl(images.map((item) => ({ url: item.imageUrl, ...item }))).map(({ url: _url, ...item }) => item).slice(0, 80);
  }

  function extract1688AttrsReplica() {
    const attrs = [];

    function addAttr(name, value) {
      const attrName = cleanText(name)?.replace(/[:：]$/, "");
      const attrValue = cleanText(Array.isArray(value) ? value.join("、") : value);
      if (!attrName || !attrValue) return;
      if (attrName.length > 60 || attrValue.length > 300) return;
      if (attrs.some((item) => item.attrName === attrName && item.attrValue === attrValue)) return;
      attrs.push({ attrName, attrValue });
    }

    for (const root of [get1688Fields("productAttributes"), get1688Fields("rootDataJson")].filter(Boolean)) {
      walkObjects(root, (node) => {
        if (!node || typeof node !== "object") return;
        addAttr(node.attrName || node.attributeName || node.name || node.label || node.title, node.attrValue || node.attributeValue || node.value || node.text);
      });
    }

    for (const item of extractAttributes()) addAttr(item.name, item.value);

    return attrs.slice(0, 80);
  }

  function extract1688SkusReplica() {
    return extract1688SkuGroups().map((group) => ({
      skuName: group.name,
      skuValues: group.values.map((value) => ({
        name: value.name,
        imageUrl: value.image || ""
      }))
    }));
  }

  function extract1688SkuPriceStoreReplica() {
    const items = extract1688SkuItems();
    const store = {};

    items.forEach((item, index) => {
      const groupValues = Object.values(item.selectedValues || {})
        .map(cleanText)
        .filter(Boolean)
        .filter((value, valueIndex, array) => array.indexOf(value) === valueIndex);

      store[index] = {
        skuGroup: groupValues.join(","),
        price: item.price?.text ? String(item.price.text) : "",
        oldPrice: "",
        storeNumber: Number.isFinite(item.stock) ? item.stock : ""
      };
    });

    return store;
  }

  function extract1688StairPriceReplica() {
    const mainPrice = get1688Fields("mainPrice");
    const candidates = [];

    walkObjects(mainPrice, (node) => {
      if (!node || typeof node !== "object") return;
      const quantity = node.beginAmount || node.startQuantity || node.quantity || node.minQuantity || node.amount;
      const price = node.price || node.currentPrice || node.discountPrice || node.value;
      if (quantity !== undefined && price !== undefined) candidates.push({ quantity: Number(quantity), price: String(price), oldPrice: String(price) });
    });

    return candidates
      .filter((item) => Number.isFinite(item.quantity) && item.price && /^\d+(?:\.\d+)?$/.test(item.price))
      .filter((item, index, array) => array.findIndex((other) => other.quantity === item.quantity && other.price === item.price) === index)
      .sort((left, right) => left.quantity - right.quantity)
      .slice(0, 20);
  }

  function extract1688SellerReplica() {
    const rootData = get1688Fields("rootDataJson") || {};
    const productTitle = get1688Fields("productTitle") || {};
    const shopInfo = productTitle.shopInfo || deepGetByKey(rootData, "shopInfo") || {};
    const sellerMemberId = shopInfo.memberId || shopInfo.sellerMemberId || deepGetByKey(rootData, "sellerMemberId") || deepGetByKey(rootData, "memberId") || "";
    const sellerId = shopInfo.userId || shopInfo.sellerId || deepGetByKey(rootData, "sellerId") || deepGetByKey(rootData, "userId") || "";

    return {
      sellerLoginId: shopInfo.loginId || shopInfo.sellerLoginId || deepGetByKey(rootData, "sellerLoginId") || "",
      sellerMemberId: sellerMemberId ? String(sellerMemberId) : "",
      sellerId: sellerId ? String(sellerId) : "",
      storeURL: absoluteUrl(shopInfo.shopUrl || shopInfo.shopURL || shopInfo.url || attr("a[href*='1688.com']", "href")) || "",
      storeName: shopInfo.companyName || shopInfo.authCompanyName || shopInfo.name || text("[class*='shop'], [class*='store'], [class*='company']") || "",
      companyId: sellerId || null,
      isSlsj: false,
      isTp: Boolean(shopInfo.tpYear || shopInfo.isTp)
    };
  }

  function extract1688DetailUrlReplica() {
    const rootData = get1688Fields("rootDataJson") || {};
    const fromRoot = deepGetByKey(rootData, "detailUrl") || deepGetByKey(rootData, "detailURL") || deepGetByKey(rootData, "descUrl");
    if (fromRoot) return absoluteUrl(fromRoot);

    const scripts = Array.from(document.scripts).map((script) => script.textContent || "").join("\n");
    return absoluteUrl(scripts.match(/https?:\\?\/\\?\/itemcdn\.tmall\.com\/1688offer\/[^"'\\]+/)?.[0]?.replace(/\\\//g, "/"));
  }

  async function fetchDetailContentIfNeeded(detailInfo) {
    if (detailInfo.type !== "URL" || !detailInfo.content) return detailInfo;

    try {
      const response = await chrome.runtime.sendMessage({ type: "FETCH_TEXT", url: detailInfo.content });
      if (response?.ok && response.text) return { type: "HTML", content: response.text };
    } catch (_error) {
      // Keep URL detail when cross-origin detail fetch fails.
    }

    return detailInfo;
  }

  async function build1688ReplicaCollect() {
    await requestPageContextData(2500);

    const url = new URL(location.href);
    const productId = extractProductId("1688", url) || "";
    const productTitle = get1688Fields("productTitle") || {};
    const price = extract1688Price();
    const detailUrl = extract1688DetailUrlReplica();
    const detailInfo = await fetchDetailContentIfNeeded(detailUrl ? { type: "URL", content: detailUrl } : { type: "HTML", content: document.querySelector("#description, [class*='detail']")?.innerHTML || "" });
    const mediaImages = extract1688MediaImagesReplica();
    const mediaVideos = collectVideos().map((item) => ({ type: "video", videoUrl: item.url }));
    const sellerInfo = extract1688SellerReplica();
    const stairPrice = extract1688StairPriceReplica();
    const skuPriceStore = extract1688SkuPriceStoreReplica();

    const fmtData = {
      goodsId: productId,
      goodsURL: location.href,
      companyId: sellerInfo.companyId,
      categoryId: deepGetByKey(get1688Fields("rootDataJson"), "categoryId") || deepGetByKey(get1688Fields("rootDataJson"), "catId") || "",
      saleInfo: {
        orderNum: Number(productTitle.saleNum) || ""
      },
      sellerInfo,
      productInfo: {
        title: productTitle.title || extractTitle(findProductSchema()) || document.title,
        mediaImages,
        mediaVideos,
        mediaItems: [...mediaImages, ...mediaVideos],
        skus: extract1688SkusReplica(),
        attrs: extract1688AttrsReplica(),
        skuPriceStore,
        stairPrice,
        priceInfo: {
          price: price.min ? String(price.min.toFixed ? price.min.toFixed(2) : price.min) : "",
          oldPrice: stairPrice[0]?.oldPrice || "",
          activePrice: price.min ? String(price.min.toFixed ? price.min.toFixed(2) : price.min) : "",
          unit: "RMB"
        },
        detailInfo,
        priceType: stairPrice.length ? "stair" : Object.keys(skuPriceStore).length ? "sku" : "normal"
      }
    };

    const result = buildDxbResultFromFmtData(fmtData);

    return {
      request: {
        ptName: "ali1688",
        funName: "goodsBaseHandle",
        params: { goodsUrl: location.href }
      },
      fmtData,
      saveRecordDetail: {
        type: "collect",
        source: "1688",
        sourceUrl: location.href,
        productName: result.title,
        imageUrl: result.images[0] || "",
        imageUrls: buildImageGroups(result),
        videoUrl: result.videoUrl || "",
        originVideoUrl: result.originVideoUrl || "",
        result
      }
    };
  }

  function buildDxbResultFromFmtData(fmtData) {
    const productInfo = fmtData.productInfo || {};
    const sellerInfo = fmtData.sellerInfo || {};
    const detailIsUrl = productInfo.detailInfo?.type === "URL";

    return {
      productId: fmtData.goodsId,
      title: productInfo.title,
      brandId: "",
      brandName: "",
      categoryId: fmtData.categoryId || "",
      categoryName: "",
      images: (productInfo.mediaImages || []).map((item) => item.imageUrl).filter(Boolean),
      attr: productInfo.attrs || [],
      skus: productInfo.skus || [],
      price: productInfo.priceInfo?.price || "",
      oldPrice: productInfo.priceInfo?.oldPrice || "",
      activePrice: productInfo.priceInfo?.activePrice || "",
      priceUnit: productInfo.priceInfo?.unit || "RMB",
      detail: productInfo.detailInfo?.content || "",
      detailIsUrl,
      skuPriceStore: productInfo.skuPriceStore || {},
      stairPrice: productInfo.stairPrice || [],
      minOrderQuantity: productInfo.stairPrice?.[0]?.quantity || "",
      priceType: productInfo.priceType || "normal",
      videoUrl: productInfo.mediaVideos?.[0]?.videoUrl || "",
      orderNum: fmtData.saleInfo?.orderNum || "",
      sellerLoginId: sellerInfo.sellerLoginId || "",
      sellerMemberId: sellerInfo.sellerMemberId || "",
      sellerId: sellerInfo.sellerId || "",
      storeURL: sellerInfo.storeURL || "",
      storeName: sellerInfo.storeName || "",
      companyId: sellerInfo.companyId || "",
      isSlsj: Boolean(sellerInfo.isSlsj),
      isTp: Boolean(sellerInfo.isTp),
      tpYear: "",
      goodImages: (productInfo.mediaImages || []).map((item) => item.imageUrl).filter(Boolean),
      originVideoUrl: productInfo.mediaVideos?.[0]?.videoUrl || ""
    };
  }

  function buildImageGroups(result) {
    const main = result.images || [];
    const skuImages = [];
    for (const sku of result.skus || []) {
      for (const value of sku.skuValues || []) {
        if (value.imageUrl) skuImages.push(value.imageUrl);
      }
    }
    const detailImages = Array.from(String(result.detail || "").matchAll(/https?:\/\/[^"'<>\s]+\.(?:jpg|jpeg|png|webp|gif)/gi)).map((match) => match[0]);
    const allImages = Array.from(new Set([...main, ...skuImages, ...detailImages]));

    return {
      allImages,
      groupImages: [
        { name: "主图", images: main },
        { name: "SKU图片", images: Array.from(new Set(skuImages)) },
        { name: "详情图片", images: Array.from(new Set(detailImages)) }
      ]
    };
  }

  function getAttrValue(attrList, names) {
    const normalizedNames = names.map((name) => String(name).toLowerCase());
    const found = attrList.find((item) => {
      const attrName = String(item.attrName || "").toLowerCase();
      return normalizedNames.some((name) => attrName === name || attrName.includes(name));
    });

    return found?.attrValue || "";
  }

  function parsePackageDimensions(value) {
    const parts = String(value || "").match(/\d+(?:\.\d+)?/g)?.map(Number).filter(Number.isFinite) || [];
    return {
      packageLength: parts[0] ? String(parts[0]) : "",
      packageWidth: parts[1] ? String(parts[1]) : "",
      packageHeight: parts[2] ? String(parts[2]) : ""
    };
  }

  function extractAlibabaCategoryReplica(productSchema) {
    const rootCandidates = [...parseJsonLd(), ...parseScriptJsonObjects()];
    let categoryId = "";
    let categoryName = cleanText(productSchema?.category?.name || productSchema?.category);

    for (const root of rootCandidates) {
      if (!categoryId) categoryId = String(deepGetByKey(root, "categoryId") || deepGetByKey(root, "catId") || "");
      if (!categoryName) {
        const foundName = deepGetByKey(root, "categoryName") || deepGetByKey(root, "categoryPath") || deepGetByKey(root, "cateName");
        categoryName = cleanText(Array.isArray(foundName) ? foundName.join(">") : foundName);
      }
      if (categoryId && categoryName) break;
    }

    if (!categoryName) {
      const breadcrumbSelectors = [
        "nav a",
        "[class*='breadcrumb'] a",
        "[class*='Breadcrumb'] a",
        "[data-testid*='breadcrumb'] a"
      ];
      const crumbs = breadcrumbSelectors.flatMap((selector) => Array.from(document.querySelectorAll(selector)).map((item) => cleanText(item.textContent)).filter(Boolean));
      categoryName = Array.from(new Set(crumbs)).filter((item) => !/^home$/i.test(item)).join(">");
    }

    return { categoryId, categoryName: categoryName || "" };
  }

  function extractAlibabaAttrListFromScripts() {
    const attrs = [];

    function addAttr(name, value) {
      const attrName = cleanText(name)?.replace(/[:：]$/, "");
      const attrValue = cleanText(Array.isArray(value) ? value.join("、") : value);
      if (!attrName || !attrValue) return;
      if (attrName.length > 80 || attrValue.length > 400) return;
      if (attrs.some((item) => item.attrName === attrName && item.attrValue === attrValue)) return;
      attrs.push({ attrName, attrValue });
    }

    for (const root of [...parseJsonLd(), ...parseScriptJsonObjects()]) {
      walkObjects(root, (node) => {
        if (!node || typeof node !== "object") return;
        addAttr(node.attrName || node.attributeName || node.propertyName || node.name || node.label || node.title, node.attrValue || node.attributeValue || node.propertyValue || node.value || node.text);
      });
    }

    return attrs;
  }

  function extractAlibabaMediaImagesReplica(productSchema) {
    const schemaImages = Array.isArray(productSchema?.image)
      ? productSchema.image
      : productSchema?.image
        ? [productSchema.image]
        : [];
    const images = [
      ...schemaImages.map(normalizeImageUrl).filter(Boolean),
      ...collectImages(["img[src*='alicdn.com/kf']", "img[src*='alicdn.com']", "main img", "[class*='gallery'] img", "[class*='image'] img"]).map((item) => item.url)
    ];

    return Array.from(new Set(images.map(normalizeImageUrl).filter(Boolean))).slice(0, 40);
  }

  function extractAlibabaAttrsReplica() {
    const domAttrs = extractAttributes().map((item) => ({
      attrName: item.name,
      attrValue: item.value
    }));
    const scriptAttrs = extractAlibabaAttrListFromScripts();
    const attrs = [];

    for (const item of [...scriptAttrs, ...domAttrs]) {
      if (attrs.some((attrItem) => attrItem.attrName === item.attrName && attrItem.attrValue === item.attrValue)) continue;
      attrs.push(item);
    }

    return attrs.slice(0, 120);
  }

  function extractAlibabaSkusReplica() {
    return extractSkuGroups().map((group) => ({
      skuId: Number.isFinite(Number(group.id)) ? Number(group.id) : undefined,
      skuName: group.name,
      skuValues: group.values.map((value) => ({
        id: Number.isFinite(Number(value.id)) ? Number(value.id) : undefined,
        name: value.name,
        type: value.image ? "IMAGE" : "TEXT",
        color: value.color || "",
        imageUrl: value.image || ""
      }))
    })).slice(0, 8);
  }

  function extractAlibabaStairPriceReplica(price) {
    const candidates = [];

    for (const root of [...parseJsonLd(), ...parseScriptJsonObjects()]) {
      walkObjects(root, (node) => {
        if (!node || typeof node !== "object") return;
        const quantity = node.quantity || node.minQuantity || node.beginAmount || node.startQuantity || node.moq || node.minOrderQuantity;
        const value = node.price || node.salePrice || node.fobPrice || node.discountPrice || node.value;
        if (quantity !== undefined && value !== undefined) candidates.push({ quantity: Number(quantity), price: Number(value), oldPrice: Number(value) });
      });
    }

    const normalized = candidates
      .filter((item) => Number.isFinite(item.quantity) && Number.isFinite(item.price) && item.price > 0)
      .filter((item, index, array) => array.findIndex((other) => other.quantity === item.quantity && other.price === item.price) === index)
      .sort((left, right) => left.quantity - right.quantity)
      .slice(0, 20);

    if (normalized.length) return normalized;
    if (price.min) return [{ quantity: 1, price: price.min, oldPrice: price.min }];
    return [];
  }

  function extractAlibabaSkuPriceStoreReplica(skus, stairPrice, price) {
    const groups = skus.filter((sku) => sku.skuId && sku.skuValues?.length);
    const firstPrice = stairPrice[0]?.price || price.min || "";
    const store = {};
    let index = 0;

    if (!groups.length) {
      const textGroups = skus.filter((sku) => sku.skuValues?.length);

      function buildTextCombinations(offset, parts) {
        if (index >= 300) return;
        if (offset >= textGroups.length) {
          store[index] = {
            skuGroup: parts.join(","),
            price: firstPrice,
            oldPrice: firstPrice,
            storeCode: "",
            storeNumber: ""
          };
          index += 1;
          return;
        }

        for (const value of textGroups[offset].skuValues || []) buildTextCombinations(offset + 1, [...parts, value.name]);
      }

      buildTextCombinations(0, []);
      return store;
    }

    function buildCombinations(offset, parts) {
      if (index >= 300) return;
      if (offset >= groups.length) {
        store[index] = {
          skuGroup: parts.join(","),
          price: firstPrice,
          oldPrice: firstPrice,
          storeCode: "",
          storeNumber: ""
        };
        index += 1;
        return;
      }

      const group = groups[offset];
      for (const value of group.skuValues || []) {
        if (!value.id) continue;
        buildCombinations(offset + 1, [...parts, `${group.skuId}:${value.id}`]);
      }
    }

    buildCombinations(0, []);
    return store;
  }

  async function buildAlibabaReplicaCollect() {
    const url = new URL(location.href);
    const productSchema = findProductSchema();
    const productId = extractProductId("icbu", url) || "";
    const title = extractTitle(productSchema) || document.title;
    const images = extractAlibabaMediaImagesReplica(productSchema);
    const attrList = extractAlibabaAttrsReplica();
    const skus = extractAlibabaSkusReplica();
    const price = extractPrice(productSchema);
    const stairPrice = extractAlibabaStairPriceReplica(price);
    const skuPriceStore = extractAlibabaSkuPriceStoreReplica(skus, stairPrice, price);
    const category = extractAlibabaCategoryReplica(productSchema);
    const packageDimensions = parsePackageDimensions(getAttrValue(attrList, ["package size", "package dimension", "packing size", "包装尺寸"]));
    const packageWeight = getAttrValue(attrList, ["gross weight", "package weight", "weight", "重量"]);
    const packagingDesc = getAttrValue(attrList, ["packing", "package", "packaging", "包装"]);
    const moq = getAttrValue(attrList, ["moq", "minimum order", "min order", "起订"]);
    const supplyQuantity = getAttrValue(attrList, ["supply ability", "supply capacity", "供货能力"]);
    const detailHtml = document.querySelector("[class*='description'], [class*='detail'], #description")?.innerHTML || "";
    const firstPrice = stairPrice[0]?.price || price.min || "";
    const offers = Array.isArray(productSchema?.offers) ? productSchema.offers[0] : productSchema?.offers;
    const currency = offers?.priceCurrency || text("[class*='currency']") || "USD";

    const result = {
      productId: Number.isFinite(Number(productId)) ? Number(productId) : productId,
      categoryId: category.categoryId,
      categoryName: category.categoryName,
      title,
      keywords: attr("meta[name='keywords']", "content") || "",
      images,
      attr: attrList,
      unit: "piece",
      saleType: "",
      batchNumber: "",
      stairPrice,
      priceType: stairPrice.length > 1 ? "ladderPrice" : "singlePrice",
      fobUnitType: "piece",
      fobCurrency: currency,
      fobMinPrice: firstPrice,
      fobMaxPrice: stairPrice.at(-1)?.price || firstPrice,
      currencyRule: "",
      rate: "",
      minOrderQuantity: stairPrice[0]?.quantity || moq || "",
      paymentMethods: [],
      skus,
      skuPriceStore,
      packageLength: packageDimensions.packageLength,
      packageHeight: packageDimensions.packageHeight,
      packageWidth: packageDimensions.packageWidth,
      packSize: "",
      weight: packageWeight,
      logisticsMode: "",
      packageImage: "",
      packagingDesc,
      deliverPeriods: "",
      deliveryPort: "",
      customizedServices: [],
      supplyQuantity,
      supplyUnitType: "",
      supplyPeriodType: "",
      price: firstPrice,
      oldPrice: firstPrice,
      priceUnit: currency,
      detail: detailHtml,
      detailIsUrl: false,
      structDetailInfo: [],
      productType: "",
      videoUrl: collectVideos()[0]?.url || "",
      simple: false,
      companyProfileUrl: absoluteUrl(attr("a[href*='company_profile'], a[href*='company']", "href")) || "",
      goodImages: images,
      originVideoUrl: collectVideos()[0]?.url || ""
    };

    return {
      request: {
        ptName: "alibaba",
        funName: "goodsBaseHandle",
        note: "静态 chunk 已确认商品详情页调用 useAlibabaCollect.callFun('goodsBaseHandle', { goodsUrl })。"
      },
      saveRecordDetail: {
        type: "collect",
        source: "阿里巴巴",
        sourceUrl: location.href,
        productName: result.title,
        imageUrl: result.images[0] || "",
        imageUrls: buildImageGroups(result),
        videoUrl: result.videoUrl || "",
        originVideoUrl: result.originVideoUrl || "",
        result
      }
    };
  }

    function extractTaobaoMediaImagesReplica(productSchema) {
      const schemaImages = Array.isArray(productSchema?.image)
        ? productSchema.image
        : productSchema?.image
          ? [productSchema.image]
          : [];
      const images = [
        ...schemaImages.map(normalizeImageUrl).filter(Boolean),
        ...collectImages(["img[src*='alicdn.com']", "img[src*='tbcdn.cn']", "main img", "[class*='gallery'] img", "[class*='image'] img"]).map((item) => item.url)
      ];

      return Array.from(new Set(images.map(normalizeImageUrl).filter(Boolean))).slice(0, 40);
    }

    function extractTaobaoAttrsReplica() {
      const domAttrs = extractAttributes().map((item) => ({
        attrName: item.name,
        attrValue: item.value
      }));
      const scriptAttrs = extractAlibabaAttrListFromScripts();
      const attrs = [];

      for (const item of [...scriptAttrs, ...domAttrs]) {
        if (!item.attrName || !item.attrValue) continue;
        if (attrs.some((attrItem) => attrItem.attrName === item.attrName && attrItem.attrValue === item.attrValue)) continue;
        attrs.push(item);
      }

      return attrs.slice(0, 120);
    }

    function extractTaobaoSkusReplica() {
      return extractSkuGroups().map((group) => ({
        skuId: group.id ? String(group.id) : undefined,
        skuName: group.name,
        skuValues: group.values.map((value) => ({
          id: value.id ? String(value.id) : undefined,
          name: value.name,
          imageUrl: value.image || ""
        }))
      })).slice(0, 8);
    }

    function extractTaobaoSkuPriceStoreReplica(skus, skuItems, price) {
      const store = {};
      const firstPrice = price.min || price.text || "";

      function skuPathToNames(value) {
        const raw = cleanText(value);
        if (!raw) return [];

        const valueMap = new Map();
        for (const sku of skus || []) {
          for (const skuValue of sku.skuValues || []) {
            if (skuValue.id) valueMap.set(String(skuValue.id), skuValue.name);
            if (sku.skuId && skuValue.id) valueMap.set(`${sku.skuId}:${skuValue.id}`, skuValue.name);
          }
        }

        return raw
          .split(/[;,]/)
          .map((part) => part.trim())
          .filter(Boolean)
          .map((part) => valueMap.get(part) || valueMap.get(part.split(":").pop()) || part)
          .filter((part, index, array) => array.indexOf(part) === index);
      }

      if (skuItems.length) {
        skuItems.slice(0, 300).forEach((item, index) => {
          const groupValues = Object.values(item.selectedValues || {})
            .flatMap((value) => skuPathToNames(value))
            .filter(Boolean)
            .filter((value, valueIndex, array) => array.indexOf(value) === valueIndex);

          store[index] = {
            skuGroup: groupValues.join(","),
            price: item.price?.min || item.price?.text || firstPrice,
            oldPrice: item.price?.min || item.price?.text || firstPrice,
            storeCode: item.id || "",
            storeNumber: Number.isFinite(item.stock) ? String(item.stock) : ""
          };
        });
        return store;
      }

      const groups = skus.filter((sku) => sku.skuValues?.length);
      let index = 0;

      function buildCombinations(offset, parts) {
        if (index >= 300) return;
        if (offset >= groups.length) {
          store[index] = { skuGroup: parts.join(","), price: firstPrice, oldPrice: firstPrice, storeCode: "", storeNumber: "" };
          index += 1;
          return;
        }

        for (const value of groups[offset].skuValues || []) buildCombinations(offset + 1, [...parts, value.name]);
      }

      buildCombinations(0, []);
      return store;
    }

    async function buildTaobaoReplicaCollect(platform) {
      const url = new URL(location.href);
      const productSchema = findProductSchema();
      const productId = extractProductId(platform, url) || "";
      const source = platform === "tmall" ? "天猫" : "淘宝";
      const title = extractTitle(productSchema) || document.title;
      const images = extractTaobaoMediaImagesReplica(productSchema).slice(0, 5);
      const attrList = extractTaobaoAttrsReplica();
      const skus = extractTaobaoSkusReplica();
      const skuItems = extractSkuItems();
      const price = extractPrice(productSchema);
      const skuPriceStore = extractTaobaoSkuPriceStoreReplica(skus, skuItems, price);
      const detailHtml = document.querySelector("[class*='description'], [class*='detail'], #description")?.innerHTML || "";
      const videos = collectVideos();
      const firstStorePrice = Object.values(skuPriceStore)[0]?.price;
      const finalPrice = price.min || firstStorePrice || "";

      const result = {
        productId,
        title,
        categoryId: null,
        categoryName: null,
        images,
        attr: attrList,
        skus,
        price: finalPrice,
        oldPrice: price.max || finalPrice,
        activePrice: finalPrice,
        priceUnit: "RMB",
        detail: detailHtml,
        detailIsUrl: false,
        skuPriceStore,
        videoUrl: videos[0]?.url || "",
        goodImages: images,
        originVideoUrl: videos[0]?.url || ""
      };

      if (platform === "tmall") result.orderNum = "";

      return {
        request: {
          ptName: platform === "tmall" ? "tmall" : "taobao",
          funName: "goodsBaseHandle",
          note: `静态 chunk 已确认商品详情页调用 use${platform === "tmall" ? "Tmall" : "Taobao"}Collect.callFun('goodsBaseHandle', { goodsUrl })。`
        },
        saveRecordDetail: {
          type: "collect",
          source,
          sourceUrl: location.href,
          productName: result.title,
          imageUrl: result.images[0] || "",
          imageUrls: buildImageGroups(result),
          videoUrl: result.videoUrl || "",
          originVideoUrl: result.originVideoUrl || "",
          result
        }
      };
    }

  function extractProduct(platform) {
    const url = new URL(location.href);
    const productSchema = findProductSchema();
    const productTitle = get1688Fields("productTitle");
      const is1688Like = platform === "1688";
    const schemaImages = Array.isArray(productSchema?.image)
      ? productSchema.image
      : productSchema?.image
        ? [productSchema.image]
        : [];
    const offers = Array.isArray(productSchema?.offers) ? productSchema.offers[0] : productSchema?.offers;
    const productId = extractProductId(platform, url);
    const primarySkuGroups = is1688Like ? extract1688SkuGroups() : [];
    const primarySkuItems = is1688Like ? extract1688SkuItems() : [];
    const images = [
      ...schemaImages.map((imageUrl) => ({ url: absoluteUrl(imageUrl), type: "image", role: "main" })).filter((item) => item.url),
      ...collectImages([
        "img[src*='alicdn']",
        "img[src*='ae01']",
        "img[src*='alicdn.com']",
        "img[src*='temu']",
        "img[src*='cbu01']",
        "main img",
        "[class*='gallery'] img",
        "[class*='image'] img"
      ])
    ];

    return {
      productId,
      itemId: platform === "aliexpress" ? productId : undefined,
        offerId: platform === "1688" ? productId : undefined,
      title: is1688Like && productTitle?.title ? productTitle.title : extractTitle(productSchema),
      price: is1688Like && get1688Fields("mainPrice") ? extract1688Price() : extractPrice(productSchema),
      currency: offers?.priceCurrency || text("[class*='currency']"),
      images: uniqByUrl(images).slice(0, 30),
      detailImages: collectImages(["[class*='description'] img", "[class*='detail'] img", "#description img"]),
      videos: collectVideos(),
      skuGroups: is1688Like ? preferPrimaryWhenAvailable(primarySkuGroups, extractSkuGroups()) : extractSkuGroups(),
      skuItems: is1688Like ? preferPrimaryWhenAvailable(primarySkuItems, extractSkuItems()) : extractSkuItems(),
      attributes: extractAttributes(),
      sales: productTitle ? {
        soldCountText: productTitle.saleNum ? `${productTitle.saleNum}${productTitle.unit || ""}` : undefined,
        rating: productTitle.rateInfo?.goodsGrade,
        reviewCount: productTitle.rateInfo?.commonTagNodeList?.[0]?.count
      } : undefined,
      shop: {
        name: productTitle?.shopInfo?.companyName || productTitle?.shopInfo?.authCompanyName || text("[class*='store-name'], [class*='shop-name'], [data-pl*='store'], [class*='company']"),
        url: absoluteUrl(attr("a[href*='/store/'], a[href*='shop'], a[href*='company']", "href"))
      }
    };
  }

  function toOptionalText(value, maxLength = 500) {
    const normalized = cleanText(value);
    return normalized ? normalized.slice(0, maxLength) : undefined;
  }

  function toMoney(value) {
    if (typeof value === "number" && Number.isFinite(value) && value >= 0) return value;
    const normalized = toOptionalText(value, 100);
    return normalized || undefined;
  }

  function toValidUrl(value) {
    const normalized = absoluteUrl(value);
    if (!normalized || normalized.length > 2048 || !/^https?:/i.test(normalized)) return undefined;
    return normalized;
  }

  function normalizeAttributes(items) {
    const attributes = {};

    for (const item of items || []) {
      const name = toOptionalText(item.attrName || item.name, 500);
      const value = toOptionalText(item.attrValue || item.value, 10000);
      if (!name || !value || Object.keys(attributes).length >= 100) continue;
      attributes[name] = value;
    }

    return attributes;
  }

  function normalizeVariants(result) {
    const variants = [];

    for (const [key, item] of Object.entries(result.skuPriceStore || {}).slice(0, 500)) {
      const title = toOptionalText(item.skuGroup, 500);
      const hasStock = item.storeNumber !== "" && item.storeNumber !== null && item.storeNumber !== undefined;
      const stockValue = hasStock ? Number(item.storeNumber) : NaN;
      variants.push({
        id: toOptionalText(item.storeCode || key, 500) || key,
        title,
        sku: toOptionalText(item.storeCode, 500),
        price: toMoney(item.price),
        stock: Number.isInteger(stockValue) && stockValue >= 0 && stockValue <= 1000000000 ? stockValue : null,
        available: Number.isInteger(stockValue) && stockValue >= 0 ? stockValue > 0 : undefined,
        attributes: title ? { specification: title } : {}
      });
    }

    return variants;
  }

  function normalizeToProductSnapshot(platform, collected) {
    if (!["1688", "icbu", "taobao", "tmall"].includes(platform)) throw new Error("不支持的商品平台");

    const detail = collected?.saveRecordDetail || {};
    const result = detail.result || {};
    const itemId = toOptionalText(result.productId || collected?.fmtData?.goodsId, 500);
    const title = toOptionalText(result.title || detail.productName, 1000);
    if (!itemId) throw new Error("未识别商品 ID，无法上传");
    if (!title) throw new Error("未识别商品标题，无法上传");

    const images = Array.from(new Set([...(result.images || []), ...(result.goodImages || [])]
      .map(toValidUrl).filter(Boolean))).slice(0, 100);
    const videos = Array.from(new Set([result.videoUrl, result.originVideoUrl]
      .map(toValidUrl).filter(Boolean))).slice(0, 20);
    const attributes = normalizeAttributes(result.attr);
    const variants = normalizeVariants(result);
    const sellerSource = collected?.fmtData?.sellerInfo || {};
    const sellerUrl = toValidUrl(sellerSource.storeURL || result.storeURL);
    const descriptionHtml = typeof result.detail === "string" && !result.detailIsUrl ? result.detail.slice(0, 200000) : undefined;
    const descriptionText = toOptionalText(descriptionHtml ? new DOMParser().parseFromString(descriptionHtml, "text/html").body.textContent : "", 50000) || "";
    const warnings = [];
    if (!images.length) warnings.push("media.images_missing");
    if (!variants.length) warnings.push("variants_missing");
    if (!descriptionText && !descriptionHtml) warnings.push("description_missing");
    if (toMoney(result.price) === undefined) warnings.push("pricing.current_missing");

    return {
      schemaVersion: SNAPSHOT_SCHEMA_VERSION,
      snapshotId: crypto.randomUUID(),
      source: { platform, url: location.href, itemId },
      capturedAt: new Date().toISOString(),
      title,
      category: toOptionalText(result.categoryName || result.categoryId, 500),
      pricing: {
        current: toMoney(result.activePrice || result.price || result.fobMinPrice) ?? null,
        original: toMoney(result.oldPrice || result.fobMaxPrice) ?? null,
        currency: toOptionalText(result.priceUnit || result.fobCurrency || (platform === "icbu" ? "USD" : "CNY"), 16),
        unit: toOptionalText(result.unit || result.fobUnitType, 500)
      },
      media: { images, videos },
      attributes,
      variants,
      seller: {
        id: toOptionalText(sellerSource.sellerId || sellerSource.sellerMemberId || result.sellerId, 500),
        name: toOptionalText(sellerSource.sellerLoginId || result.sellerLoginId, 500),
        shopName: toOptionalText(sellerSource.storeName || result.storeName, 500),
        ...(sellerUrl ? { url: sellerUrl } : {})
      },
      description: { text: descriptionText, ...(descriptionHtml ? { html: descriptionHtml } : {}) },
      evidence: [
        { field: "source.itemId", source: result.productId ? "saveRecordDetail.result.productId" : "fmtData.goodsId", value: itemId, confidence: "high" },
        { field: "title", source: result.title ? "saveRecordDetail.result.title" : "saveRecordDetail.productName", value: title, confidence: "high" },
        { field: "pricing", source: result.activePrice ? "saveRecordDetail.result.activePrice" : "saveRecordDetail.result.price", confidence: toMoney(result.price) === undefined ? "low" : "medium" },
        { field: "media", source: "saveRecordDetail.result.images", confidence: images.length ? "medium" : "low" },
        { field: "variants", source: "saveRecordDetail.result.skuPriceStore", confidence: variants.length ? "medium" : "low" },
        { field: "attributes", source: "saveRecordDetail.result.attr", confidence: Object.keys(attributes).length ? "medium" : "low" }
      ],
      diagnostics: {
        collectorVersion: COLLECTOR_VERSION,
        warnings,
        errors: [],
        details: {
          collector: collected?.request?.ptName || platform,
          pageType: "product_detail",
          extraction: "legacy_collector_normalized"
        }
      }
    };
  }

  function setPanelContent(content) {
    const panel = document.getElementById(PANEL_ID);
    if (!panel) return;

    panel.hidden = false;
    panel.innerHTML = content;
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function renderResponse(response) {
    const checks = response.analysis?.checks || [];
    const suggestions = response.analysis?.suggestions || [];

    setPanelContent(`
      <div class="opa-panel-header">
        <strong>页面分析</strong>
        <span>${escapeHtml(response.status)}</span>
      </div>
      <div class="opa-score">${escapeHtml(response.analysis?.score ?? "-")}</div>
      <div class="opa-summary">${escapeHtml(response.analysis?.summary || "暂无摘要")}</div>
      <div class="opa-section-title">检查项</div>
      ${checks.map((check) => `
        <div class="opa-check opa-${escapeHtml(check.status)}">
          <span>${escapeHtml(check.label)}</span>
          <b>${escapeHtml(check.status)}</b>
        </div>
      `).join("") || "<div class='opa-empty'>无检查项</div>"}
      <div class="opa-section-title">建议</div>
      ${suggestions.map((item) => `<div class="opa-suggestion">${escapeHtml(item.message)}</div>`).join("") || "<div class='opa-empty'>暂无建议</div>"}
    `);
  }

  function renderError(message) {
    setPanelContent(`
      <div class="opa-panel-header"><strong>页面分析</strong><span>error</span></div>
      <div class="opa-error">${escapeHtml(message)}</div>
    `);
  }

  function setUploadButtonState(button, state) {
    if (!button) return;

    const states = {
      checking: { icon: "…", title: "检查 Upload Code", detail: "请稍候" },
      unconfigured: { icon: "+", title: "配置 Upload Code", detail: "点击输入后台生成的一次性 Code" },
      loading: { icon: "↻", title: "正在上传", detail: "正在保存商品数据" },
      success: { icon: "✓", title: "上传成功", detail: "点击可再次上传" },
      invalid: { icon: "!", title: "Upload Code 已失效", detail: "点击重新配置" },
      error: { icon: "!", title: "上传失败", detail: "点击重新上传" },
      idle: { icon: "↑", title: "上传商品", detail: "采集并保存到后台" }
    };
    const current = states[state] || states.idle;

    button.disabled = state === "loading" || state === "checking";
    button.className = `opa-button opa-upload-button opa-state-${state}`;
    button.innerHTML = `
      <span class="opa-button-icon">${current.icon}</span>
      <span class="opa-button-copy">
        <b>${current.title}</b>
        <small>${current.detail}</small>
      </span>
    `;
  }

  async function getUploadConfig() {
    try {
      return await chrome.runtime.sendMessage({ type: "GET_UPLOAD_CONFIG" });
    } catch (_error) {
      return null;
    }
  }

  async function refreshUploadConfigState(button) {
    const response = await getUploadConfig();
    setUploadButtonState(button, response?.configured ? "idle" : "unconfigured");
    return Boolean(response?.configured);
  }

  async function configureUploadCode(button) {
    const uploadCode = window.prompt("请输入后台生成的一次性 Upload Code");
    if (uploadCode === null) return false;
    const response = await chrome.runtime.sendMessage({ type: "SAVE_UPLOAD_CODE", uploadCode });
    if (!response?.ok) {
      setUploadButtonState(button, "unconfigured");
      return false;
    }
    setUploadButtonState(button, "idle");
    return true;
  }

  async function sendMessageWithTimeout(message, timeoutMs = 45000) {
    let timer;

    try {
      return await Promise.race([
        chrome.runtime.sendMessage(message),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error("上传超时，请重试")), timeoutMs);
        })
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  function hideUploadPanel() {
    const panel = document.getElementById(PANEL_ID);
    if (panel) {
      panel.hidden = true;
      panel.innerHTML = "";
    }
  }

  function makeRootDraggable(root, dragTarget) {
    let drag = null;
    let moved = false;

    dragTarget.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;

      const rect = root.getBoundingClientRect();
      drag = {
        pointerId: event.pointerId,
        offsetX: event.clientX - rect.left,
        offsetY: event.clientY - rect.top
      };
      moved = false;
      dragTarget.setPointerCapture(event.pointerId);
    });

    dragTarget.addEventListener("pointermove", (event) => {
      if (!drag || drag.pointerId !== event.pointerId) return;

      const left = Math.min(Math.max(8, event.clientX - drag.offsetX), window.innerWidth - root.offsetWidth - 8);
      const top = Math.min(Math.max(8, event.clientY - drag.offsetY), window.innerHeight - root.offsetHeight - 8);

      root.style.left = `${left}px`;
      root.style.top = `${top}px`;
      root.style.right = "auto";
      moved = true;
    });

    dragTarget.addEventListener("pointerup", (event) => {
      if (!drag || drag.pointerId !== event.pointerId) return;

      dragTarget.releasePointerCapture(event.pointerId);
      drag = null;
    });

    dragTarget.addEventListener("click", (event) => {
      if (!moved) return;

      event.preventDefault();
      event.stopImmediatePropagation();
      moved = false;
    }, true);
  }

  function renderCollectResult(payload) {
    const result = payload.saveRecordDetail.result;
    const imageGroups = payload.saveRecordDetail.imageUrls;
    const skuCount = Object.keys(result.skuPriceStore || {}).length;
    const groupImages = Array.isArray(imageGroups.groupImages)
      ? Object.fromEntries(imageGroups.groupImages.map((group) => [group.name, group.images || []]))
      : imageGroups.groupImages || {};

    window.__OUR_1688_REPLICA_COLLECT__ = payload;
    window.__OUR_REPLICA_COLLECT__ = payload;

    setPanelContent(`
      <div class="opa-panel-header">
        <strong>采集${escapeHtml(payload.saveRecordDetail.source || "商品")}</strong>
        <span>ready</span>
      </div>
      <div class="opa-summary"><b>${escapeHtml(result.title || "未识别标题")}</b></div>
      <div class="opa-check"><span>商品 ID</span><b>${escapeHtml(result.productId || "-")}</b></div>
      <div class="opa-check"><span>主图</span><b>${escapeHtml(result.images?.length || 0)}</b></div>
      <div class="opa-check"><span>SKU 组合</span><b>${escapeHtml(skuCount)}</b></div>
      <div class="opa-check"><span>属性</span><b>${escapeHtml(result.attr?.length || 0)}</b></div>
      <div class="opa-check"><span>详情图片</span><b>${escapeHtml(groupImages["详情图片"]?.length || 0)}</b></div>
      <div class="opa-check"><span>价格</span><b>${escapeHtml(result.price || "-")}</b></div>
      <div class="opa-section-title">输出</div>
      <button class="opa-copy-button" type="button">复制采集 JSON</button>
      <pre class="opa-json">${escapeHtml(JSON.stringify(payload.saveRecordDetail.result, null, 2).slice(0, 2600))}</pre>
    `);

    document.querySelector(`#${PANEL_ID} .opa-copy-button`)?.addEventListener("click", async () => {
      await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
      const button = document.querySelector(`#${PANEL_ID} .opa-copy-button`);
      if (button) button.textContent = "已复制";
    });
  }

  function mountUi() {
    if (document.getElementById(ROOT_ID) || !isSupportedProductDetailPage()) return;

    const root = document.createElement("div");
    root.id = ROOT_ID;
    root.innerHTML = `
      <style>
        #${ROOT_ID} { position: fixed; right: 18px; top: 148px; z-index: 2147483647; font-family: Inter, "Microsoft YaHei", sans-serif; color: #17211b; touch-action: none; }
        #${ROOT_ID} .opa-actions { display: grid; grid-template-columns: 1fr; gap: 8px; }
        #${ROOT_ID} .opa-button { display: flex; align-items: center; gap: 10px; width: 206px; min-height: 58px; border: 1px solid rgba(255,255,255,.16); border-radius: 14px; background: #ff6600; color: #fff; padding: 10px 13px; cursor: grab; box-shadow: 0 12px 30px rgba(255,102,0,.28),0 2px 8px rgba(0,0,0,.14); text-align: left; transition: transform .18s ease,box-shadow .18s ease,background .18s ease; }
        #${ROOT_ID} .opa-button:hover { transform: translateY(-2px); box-shadow: 0 16px 34px rgba(255,102,0,.36),0 3px 10px rgba(0,0,0,.16); }
        #${ROOT_ID} .opa-button:active { cursor: grabbing; transform: translateY(0); }
        #${ROOT_ID} .opa-button-icon { display: grid; place-items: center; flex: 0 0 34px; height: 34px; border-radius: 10px; background: rgba(255,255,255,.17); font-size: 20px; font-weight: 800; }
        #${ROOT_ID} .opa-button-copy { display: grid; gap: 2px; min-width: 0; }
        #${ROOT_ID} .opa-button-copy b { font-size: 14px; line-height: 1.25; }
        #${ROOT_ID} .opa-button-copy small { overflow: hidden; color: rgba(255,255,255,.78); font-size: 10px; line-height: 1.3; text-overflow: ellipsis; white-space: nowrap; }
        #${ROOT_ID} .opa-state-unconfigured { background: #ff6600; box-shadow: 0 12px 30px rgba(255,102,0,.28),0 2px 8px rgba(0,0,0,.14); }
        #${ROOT_ID} .opa-state-invalid, #${ROOT_ID} .opa-state-error { background: linear-gradient(135deg,#dc2626,#b42318); box-shadow: 0 12px 30px rgba(180,35,24,.25),0 2px 8px rgba(0,0,0,.14); }
        #${ROOT_ID} .opa-state-success { background: linear-gradient(135deg,#16a34a,#15803d); }
        #${ROOT_ID} .opa-button:disabled, #${ROOT_ID} .opa-state-loading, #${ROOT_ID} .opa-state-checking { background: linear-gradient(135deg,#64748b,#475569); cursor: wait; box-shadow: 0 6px 18px rgba(71,85,105,.2); }
        #${ROOT_ID} .opa-state-loading .opa-button-icon { animation: opa-spin 1s linear infinite; }
        @keyframes opa-spin { to { transform: rotate(360deg); } }
        #${PANEL_ID} { width: 360px; max-height: 72vh; overflow: auto; margin-top: 8px; border: 1px solid #d8ddd7; border-radius: 12px; background: #fffdf7; box-shadow: 0 12px 34px rgba(0,0,0,.18); padding: 12px; font-size: 12px; line-height: 1.45; }
        #${ROOT_ID} .opa-panel-header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }
        #${ROOT_ID} .opa-score { font-size: 34px; font-weight: 700; color: #136f63; }
        #${ROOT_ID} .opa-summary { margin: 6px 0 10px; color: #3d463f; }
        #${ROOT_ID} .opa-section-title { margin-top: 10px; font-weight: 700; }
        #${ROOT_ID} .opa-check { display: flex; justify-content: space-between; gap: 8px; padding: 5px 0; border-bottom: 1px solid #ece8dc; }
        #${ROOT_ID} .opa-pass b { color: #177245; }
        #${ROOT_ID} .opa-warn b { color: #a15d00; }
        #${ROOT_ID} .opa-fail b, #${ROOT_ID} .opa-error { color: #b42318; }
        #${ROOT_ID} .opa-suggestion, #${ROOT_ID} .opa-empty { margin-top: 5px; color: #59635c; }
        #${ROOT_ID} .opa-copy-button { width: 100%; border: 1px solid #cfd8d3; border-radius: 6px; background: #ffffff; padding: 7px 9px; cursor: pointer; }
        #${ROOT_ID} .opa-json { max-height: 260px; overflow: auto; padding: 8px; background: #17211b; color: #f8fff9; border-radius: 6px; white-space: pre-wrap; word-break: break-word; }
      </style>
      <div class="opa-actions">
        <button class="opa-button opa-upload-button opa-state-checking" type="button">
          <span class="opa-button-icon">…</span>
          <span class="opa-button-copy"><b>检查插件状态</b><small>请稍候</small></span>
        </button>
      </div>
      <div id="${PANEL_ID}" hidden></div>
    `;

    const uploadButton = root.querySelector(".opa-upload-button");

    uploadButton.addEventListener("click", async () => {
      let configured = await refreshUploadConfigState(uploadButton);
      if (!configured) configured = await configureUploadCode(uploadButton);
      if (!configured) return;

      hideUploadPanel();
      setUploadButtonState(uploadButton, "loading");

      let payload;

      try {
        const url = new URL(location.href);
        const platform = detectPlatform(url);
        if (!isSupportedProductDetailPage(url)) throw new Error("请进入 1688、Alibaba、淘宝或天猫商品详情页后上传");
        if (!pendingSnapshot) {
          const collected = platform === "icbu" ? await buildAlibabaReplicaCollect() : platform === "taobao" || platform === "tmall" ? await buildTaobaoReplicaCollect(platform) : await build1688ReplicaCollect();
          pendingSnapshot = normalizeToProductSnapshot(platform, collected);
        }
        payload = pendingSnapshot;
        const response = await sendMessageWithTimeout({ type: "PAGE_ANALYZE", payload });

        if (response?.status === "error" || response?.ok === false) {
          const responseError = response.errors?.[0];
          const error = new Error(responseError?.message || response.error || "上传失败");
          error.code = responseError?.code;
          throw error;
        }

        pendingSnapshot = undefined;
        hideUploadPanel();
        setUploadButtonState(uploadButton, "success");
      } catch (error) {
        hideUploadPanel();
        setUploadButtonState(uploadButton, error.code === "UPLOAD_CODE_INVALID" ? "invalid" : "error");
      }
    });

    makeRootDraggable(root, uploadButton);

    document.documentElement.append(root);
    refreshUploadConfigState(uploadButton);

    window.addEventListener("focus", () => refreshUploadConfigState(uploadButton));
  }

  mountUi();
})();