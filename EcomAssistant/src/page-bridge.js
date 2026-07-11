(() => {
  function compactContextData() {
    const data = window.context?.result?.data;
    if (!data || typeof data !== "object") return undefined;

    const fields = (key) => data[key]?.fields;

    return {
      productTitle: fields("productTitle"),
      mainPrice: fields("mainPrice"),
      productPackInfo: fields("productPackInfo"),
      productAttributes: fields("productAttributes"),
      gallery: fields("gallery"),
      rootDataJson: fields("Root")?.dataJson,
      submitOrder: fields("submitOrder")
    };
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window || event.data?.type !== "OUR_PAGE_ANALYZER_GET_CONTEXT") return;

    window.postMessage({
      type: "OUR_PAGE_ANALYZER_CONTEXT",
      requestId: event.data.requestId,
      data: compactContextData()
    }, "*");
  });
})();
