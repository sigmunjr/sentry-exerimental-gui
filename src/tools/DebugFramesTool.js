import BaseTool from "./BaseTool.js";

export default class DebugFramesTool extends BaseTool {
  constructor(core) {
    super("Debug Frames", core);
    this.renderer = this.core.debugFrameRenderer;
  }

  async activate(container) {
    await super.activate(container);
    const html = await this.loadHtml(new URL("../button_overlay/tools/debug_frames.html", import.meta.url).href);
    container.innerHTML = html;

    this.ui = {
        enable: container.querySelector("[data-debug-frames-enabled]"),
        list: container.querySelector("[data-debug-frame-list]"),
        status: container.querySelector("[data-debug-frame-status]"),
        empty: container.querySelector("[data-debug-frame-empty]")
    };
    
    // Bind toggle
    this.ui.enable.addEventListener("change", this._onToggleEnable);
    
    // Sync UI with initial state
    const state = this.renderer.getState ? this.renderer.getState() : {frames:[], enabled: false};
    this.ui.enable.checked = state.enabled;
    this._renderList(state);
    this._updateStatus(state);
    
    // Listen for updates from Renderer (dispatched via appEvents "debug-frames" as per original logic?)
    // Actually the renderer dispatches "debug-frames" to appEvents.
    // Wait, let's double check DebugFrameRendering.
    // It calls `this.events.dispatchEvent(new CustomEvent("debug-frames", ...));`
    this.core.appEvents.addEventListener("debug-frames", this._onDebugUpdate);
  }

  deactivate() {
    this.core.appEvents.removeEventListener("debug-frames", this._onDebugUpdate);
    // UI elements removed via container clear
    super.deactivate();
  }

  // --- Handlers ---

  _onToggleEnable = () => {
      this.renderer.setEnabled(this.ui.enable.checked);
  }

  _onDebugUpdate = (e) => {
      // Event might contain state or we fetch it?
      const state = e.detail || this.renderer.getState();
      this.ui.enable.checked = state.enabled;
      this._renderList(state);
      this._updateStatus(state);
  }

  // --- Rendering ---
  
  _renderList(state) {
      if (!this.ui.list) return;
      this.ui.list.innerHTML = "";
      
      const frames = state.frames || [];
      if (frames.length === 0) {
          if (this.ui.empty) this.ui.empty.style.display = "block";
          return;
      }
      
      if (this.ui.empty) this.ui.empty.style.display = "none";
      
      const frag = document.createDocumentFragment();
      frames.forEach(frame => {
          const item = document.createElement("li");
          item.className = "debug-frame-row";
          
          const label = document.createElement("label");
          label.className = "debug-frame-row-toggle";
          if (!state.enabled) label.classList.add("is-disabled");
          
          const chk = document.createElement("input");
          chk.type = "checkbox";
          chk.checked = !!frame.visible;
          chk.disabled = !state.enabled;
          chk.onclick = () => this.renderer.setFrameVisibility(frame.id, chk.checked);
          
          const span = document.createElement("span");
          span.className = "debug-frame-row-label";
          span.textContent = frame.id;
          
          label.appendChild(chk);
          label.appendChild(span);
          item.appendChild(label);
          frag.appendChild(item);
      });
      this.ui.list.appendChild(frag);
  }
  
  _updateStatus(state) {
      if (!this.ui.status) return;
      if (!state.enabled) this.ui.status.textContent = "Debug frames are disabled.";
      else if (!state.listening) this.ui.status.textContent = "Waiting for connection...";
      else if (!state.frames || state.frames.length === 0) this.ui.status.textContent = "Listening for debug frames...";
      else this.ui.status.textContent = `${state.frames.length} debug frame(s) available.`;
  }
}
