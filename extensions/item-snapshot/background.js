chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.type !== "uploadSnapshot") return false;

  uploadSnapshot(message)
    .then((result) => sendResponse({ ok: true, result }))
    .catch((error) => sendResponse({ ok: false, message: error instanceof Error ? error.message : "上传失败" }));

  return true;
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.type !== "openImportJob") return false;

  openImportJob(message)
    .then(() => sendResponse({ ok: true }))
    .catch((error) => sendResponse({ ok: false, message: error instanceof Error ? error.message : "打开后台失败" }));

  return true;
});

async function uploadSnapshot(message) {
  const serverOrigin = normalizeOrigin(message.serverOrigin);
  const { sessionId, uploadToken } = parseUploadCode(message.uploadCode);
  if (!serverOrigin || !sessionId || !uploadToken) throw new Error("请填写后台生成的一次性 Upload Code");

  const uploadUrl = `${serverOrigin}/api/admin/product-import/snapshot-sessions/` +
    `${encodeURIComponent(sessionId)}/upload`;
  const response = await fetch(uploadUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ uploadToken, snapshot: message.snapshot })
  });
  const text = await response.text();
  const payload = text ? parseJson(text) : null;
  if (!response.ok) {
    const serverMessage = payload && typeof payload.message === "string"
      ? payload.message
      : `上传失败 (${response.status})`;
    throw new Error(serverMessage);
  }
  return payload;
}

function parseUploadCode(value) {
  const text = String(value || "").trim();
  const separator = text.indexOf(".");
  if (separator <= 0) return { sessionId: "", uploadToken: "" };
  return {
    sessionId: text.slice(0, separator),
    uploadToken: text.slice(separator + 1)
  };
}

function normalizeOrigin(value) {
  try {
    const url = new URL(String(value || "").trim());
    return url.origin;
  } catch {
    return "";
  }
}

async function openImportJob(message) {
  const serverOrigin = normalizeOrigin(message.serverOrigin);
  const jobId = String(message.jobId || "").trim();
  if (!serverOrigin || !jobId) throw new Error("缺少后台地址或导入任务 ID");
  await chrome.tabs.create({ url: `${serverOrigin}/products/import/${encodeURIComponent(jobId)}` });
}

function parseJson(value) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}
