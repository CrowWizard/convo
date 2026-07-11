(function () {
  const MESSAGE_TYPE = "MY_APP_PLUGIN_AUTH_CODE";
  const EXCHANGE_MESSAGE_TYPE = "PLUGIN_AUTH_EXCHANGE";
  const STATUS_MESSAGE_TYPE = "PLUGIN_AUTH_STATUS";
  const ROOT_ID = "kaka-plugin-auth-status";
  const TRUSTED_ORIGINS = [
    "http://154.219.102.26:3010"
  ];

  const state = {
    connected: false,
    exchanged: false,
    serviceWorkerResponsive: false,
    serviceWorkerStartedAt: "",
    serviceWorkerRespondedAt: "",
    contextInvalidated: false,
    error: ""
  };

  function isTrustedOrigin(origin) {
    return TRUSTED_ORIGINS.includes(origin);
  }

  function invalidateContext() {
    state.contextInvalidated = true;
    state.serviceWorkerResponsive = false;
    state.error = "扩展已更新，请刷新当前页面";
    renderStatus();
  }

  function isContextInvalidError(error) {
    return /Extension context invalidated/i.test(String(error?.message || error || ""));
  }

  async function safeSendMessage(message) {
    if (state.contextInvalidated) return null;

    try {
      return await chrome.runtime.sendMessage(message);
    } catch (error) {
      if (isContextInvalidError(error)) invalidateContext();
      return null;
    }
  }

  function formatTime(value) {
    if (!value) return "";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "" : date.toLocaleTimeString("zh-CN", { hour12: false });
  }

  function renderStatus() {
    const root = document.getElementById(ROOT_ID);
    if (!root) return;

    const connection = root.querySelector("[data-status='connection']");
    const exchange = root.querySelector("[data-status='exchange']");
    const worker = root.querySelector("[data-status='worker']");
    const workerDetail = root.querySelector("[data-status='worker-detail']");
    const error = root.querySelector("[data-status='error']");

    connection.textContent = state.connected ? "连接成功" : "等待连接";
    connection.className = state.connected ? "kaka-status kaka-success" : "kaka-status";
    exchange.textContent = state.exchanged ? "交换 Token 成功" : "等待交换 Token";
    exchange.className = state.exchanged ? "kaka-status kaka-success" : "kaka-status";
    worker.textContent = state.serviceWorkerResponsive ? "Service Worker 可响应" : "Service Worker 未响应";
    worker.className = state.serviceWorkerResponsive ? "kaka-status kaka-success" : "kaka-status kaka-failure";
    workerDetail.textContent = state.serviceWorkerResponsive
      ? `启动 ${formatTime(state.serviceWorkerStartedAt)} · 响应 ${formatTime(state.serviceWorkerRespondedAt)}`
      : "状态查询会按需唤醒 Worker";
    error.textContent = state.error;
    error.hidden = !state.error;
  }

  function makeDraggable(root, handle) {
    let drag;
    let moved = false;

    handle.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      const rect = root.getBoundingClientRect();
      drag = {
        pointerId: event.pointerId,
        offsetX: event.clientX - rect.left,
        offsetY: event.clientY - rect.top
      };
      moved = false;
      handle.setPointerCapture(event.pointerId);
    });

    handle.addEventListener("pointermove", (event) => {
      if (!drag || drag.pointerId !== event.pointerId) return;
      const left = Math.min(Math.max(8, event.clientX - drag.offsetX), window.innerWidth - root.offsetWidth - 8);
      const top = Math.min(Math.max(8, event.clientY - drag.offsetY), window.innerHeight - root.offsetHeight - 8);
      root.style.left = `${left}px`;
      root.style.top = `${top}px`;
      root.style.right = "auto";
      moved = true;
    });

    handle.addEventListener("pointerup", (event) => {
      if (!drag || drag.pointerId !== event.pointerId) return;
      handle.releasePointerCapture(event.pointerId);
      drag = null;
    });

    handle.addEventListener("click", (event) => {
      if (!moved) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      moved = false;
    }, true);
  }

  function mountStatus() {
    if (document.getElementById(ROOT_ID)) return;

    const root = document.createElement("div");
    root.id = ROOT_ID;
    root.innerHTML = `
      <style>
        #${ROOT_ID} { position: fixed; right: 16px; top: 148px; z-index: 2147483647; width: 184px; border: 1px solid #d8ddd7; border-radius: 8px; background: #fffdf7; color: #17211b; box-shadow: 0 8px 22px rgba(0,0,0,.18); font: 12px/1.45 Verdana, sans-serif; overflow: hidden; }
        #${ROOT_ID} .kaka-title { padding: 9px 11px; background: #17211b; color: #fff; font-weight: 700; cursor: grab; user-select: none; touch-action: none; }
        #${ROOT_ID} .kaka-title:active { cursor: grabbing; }
        #${ROOT_ID} .kaka-body { display: grid; gap: 7px; padding: 10px 11px; }
        #${ROOT_ID} .kaka-status { color: #6b7280; }
        #${ROOT_ID} .kaka-status::before { content: "●"; margin-right: 6px; color: #9ca3af; }
        #${ROOT_ID} .kaka-success { color: #177245; font-weight: 700; }
        #${ROOT_ID} .kaka-success::before { color: #22c55e; }
        #${ROOT_ID} .kaka-failure { color: #b42318; font-weight: 700; }
        #${ROOT_ID} .kaka-failure::before { color: #ef4444; }
        #${ROOT_ID} .kaka-detail { margin: -4px 0 1px 17px; color: #8a918c; font-size: 10px; }
        #${ROOT_ID} .kaka-error { color: #b42318; word-break: break-word; }
      </style>
      <div class="kaka-title">Kaka 插件状态</div>
      <div class="kaka-body">
        <div data-status="connection" class="kaka-status">等待连接</div>
        <div data-status="exchange" class="kaka-status">等待交换 Token</div>
        <div data-status="worker" class="kaka-status">Service Worker 未响应</div>
        <div data-status="worker-detail" class="kaka-detail">正在查询</div>
        <div data-status="error" class="kaka-error" hidden></div>
      </div>
    `;

    document.documentElement.append(root);
    makeDraggable(root, root.querySelector(".kaka-title"));
    renderStatus();
  }

  async function loadCurrentStatus() {
    const response = await safeSendMessage({ type: STATUS_MESSAGE_TYPE });
    if (!response?.ok) {
      state.serviceWorkerResponsive = false;
      renderStatus();
      return;
    }

    state.exchanged = Boolean(response.hasToken);
    state.serviceWorkerResponsive = Boolean(response.serviceWorker?.responsive);
    state.serviceWorkerStartedAt = response.serviceWorker?.startedAt || "";
    state.serviceWorkerRespondedAt = response.serviceWorker?.respondedAt || "";
    renderStatus();
  }

  window.addEventListener("message", async (event) => {
    if (event.source !== window) return;
    if (!isTrustedOrigin(event.origin)) return;
    if (event.data?.type !== MESSAGE_TYPE) return;
    if (!event.data.code) return;

    state.connected = true;
    state.exchanged = false;
    state.error = "";
    renderStatus();

    const response = await safeSendMessage({
      type: EXCHANGE_MESSAGE_TYPE,
      code: String(event.data.code)
    });

    if (state.contextInvalidated) return;
    if (!response?.ok) {
      state.error = response?.error || "Token 交换失败";
    } else {
      state.exchanged = true;
      state.error = "";
    }

    renderStatus();
  });

  mountStatus();
  loadCurrentStatus();
})();