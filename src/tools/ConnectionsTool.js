import BaseTool from "./BaseTool.js";

const STORAGE_KEY = "sentry.extraConnections";

export default class ConnectionsTool extends BaseTool {
  constructor(core) {
    super("Connections", core);
    this.state = {
      connections: [],
      statusByUrl: new Map(),
    };
  }

  init() {
    this.state.connections = this._buildInitialConnections();
    
    // Subscribe to connection status changes from the manager
    // Note: StateManager might update 'connection.status'
    this.core.stateManager.subscribe("connection.status", (status) => {
      this._handleStatusChange(status);
    });

    const currentUrl = this.core.stateManager.get("connection.activeUrl");
    if (currentUrl) {
      this.state.statusByUrl.set(currentUrl, true);
    }
  }

  async activate(container) {
    await super.activate(container);
    
    // Load the HTML template
    // We assume the file is served from the same origin
    const template = await this.loadHtml("../src/button_overlay/tools/connections.html");
    container.innerHTML = template;

    this.listEl = container.querySelector("[data-connection-list]");
    this.formEl = container.querySelector("[data-connection-form]");
    this.inputEl = this.formEl?.querySelector("input[name='connection-url']");

    if (!this.listEl || !this.formEl || !this.inputEl) {
      console.error("Connections panel missing elements");
      return;
    }

    this._bindEvents();
    this.renderFromState();
  }

  deactivate() {
    super.deactivate();
    // Event listeners on DOM are removed when DOM is cleared in super.deactivate() 
    // but explicit cleanups if any should go here.
    this.listEl = null;
    this.formEl = null;
    this.inputEl = null;
  }

  // --- Logic ---

  _buildInitialConnections() {
    const defaultUrl = "ws://localhost:8765";
    const stored = this._loadStoredConnections().filter(c => c.url !== defaultUrl);
    
    return [
      { id: "default", url: defaultUrl, locked: true, label: "Default" },
      ...stored.map((c, i) => ({
        id: c.id || `stored-${i}`,
        url: c.url,
        locked: !!c.locked,
        label: c.label || c.url
      }))
    ];
  }

  _loadStoredConnections() {
    // We could use StateManager for this, but for now we'll stick to direct local storage 
    // or migrate it to StateManager. User request: "state should be store to LocalStorage"
    // Let's rely on the old key for compatibility for now.
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(i => typeof i?.url === "string");
    } catch {
      return [];
    }
  }

  _saveConnections() {
    try {
      const serialisable = this.state.connections
        .filter(c => !c.locked)
        .map(({url, label}) => ({url, label: label ?? null}));
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(serialisable));
    } catch (e) {
      console.warn("Failed to save connections", e);
    }
  }

  _handleStatusChange(status) {
    if (!status) return;
    const { connected, url } = status;
    this.state.statusByUrl.set(url, !!connected);
    this.renderFromState();
  }

  _bindEvents() {
    this.listEl.addEventListener("click", (e) => this._handleListClick(e));
    this.formEl.addEventListener("submit", (e) => this._handleFormSubmit(e));
  }

  _handleListClick(event) {
    const actionBtn = event.target.closest("[data-action]");
    if (!actionBtn) return;

    const row = actionBtn.closest(".connection-row");
    if (!row) return;

    const url = row.dataset.url;
    const action = actionBtn.dataset.action;
    const conn = this.state.connections.find(c => c.url === url);
    if (!conn) return;

    if (action === "activate") {
      this.core.connectionManager.connect(url);
    } else if (action === "remove" && !conn.locked) {
      this.state.connections = this.state.connections.filter(c => c.url !== url);
      this._saveConnections();
      this.renderFromState();
    }
  }

  _handleFormSubmit(event) {
    event.preventDefault();
    const url = this.inputEl.value.trim();
    if (!url) return;

    if (this.state.connections.some(c => c.url === url)) {
      alert("Connection already exists"); // Simple alert for now
      return;
    }

    this.state.connections.push({
      id: `user-${Date.now()}`,
      url,
      locked: false,
      label: url
    });
    this._saveConnections();
    this.renderFromState();
    this.inputEl.value = "";
  }

  renderFromState() {
    if (!this.listEl) return;
    const activeUrl = this.core.stateManager.get("connection.activeUrl");
    
    this.listEl.innerHTML = "";
    const fragment = document.createDocumentFragment();

    this.state.connections.forEach(conn => {
      // Reuse DOM creation logic from original, adapted slightly or simplified
      const row = document.createElement("div");
      row.className = "connection-row";
      row.dataset.url = conn.url;
      if (conn.url === activeUrl) row.classList.add("active");

      const info = document.createElement("div");
      info.className = "connection-info";
      info.innerHTML = `<div class="connection-url">${conn.label || conn.url}</div>
                        <div class="connection-subtext">${conn.url}</div>`;

      const meta = document.createElement("div");
      meta.className = "connection-meta";
      if (conn.locked) meta.innerHTML += `<span class="connection-badge">Locked</span>`;
      
      const isConnected = this.state.statusByUrl.get(conn.url);
      meta.innerHTML += `<span class="connection-status">${isConnected ? "Connected" : "Disconnected"}</span>`;

      const actions = document.createElement("div");
      actions.className = "connection-actions";
      
      if (conn.url === activeUrl) {
         actions.innerHTML = `<span class="connection-badge primary">Active</span>`;
      } else {
         actions.innerHTML = `<button type="button" class="connection-btn" data-action="activate">Activate</button>`;
      }
      
      if (!conn.locked) {
         actions.innerHTML += `<button type="button" class="connection-btn subtle" data-action="remove">Remove</button>`;
      }

      row.appendChild(info);
      row.appendChild(meta);
      row.appendChild(actions);
      fragment.appendChild(row);
    });

    this.listEl.appendChild(fragment);
  }
}
