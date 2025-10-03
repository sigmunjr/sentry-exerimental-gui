const STORAGE_KEY = "sentry.extraConnections";

function getDefaultUrl() {
  return globalThis.defaultWebsocketUrl || globalThis.activeWebsocketUrl || "ws://localhost:8765";
}

function loadStoredConnections() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter((item) => typeof item?.url === "string").map((item) => ({
      ...item,
      locked: Boolean(item.locked),
    }));
  } catch (error) {
    console.warn("Failed to load stored connections", error);
    return [];
  }
}

function persistConnections(connections) {
  try {
    const serialisable = connections
      .filter((connection) => !connection.locked)
      .map(({url, label}) => ({url, label: label ?? null}));
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(serialisable));
  } catch (error) {
    console.warn("Failed to persist connections", error);
  }
}

function buildInitialConnections() {
  const defaultUrl = getDefaultUrl();
  const stored = loadStoredConnections().filter((connection) => connection.url !== defaultUrl);
  return [
    {
      id: "default",
      url: defaultUrl,
      locked: true,
      label: "Default",
    },
    ...stored.map((connection, index) => ({
      id: connection.id || `stored-${index}`,
      url: connection.url,
      locked: Boolean(connection.locked),
      label: connection.label || connection.url,
    })),
  ];
}

export default function initConnectionsPanel(container) {
  const listEl = container.querySelector("[data-connection-list]");
  const formEl = container.querySelector("[data-connection-form]");
  const inputEl = formEl?.querySelector("input[name='connection-url']");
  const events = globalThis.appEvents;

  if (!listEl || !formEl || !inputEl) {
    throw new Error("Connections panel missing required elements");
  }

  const state = {
    connections: buildInitialConnections(),
    activeUrl: globalThis.activeWebsocketUrl || getDefaultUrl(),
    statusByUrl: new Map(),
  };

  function updateActiveUrl(url) {
    state.activeUrl = url;
  }

  function saveState() {
    persistConnections(state.connections);
  }

  function render() {
    listEl.innerHTML = "";
    const fragment = document.createDocumentFragment();

    state.connections.forEach((connection) => {
      const row = document.createElement("div");
      row.className = "connection-row";
      row.dataset.url = connection.url;

      const info = document.createElement("div");
      info.className = "connection-info";

      const title = document.createElement("div");
      title.className = "connection-url";
      title.textContent = connection.label || connection.url;

      const subtitle = document.createElement("div");
      subtitle.className = "connection-subtext";
      subtitle.textContent = connection.url;

      if (connection.url === state.activeUrl) {
        row.classList.add("active");
      }

      info.appendChild(title);
      info.appendChild(subtitle);

      const meta = document.createElement("div");
      meta.className = "connection-meta";

      if (connection.locked) {
        const badge = document.createElement("span");
        badge.className = "connection-badge";
        badge.textContent = "Locked";
        meta.appendChild(badge);
      }

      const status = document.createElement("span");
      status.className = "connection-status";
      const connected = state.statusByUrl.get(connection.url);
      status.textContent = connected ? "Connected" : "Disconnected";
      meta.appendChild(status);

      const actions = document.createElement("div");
      actions.className = "connection-actions";

      if (connection.url === state.activeUrl) {
        const activeBadge = document.createElement("span");
        activeBadge.className = "connection-badge primary";
        activeBadge.textContent = "Active";
        actions.appendChild(activeBadge);
      } else {
        const activateBtn = document.createElement("button");
        activateBtn.type = "button";
        activateBtn.className = "connection-btn";
        activateBtn.dataset.action = "activate";
        activateBtn.textContent = "Activate";
        actions.appendChild(activateBtn);
      }

      if (!connection.locked) {
        const removeBtn = document.createElement("button");
        removeBtn.type = "button";
        removeBtn.className = "connection-btn subtle";
        removeBtn.dataset.action = "remove";
        removeBtn.textContent = "Remove";
        actions.appendChild(removeBtn);
      }

      row.appendChild(info);
      row.appendChild(meta);
      row.appendChild(actions);
      fragment.appendChild(row);
    });

    listEl.appendChild(fragment);
  }

  function handleStatusEvent(event) {
    const {connected, url} = event.detail || {};
    if (!url) {
      return;
    }
    state.statusByUrl.set(url, Boolean(connected));
    if (connected) {
      updateActiveUrl(url);
    }
    render();
  }

  function handleListClick(event) {
    const actionBtn = event.target.closest("[data-action]");
    if (!actionBtn) {
      return;
    }

    const row = actionBtn.closest(".connection-row");
    if (!row) {
      return;
    }

    const url = row.dataset.url;
    const action = actionBtn.dataset.action;
    const connection = state.connections.find((item) => item.url === url);

    if (!connection) {
      return;
    }

    if (action === "activate") {
      if (typeof globalThis.setActiveWebsocketConnection === "function") {
        globalThis.setActiveWebsocketConnection(url);
      }
      updateActiveUrl(url);
    }

    if (action === "remove" && !connection.locked) {
      state.connections = state.connections.filter((item) => item.url !== url);
      saveState();
      render();
    }
  }

  function handleFormSubmit(event) {
    event.preventDefault();
    const url = inputEl.value.trim();
    if (!url) {
      return;
    }

    if (state.connections.some((connection) => connection.url === url)) {
      inputEl.setCustomValidity("Connection already exists");
      inputEl.reportValidity();
      inputEl.setCustomValidity("");
      return;
    }

    state.connections.push({
      id: `user-${Date.now()}`,
      url,
      locked: false,
      label: url,
    });
    saveState();
    render();
    inputEl.value = "";
  }

  const initialConnection = globalThis.websocketConnection;
  if (initialConnection?.url) {
    state.statusByUrl.set(initialConnection.url, true);
    updateActiveUrl(initialConnection.url);
  }

  render();

  listEl.addEventListener("click", handleListClick);
  formEl.addEventListener("submit", handleFormSubmit);
  events?.addEventListener("connection-status", handleStatusEvent);

  return () => {
    listEl.removeEventListener("click", handleListClick);
    formEl.removeEventListener("submit", handleFormSubmit);
    events?.removeEventListener("connection-status", handleStatusEvent);
  };
}
