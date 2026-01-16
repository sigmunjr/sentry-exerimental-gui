import BaseTool from "./BaseTool.js";

export default class BagManagerTool extends BaseTool {
  constructor(core) {
    super("Bag Manager", core);
    this.status = "Idle";
  }

  async activate(container) {
    await super.activate(container);
    const html = await this.loadHtml(new URL("../button_overlay/tools/bag_manager.html", import.meta.url).href);
    container.innerHTML = html;

    this.ui = {
        startBtns: container.querySelectorAll("[data-start-bag]"),
        stopBtns: container.querySelectorAll("[data-stop-bag]"),
        status: container.querySelector(".bag-status") // Generic select
    };

    this._bindUi();
    this._updateStatus();
    
    // We ideally should listen for some confirmation from backend if logging started
    // Unclear if current backend sends a "LoggingStatus". 
    // Legacy implementation didn't listen, just fired and forgot.
  }

  deactivate() {
    this._unbindUi();
    super.deactivate();
  }

  // --- Logic ---

  _bindUi() {
      this.ui.startBtns.forEach(btn => btn.onclick = () => this._send(true));
      this.ui.stopBtns.forEach(btn => btn.onclick = () => this._send(false));
  }

  _unbindUi() {
      // DOM cleanup handles listeners usually
  }

  _send(logging) {
      if (this.core.connectionManager.send({
          type: "Logging",
          logging: logging
      })) {
          this.status = logging ? "Logging Started (requested)" : "Logging Stopped (requested)";
          this._updateStatus();
      } else {
          this.status = "Failed to send (no connection)";
          this._updateStatus();
      }
  }
  
  _updateStatus() {
      // Note: HTML structure has <p class="tool-note bag-status">Status</p>
      // if we want to preserve that and just change text?
      if (this.ui.status) {
          this.ui.status.textContent = this.status;
      }
  }
}
