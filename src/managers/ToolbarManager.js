import BaseTool from "../tools/BaseTool.js";

const DEFAULT_CONTAINER_ID = "gui";
const WINDOW_LAYER_CLASS = "toolbar-window-layer";
const WINDOW_BASE_Z_INDEX = 3000;

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function ensureWindowLayer() {
  let layer = document.querySelector(`.${WINDOW_LAYER_CLASS}`);
  if (!layer) {
    layer = document.createElement("div");
    layer.className = WINDOW_LAYER_CLASS;
    document.body.appendChild(layer);
  }
  return layer;
}

export default class ToolbarManager {
  constructor(core, containerId = DEFAULT_CONTAINER_ID) {
    this.core = core;
    this.host = document.getElementById(containerId);
    if (!this.host) throw new Error(`Toolbar container #${containerId} not found`);

    this.toolbarEl = document.createElement("div");
    this.toolbarEl.className = "toolbar";
    this.host.appendChild(this.toolbarEl);

    this.windowLayer = ensureWindowLayer();
    this._tools = new Map(); // id -> { toolInstance, config, window... }
    this._zIndexCursor = WINDOW_BASE_Z_INDEX;
    this._windowCascadeOffset = 0;
  }

  /**
   * Register a tool instance.
   * @param {BaseTool} toolInstance
   * @param {string} iconSvg
   * @param {Object} options
   */
  register(toolInstance, iconSvg, options = {}) {
    if (!(toolInstance instanceof BaseTool)) {
      throw new Error("Tool must be an instance of BaseTool");
    }
    const id = toolInstance.id;
    if (this._tools.has(id)) {
      throw new Error(`Tool ${id} already registered`);
    }

    const button = document.createElement("button");
    button.className = "toolbar-button";
    button.title = id;

    if (iconSvg) {
      const icon = document.createElement("span");
      icon.className = "toolbar-icon";
      icon.innerHTML = iconSvg;
      button.appendChild(icon);
    }

    const config = {
      id,
      instance: toolInstance,
      button,
      options,
      isOpen: false,
      isMinimized: !!options.minimized,
      window: null
    };

    button.addEventListener("click", () => this.toggle(id));
    this.toolbarEl.appendChild(button);
    this._tools.set(id, config);
    return id;
  }

  /**
   * Initialize all registered tools.
   */
  init() {
    this._tools.forEach((config) => {
      try {
        config.instance.init();
      } catch (e) {
        console.error(`Failed to init tool ${config.id}`, e);
      }
    });
  }

  async activate(id) {
    const config = this._tools.get(id);
    if (!config) return;

    if (!config.window) {
      config.window = this._createWindow(config);
    }

    if (!config.isOpen) {
      this._showWindow(config);
      try {
        await config.instance.activate(config.window.contentEl);
      } catch (e) {
        config.window.contentEl.innerHTML = `<pre style="color:red">${e.message}</pre>`;
        console.error(e);
      }
    } else {
      this._bringToFront(config.window.windowEl);
    }
  }

  close(id) {
    const config = this._tools.get(id);
    if (!config || !config.isOpen) return;

    config.instance.deactivate();
    
    if (config.window) {
      config.window.windowEl.classList.remove("open");
      config.window.windowEl.style.display = "none";
    }
    config.isOpen = false;
    this._updateButtonStates();
  }

  async toggle(id) {
    const config = this._tools.get(id);
    if (!config) return;
    if (config.isOpen) {
      this.close(id);
    } else {
      await this.activate(id);
    }
  }


  setWindowMode(id, mode) {
    const config = this._tools.get(id);
    if (!config || !config.window) return;
    
    config.isMinimized = (mode === 'minimized');
    
    if (mode === 'minimized') {
      config.window.windowEl.classList.add('minimized');
      config.window.headerEl.style.display = 'none';
      // If the tool provides its own drag handle, it should register it via enableDragging
    } else {
      config.window.windowEl.classList.remove('minimized');
      config.window.headerEl.style.display = '';
    }
  }

  enableDragging(id, handleElement) {
    const config = this._tools.get(id);
    if (!config || !config.window) return;
    this._enableDragging(config.window.windowEl, handleElement);
  }


