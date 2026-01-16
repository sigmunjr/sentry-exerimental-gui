import BaseTool from "./BaseTool.js";

function formatTimestamp(date) {
  if (!date) return "—";
  return date.toLocaleTimeString();
}

export default class SystemMonitorTool extends BaseTool {
  constructor(core) {
    super("System Monitor", core);
  }

  async activate(container) {
    await super.activate(container);
    // Reuse existing HTML
    const html = await this.loadHtml(new URL("../button_overlay/tools/system_monitor.html", import.meta.url).href);
    container.innerHTML = html;

    this.statusEl = container.querySelector("#track-panel-status");
    this.lastUpdateEl = container.querySelector("#track-panel-last-update");
    this.countEl = container.querySelector("#track-panel-count");

    // Initialize state display
    const connState = this.core.stateManager.get("connection.status");
    this._updateStatus(connState);

    // Subscribe
    // We can listen to connection status changes via StateManager
    // And tracker state via AppEvents (dispatched by TrackRendering)
    // OR we can subscribe heavily to ConnectionManager directly if we want raw latency?
    // Let's stick to the event bus style for tracker state since it's processed.
    
    this.core.appEvents.addEventListener("connection-status", this._onConnectionStatus);
    this.core.appEvents.addEventListener("tracker-state", this._onTrackerState);

    // Also state manager for direct connection updates if appEvents lags or isn't firing on init
    this._unsubStatus = this.core.stateManager.subscribe("connection.status", (s) => this._updateStatus(s));
  }
  
  deactivate() {
    this.core.appEvents.removeEventListener("connection-status", this._onConnectionStatus);
    this.core.appEvents.removeEventListener("tracker-state", this._onTrackerState);
    if(this._unsubStatus) this._unsubStatus();
    super.deactivate();
  }

  // --- Handlers ---
  _onConnectionStatus = (e) => this._updateStatus(e.detail);
  
  _updateStatus(detail) {
      if(!this.statusEl) return;
      if (detail?.connected) {
         this.statusEl.textContent = detail.url ? `Connected (${detail.url})` : "Connected";
      } else {
         this.statusEl.textContent = "Disconnected";
      }
  }

  _onTrackerState = (e) => {
      if(!this.countEl) return;
      const detail = e.detail || {};
      if (typeof detail.trackCount === "number") {
          this.countEl.textContent = String(detail.trackCount);
      }
      this.lastUpdateEl.textContent = formatTimestamp(new Date());
  }
}
