# Our Page Analyzer Extension

这是一个可直接加载的 Manifest V3 浏览器插件原型，用来验证页面分析闭环：

```text
商品页 -> content script 抽取字段 -> background 请求服务器 -> 页面展示分析结果
```

## 文件说明

```text
manifest.json          Chrome MV3 插件声明
src/content.js         页面识别、字段抽取、悬浮分析 UI
src/background.js      调用页面分析 API
mock-server.mjs        本地 mock 服务端
```

## 1688 / Alibaba / 淘宝 / 天猫复刻采集

插件现在额外提供一个采集按钮，用来复刻原店小宝插件的 1688、Alibaba 国际站、淘宝、天猫商品采集字段结构，但不会上传到店小宝服务器。

输出结构包含：

```text
request.ptName = ali1688
request.funName = goodsBaseHandle
fmtData.goodsId / goodsURL / saleInfo / sellerInfo / productInfo
saveRecordDetail.result
saveRecordDetail.imageUrls
```

Alibaba 国际站输出结构按实抓到的 `saveRecordDetail.result` 整理，重点字段包括：

```text
productId / categoryId / categoryName / title / images / attr / skus
skuPriceStore / stairPrice / priceType / fobCurrency / fobMinPrice
minOrderQuantity / paymentMethods / package* / logistics* / detail
```

淘宝 / 天猫输出结构按实抓到的 `saveRecordDetail.result` 整理，重点字段包括：

```text
productId / title / categoryId / categoryName / images / attr / skus
price / oldPrice / activePrice / priceUnit / detail / detailIsUrl
skuPriceStore / videoUrl / goodImages / originVideoUrl
```

点击采集按钮后：

```text
1. 右侧面板展示商品 ID、主图数、SKU 组合数、属性数、详情图片数、价格
2. 控制台输出 replica collect payload
3. 点击“复制采集 JSON”可复制完整采集结果
4. 页面全局变量 window.__OUR_1688_REPLICA_COLLECT__ 保存最近一次采集结果
```

1688 版本优先读取页面主环境里的 `window.context.result.data`，并按原插件已实抓到的 `ali1688.goodsBaseHandle -> fmtData -> saveRecordDetail.result` 结构整理字段。详情 URL 会通过 background 拉取并尝试转为 HTML。

Alibaba 国际站版本按真实 `saveRecordDetail.result` 字段输出；静态 chunk 已确认商品详情页事件桥为 `ptName: "alibaba"`、`funName: "goodsBaseHandle"`。

淘宝 / 天猫版本按真实 `saveRecordDetail.result` 字段输出；静态 chunk 已确认商品详情页事件桥分别为 `ptName: "taobao"` / `ptName: "tmall"`，`funName` 均为 `"goodsBaseHandle"`。

## 启动 mock server

需要本机有 Node.js：

```bash
node mock-server.mjs
```

默认监听：

```text
http://localhost:3000/api/plugin/page-analysis/analyze
```

## 加载插件

1. 打开 Chrome/Edge 扩展管理页。
2. 开启开发者模式。
3. 选择“加载已解压的扩展程序”。
4. 选择本目录：`our-page-analyzer-extension`。

## 验证方式

打开支持的网站商品页：

```text
1688 / Alibaba / 淘宝 / 天猫 / AliExpress / Temu
```

页面右侧会出现“分析”按钮。点击后：

```text
1. 控制台输出 page analyze payload
2. mock server 终端输出收到的 platform/pageType/title/images
3. 页面右侧面板展示评分、检查项、建议
```

如果只有按钮出现，但 mock server 没有收到 payload，说明链路没有跑通。

## 当前限制

```text
这是一般复刻版，不调用店小宝真实上传接口。
1688 字段优先读页面 window.context.result.data，缺字段时再走 DOM 兜底。
不同新版 1688 页面模板可能需要继续补字段映射。
SKU 阶梯价、店铺认证、销量等字段已按当前实抓页面还原主要结构，但仍需多商品样本校准。
Alibaba 国际站已按真实保存结果结构接入，但 FOB、包装、物流、支付字段还需要更多商品样本继续校准。
淘宝 / 天猫已按真实保存结果结构接入；SKU 价格和库存字段还需要更多商品样本继续校准。
```