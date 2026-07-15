const DEFAULT_API_BASE_URL = "http://154.219.102.26:3010";
const REQUEST_TIMEOUT_MS = 45000;

async function fetchWithTimeout(url, options = {}, timeoutMs = REQUEST_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal
    });
  } finally {
    clearTimeout(timer);
  }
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

async function getUploadConfig() {
  const stored = await chrome.storage.local.get({
    apiBaseUrl: DEFAULT_API_BASE_URL,
    uploadCode: ""
  });
  return {
    apiBaseUrl: normalizeOrigin(stored.apiBaseUrl || DEFAULT_API_BASE_URL),
    uploadCode: String(stored.uploadCode || "").trim()
  };
}

async function saveUploadCode(value) {
  const uploadCode = String(value || "").trim();
  const { sessionId, uploadToken } = parseUploadCode(uploadCode);
  if (!sessionId || !uploadToken) throw new Error("请填写后台生成的一次性 Upload Code");
  await chrome.storage.local.set({ uploadCode });
  return { ok: true };
}

function createErrorResponse(payload, code, message) {
  return {
    requestId: payload?.requestId || payload?.snapshotId || crypto.randomUUID(),
    status: "error",
    platform: payload?.source?.platform || payload?.page?.platform || payload?.ptName || "unknown",
    pageType: payload?.page?.pageType || "product_detail",
    errors: [{ code, message }]
  };
}

async function analyzePage(payload) {
  const config = await getUploadConfig();
  const { sessionId, uploadToken } = parseUploadCode(config.uploadCode);

  if (!config.apiBaseUrl || !sessionId || !uploadToken) {
    return createErrorResponse(payload, "UPLOAD_CODE_REQUIRED", "请配置后台生成的一次性 Upload Code");
  }

  const uploadUrl = `${config.apiBaseUrl}/api/admin/product-import/snapshot-sessions/` +
    `${encodeURIComponent(sessionId)}/upload`;
  const response = await fetchWithTimeout(uploadUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ uploadToken, snapshot: payload })
  });
  const text = await response.text();
  const responsePayload = text ? parseJson(text) : null;

  if (!response.ok) {
    const uploadCodeInvalid = response.status === 401 || response.status === 403 || response.status === 410;
    if (uploadCodeInvalid) await chrome.storage.local.remove("uploadCode");
    const serverMessage = responsePayload && typeof responsePayload.message === "string"
      ? responsePayload.message
      : `上传失败 (${response.status})`;
    return createErrorResponse(
      payload,
      uploadCodeInvalid ? "UPLOAD_CODE_INVALID" : "SERVER_ERROR",
      uploadCodeInvalid ? "Upload Code 已失效，请重新配置" : serverMessage
    );
  }

  return responsePayload;
}

function parseJson(value) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

async function fetchText(url) {
  const response = await fetch(url, {
    method: "GET",
    credentials: "include"
  });

  if (!response.ok) throw new Error(`HTTP ${response.status}`);

  return {
    ok: true,
    url: response.url,
    text: await response.text()
  };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message) return false;

  if (message.type === "FETCH_TEXT") {
    fetchText(message.url)
      .then(sendResponse)
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message.type === "GET_UPLOAD_CONFIG") {
    getUploadConfig()
      .then((config) => {
        const parsed = parseUploadCode(config.uploadCode);
        sendResponse({ ok: true, configured: Boolean(config.apiBaseUrl && parsed.sessionId && parsed.uploadToken) });
      })
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message.type === "SAVE_UPLOAD_CODE") {
    saveUploadCode(message.uploadCode)
      .then(sendResponse)
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message.type !== "PAGE_ANALYZE") return false;

  analyzePage(message.payload)
    .then(sendResponse)
    .catch((error) => sendResponse(createErrorResponse(message.payload, "REQUEST_FAILED", error.message)));
  return true;
});
