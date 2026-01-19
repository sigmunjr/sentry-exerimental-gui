import BaseTool from "./BaseTool.js";

export default class InterceptionTool extends BaseTool {
  constructor(core) {
    super("Interception", core);
    
    // Load persisted mode
    const raw = this.core.stateManager.get("interception.mode");
    let initialMode = null;
    if (raw === "target" || raw === "interceptor") {
        initialMode = raw;
    }
    
    this.state = {
        mode: initialMode
    };
    
    this.windowMode = this.core.stateManager.get("interception.windowMode") || "minimized";
    
    // Set initial global state if needed by renderers not yet fully refactored?
    // Renderers now listen to 'interception-mode-changed'. 
    // We should probably emit on init or activate? 
    // Ideally state is preserved. constructor doesn't emit. 
    // activate() will update UI which might imply emitting.
  }

  async activate(container) {
    await super.activate(container);
    const html = await this.loadHtml(new URL("../button_overlay/tools/interception_panel.html", import.meta.url).href);
    container.innerHTML = html;

    this.ui = {
        modeBtns: container.querySelectorAll("[data-interception-mode]"),
        label: container.querySelector("[data-interception-mode-label]"),
        light: container.querySelector("[data-interception-mode-light]"),
        clearTarget: container.querySelector("[data-clear-target]"),
        clearInterceptor: container.querySelector("[data-clear-interceptor]"),
        
        // Minimized
        restoreBtn: container.querySelector(".minimized-restore-btn"),
        dragHandle: container.querySelector(".minimized-move-btn"),
        panelNormal: container.querySelector(".panel-normal"),
        panelMinimized: container.querySelector(".panel-minimized")
    };
    
    this._bindUi();
    this._enableInputContext();
    
    // Emit current state on activation to ensure sync
    this._setMode(this.state.mode, false); 
    this._updateUi();
    
    // Listen for external changes (e.g. from TargetSelector clearing modes?)
    this.core.appEvents.addEventListener("target-selection-mode-changed", this._onExternalModeChange);

    // Initial Mode
    const savedMode = this.windowMode;
    this.windowMode = null;
    this.setMode(savedMode);
  }

  deactivate() {
    this._disableInputContext();
    this._unbindUi();
    this.core.appEvents.removeEventListener("target-selection-mode-changed", this._onExternalModeChange);
    // Persist windowMode
    super.deactivate();
  }

  // --- Logic ---

  _bindUi() {
      this.ui.modeBtns.forEach(btn => {
          btn.onclick = () => this._toggleMode(btn.dataset.interceptionMode);
      });
      this.ui.clearTarget.onclick = () => this._clearTarget();
      this.ui.clearInterceptor.onclick = () => this._clearInterceptor();
      
      if (this.ui.restoreBtn) this.ui.restoreBtn.onclick = () => this.setMode("normal");
  }
  
  _unbindUi() {
      // Buttons cleaned up by DOM removal usually
  }

  _enableInputContext() {
      if (this.core.inputMapping) {
          const ctx = "interception_panel.active";
          this.core.inputMapping.setContext(ctx, true);
          
          this.core.inputMapping.registerAction("interception_panel.action.select_mode.interceptor", () => this._toggleMode("interceptor"));
          this.core.inputMapping.registerAction("interception_panel.action.select_mode.target", () => this._toggleMode("target"));
      }
  }

  _disableInputContext() {
      if (this.core.inputMapping) {
          this.core.inputMapping.setContext("interception_panel.active", false);
      }
  }

  // --- Actions ---

  _setMode(mode, persist = true) {
      this.state.mode = mode;
      if (persist) {
          this.core.stateManager.set("interception.mode", mode);
      }
      
      this.core.appEvents.dispatchEvent(new CustomEvent("interception-mode-changed", {
          detail: { modeType: "interception", mode }
      }));
      
      this._updateUi();
  }
  
  _toggleMode(mode) {
      this._setMode(this.state.mode === mode ? null : mode);
  }

  setMode(mode) {
      if (this.windowMode === mode) return;
      this.windowMode = mode;
      
      const minimized = (mode === "minimized");
      
      // Toggle Panels
      if (this.ui.panelNormal) this.ui.panelNormal.style.display = minimized ? "none" : "";
      if (this.ui.panelMinimized) this.ui.panelMinimized.style.display = minimized ? "" : "none";
      
      // Update Window
      if (this.core.toolbarManager) {
          this.core.toolbarManager.setWindowMode(this.id, mode);
          
          // Update drag handle
          if (minimized && this.ui.dragHandle) {
              this.core.toolbarManager.enableDragging(this.id, this.ui.dragHandle);
          }
      }
      this.core.stateManager.set("interception.windowMode", mode);
  }
  
  _clearTarget() {
      this.core.connectionManager.send({ type: "ClearTarget" });
  }

  _clearInterceptor() {
      this.core.connectionManager.send({ type: "ClearInterceptor" });
  }

  _onExternalModeChange = () => {
      // If target selection mode activates, we might want to clear interception mode?
      // Original logic: "persistMode(null); applyModeToUi(null);"
      this._setMode(null, true);
  }

  // --- UI ---
  
  _updateUi() {
      const { mode } = this.state;
      
      this.ui.modeBtns.forEach(btn => {
         if (btn.dataset.interceptionMode === mode) btn.classList.add("is-active");
         else btn.classList.remove("is-active");
      });
      
      if (this.ui.light) {
          this.ui.light.className = "interception-status-light";
          if (mode) this.ui.light.classList.add(`is-${mode}`);
          else this.ui.light.classList.add("is-off");
      }
      
      if (this.ui.label) {
          if (mode === "target") this.ui.label.textContent = "Select Target";
          else if (mode === "interceptor") this.ui.label.textContent = "Select Interceptor";
          else this.ui.label.textContent = "Off";
      }
  }
}
