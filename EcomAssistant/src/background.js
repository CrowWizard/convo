const DEFAULT_API_BASE_URL = "http://154.219.102.26:3010";
const REQUEST_TIMEOUT_MS = 45000;
const SERVICE_WORKER_STARTED_AT = new Date().toISOString();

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

async function getApiBaseUrl() {
  const stored = await chrome.storage.local.get({ apiBaseUrl: DEFAULT_API_BASE_URL });
  return String(stored.apiBaseUrl || DEFAULT_API_BASE_URL).replace(/\/$/, "");
}

async function getPluginToken() {
  const stored = await chrome.storage.local.get({ pluginToken: "" });
  return stored.pluginToken || "";
}

async function getPluginAuthStatus() {
  const stored = await chrome.storage.local.get({
    pluginToken: "",
    pluginUser: null,
    pluginTokenExpiresAt: null,
    pluginBoundAt: null
  });

  return {
    ok: true,
    hasToken: Boolean(stored.pluginToken),
    user: stored.pluginUser,
    expiresAt: stored.pluginTokenExpiresAt,
    boundAt: stored.pluginBoundAt,
    serviceWorker: {
      responsive: true,
      startedAt: SERVICE_WORKER_STARTED_AT,
      respondedAt: new Date().toISOString()
    }
  };
}

async function exchangePluginToken(code) {
  const apiBaseUrl = await getApiBaseUrl();
  const response = await fetch(`${apiBaseUrl}/api/plugin/auth/exchange`, {
    method: "POST",
    headers: {
      "content-type": "application/json"
    },
    body: JSON.stringify({
      code,
      extensionId: chrome.runtime.id,
      deviceName: navigator.userAgent
    })
  });

  if (!response.ok) {
    throw new Error(`PLUGIN_AUTH_EXCHANGE_FAILED: HTTP ${response.status}`);
  }

  const data = await response.json();
  if (!data?.token) throw new Error("PLUGIN_AUTH_EXCHANGE_FAILED: missing token");

  await chrome.storage.local.set({
    pluginToken: data.token,
    pluginUser: data.user || null,
    pluginTokenExpiresAt: data.expiresAt || null,
    pluginBoundAt: new Date().toISOString()
  });

  console.debug("[plugin auth] plugin token exchanged", {
    user: data.user || null,
    expiresAt: data.expiresAt || null
  });

  return {
    ok: true,
    user: data.user || null,
    expiresAt: data.expiresAt || null
  };
}

async function analyzePage(payload) {
  const apiBaseUrl = await getApiBaseUrl();
  const pluginToken = await getPluginToken();

  if (!pluginToken) {
    return {
      requestId: payload.requestId || crypto.randomUUID(),
      status: "error",
      platform: payload.page?.platform || payload.ptName || "unknown",
      pageType: payload.page?.pageType || "unknown",
      errors: [{ code: "PLUGIN_NOT_BOUND", message: "请先打开后台登录并绑定插件" }]
    };
  }

  const response = await fetchWithTimeout(`${apiBaseUrl}/api/plugin/page-analysis/analyze`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "authorization": `Bearer ${pluginToken}`
    },
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    const tokenInvalid = response.status === 401 || response.status === 403;

    if (tokenInvalid) {
      await chrome.storage.local.remove([
        "pluginToken",
        "pluginUser",
        "pluginTokenExpiresAt",
        "pluginBoundAt"
      ]);
    }

    return {
      requestId: payload.requestId || crypto.randomUUID(),
      status: "error",
      platform: payload.page?.platform || payload.ptName || "unknown",
      pageType: payload.page?.pageType || "unknown",
      errors: [{
        code: tokenInvalid ? "PLUGIN_TOKEN_INVALID" : "SERVER_ERROR",
        message: tokenInvalid ? "Token 失效" : `HTTP ${response.status}`
      }]
    };
  }

  return response.json();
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

  if (message.type === "PLUGIN_AUTH_EXCHANGE") {
    exchangePluginToken(message.code)
      .then(sendResponse)
      .catch((error) => sendResponse({ ok: false, error: error.message }));

    return true;
  }

  if (message.type === "PLUGIN_AUTH_STATUS") {
    getPluginAuthStatus()
      .then(sendResponse)
      .catch((error) => sendResponse({ ok: false, error: error.message }));

    return true;
  }

  if (message.type !== "PAGE_ANALYZE") return false;

  analyzePage(message.payload)
    .then(sendResponse)
    .catch((error) => {
      const payload = message.payload;
      sendResponse({
        requestId: payload?.requestId || "unknown",
        status: "error",
        platform: payload?.page?.platform || "unknown",
        pageType: payload?.page?.pageType || "unknown",
        errors: [{ code: "REQUEST_FAILED", message: error.message }]
      });
    });

  return true;
});