  _createWindow(config) {
    const windowEl = document.createElement("div");
    windowEl.className = "tool-window";
    windowEl.dataset.toolId = config.id;

    const headerEl = document.createElement("div");
    headerEl.className = "tool-window-header";

    const titleEl = document.createElement("span");
    titleEl.className = "tool-window-title";
    titleEl.textContent = config.options.title || config.id;

    const controlsEl = document.createElement("div");
    controlsEl.className = "tool-window-controls";

    const closeButton = document.createElement("button");
    closeButton.className = "tool-window-close";
    closeButton.innerHTML = "&times;";
    closeButton.onclick = (e) => { e.stopPropagation(); this.close(config.id); };

    // Minimize button?
    if (config.options.minimized) {
       const minBtn = document.createElement("button");
       minBtn.className = "tool-window-minimize";
       minBtn.innerHTML = "−"; 
       minBtn.title = "Minimize";
       minBtn.onclick = (e) => {
           e.stopPropagation();
           if (config.instance.setMode) config.instance.setMode('minimized');
       };
       controlsEl.appendChild(minBtn);
    }

    controlsEl.appendChild(closeButton);
    headerEl.appendChild(titleEl);
    headerEl.appendChild(controlsEl);

    const contentEl = document.createElement("div");
    contentEl.className = "tool-window-content";

    windowEl.appendChild(headerEl);
    windowEl.appendChild(contentEl);

    this.windowLayer.appendChild(windowEl);
    this._enableDragging(windowEl, headerEl);
    
    // Bring to front on click
    windowEl.addEventListener("pointerdown", () => this._bringToFront(windowEl));

    return { windowEl, headerEl, contentEl, hasBeenPositioned: false };
  }

  _showWindow(config) {
    const w = config.window;
    if (!w.windowEl.isConnected) this.windowLayer.appendChild(w.windowEl);
    w.windowEl.style.display = "flex";
    w.windowEl.classList.add("open");
    
    if (!w.hasBeenPositioned) {
      this._positionWindow(w.windowEl, config);
      w.hasBeenPositioned = true;
    }
    this._bringToFront(w.windowEl);
    config.isOpen = true;
    this._updateButtonStates();
  }

  _positionWindow(windowEl, config) {
    if (config.options.default_pos) {
      windowEl.style.cssText += ";" + config.options.default_pos;
      return;
    }
    // Default cascading
    const hostRect = this.host.getBoundingClientRect();
    const offset = (this._windowCascadeOffset % 6) * 24;
    this._windowCascadeOffset++;

    const baseTop = 96 + offset;
    const baseLeft = hostRect.right + 24 + offset;
    windowEl.style.top = Math.max(16, baseTop) + "px";
    windowEl.style.left = Math.max(16, baseLeft) + "px";
  }

  _enableDragging(windowEl, handleEl) {
    let dragging = false;
    let offsetX = 0; 
    let offsetY = 0;
    
    handleEl.onpointerdown = (e) => {
        if (e.target.closest("button")) return;
        this._bringToFront(windowEl);
        const rect = windowEl.getBoundingClientRect();
        
        // Convert to absolute styling if not already
        windowEl.style.left = rect.left + "px";
        windowEl.style.top = rect.top + "px";
        windowEl.style.right = "auto";
        windowEl.style.bottom = "auto";

        offsetX = e.clientX - rect.left;
        offsetY = e.clientY - rect.top;
        dragging = true;
        handleEl.setPointerCapture(e.pointerId);
    };

    handleEl.onpointermove = (e) => {
        if (!dragging) return;
        const x = e.clientX - offsetX;
        const y = e.clientY - offsetY;
        windowEl.style.left = x + "px";
        windowEl.style.top = y + "px";
    };

    handleEl.onpointerup = (e) => {
        dragging = false;
        handleEl.releasePointerCapture(e.pointerId);
    };
  }

  _bringToFront(windowEl) {
    this._zIndexCursor++;
    windowEl.style.zIndex = this._zIndexCursor;
  }

  _updateButtonStates() {
    this._tools.forEach(config => {
      if (config.isOpen) config.button.classList.add("active");
      else config.button.classList.remove("active");
    });
  }
}
