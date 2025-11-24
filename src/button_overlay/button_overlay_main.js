const DEFAULT_CONTAINER_ID = "gui";
const WINDOW_LAYER_CLASS = "toolbar-window-layer";
const WINDOW_BASE_Z_INDEX = 3_000;

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function toAbsoluteUrl(relativePath) {
  if (!relativePath) {
    return null;
  }
  return new URL(relativePath, import.meta.url).toString();
}

async function loadHtml(path) {
  if (!path) {
    return "";
  }
  const response = await fetch(path);
  if (!response.ok) {
    throw new Error(`Failed to load overlay content from ${path}`);
  }
  return response.text();
}

async function loadToolModule(path, context) {
  if (!path) {
    return null;
  }
  const module = await import(/* @vite-ignore */ path);
  if (module && typeof module.default === "function") {
    return module.default(context);
  }
  return null;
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

export default class Toolbar {
  /**
   * Renders the dock of toolbar buttons and manages floating tool windows backed by HTML+JS modules.
   */
  constructor(containerId = DEFAULT_CONTAINER_ID) {
    const host = document.getElementById(containerId);
    if (!host) {
      throw new Error(`Toolbar container #${containerId} not found`);
    }

    this.host = host;
    this.toolbarEl = document.createElement("div");
    this.toolbarEl.className = "toolbar";

    this.host.appendChild(this.toolbarEl);

    this.windowLayer = ensureWindowLayer();
    this._tools = new Map();
    this._zIndexCursor = WINDOW_BASE_Z_INDEX;
    this._windowCascadeOffset = 0;
  }

  /**
   * Registers a new button and associates it with lazy-loaded HTML and JS modules.
   */
  register(buttonText, buttonSvg, htmlPath, jsPath, options = {}) {
    const toolId = buttonText.toLowerCase().replace(/\s+/g, "-");
    if (this._tools.has(toolId)) {
      throw new Error(`Tool ${toolId} already registered`);
    }

    const button = document.createElement("button");
    button.className = "toolbar-button";
    button.type = "button";
    button.title = buttonText;
    button.setAttribute("aria-label", buttonText);

    if (buttonSvg) {
      const icon = document.createElement("span");
      icon.className = "toolbar-icon";
      icon.innerHTML = buttonSvg;
      button.appendChild(icon);
    }

    const toolConfig = {
      id: toolId,
      button,
      title: buttonText,
      htmlPath: toAbsoluteUrl(htmlPath),
      jsPath: toAbsoluteUrl(jsPath),
      options,
      isMinimized: !!options.minimized,
      cleanup: null,
      isOpen: false,
      window: null,
    };

    button.addEventListener("click", () => {
      void this.toggle(toolId);
    });

    this.toolbarEl.appendChild(button);
    this._tools.set(toolId, toolConfig);
    return toolId;
  }

  async activate(toolId) {
    await this.open(toolId);
  }

  async open(toolId) {
    const tool = this._tools.get(toolId);
    if (!tool) {
      throw new Error(`Tool ${toolId} is not registered`);
    }

    if (!tool.window) {
      tool.window = this._createWindow(tool);
    }

    if (!tool.isOpen) {
      this._showWindow(tool);
      await this._loadTool(tool);
    } else {
      this._bringToFront(tool.window.windowEl);
    }
  }

  async toggle(toolId) {
    const tool = this._tools.get(toolId);
    if (!tool) {
      throw new Error(`Tool ${toolId} is not registered`);
    }

    if (tool.isOpen) {
      this.close(toolId);
      return;
    }

    await this.open(toolId);
  }

  close(toolId) {
    const tool = this._tools.get(toolId);
    if (!tool || !tool.isOpen) {
      return;
    }

    if (typeof tool.cleanup === "function") {
      try {
        tool.cleanup();
      } catch (error) {
        // eslint-disable-next-line no-console
        console.error(error);
      }
      tool.cleanup = null;
    }

    if (tool.window?.contentEl) {
      tool.window.contentEl.innerHTML = "";
    }

    if (tool.window?.windowEl) {
      tool.window.windowEl.classList.remove("open");
      tool.window.windowEl.style.display = "none";
    }

    tool.isOpen = false;
    this._updateButtonStates();
  }

  minimize(toolId) {
    const tool = this._tools.get(toolId);
    if (!tool) return;
    tool.isMinimized = true;
    if (tool.isOpen) {
      this._updateMinimizedState(tool);
    }
  }

  restore(toolId) {
    const tool = this._tools.get(toolId);
    if (!tool) return;
    tool.isMinimized = false;
    if (tool.isOpen) {
      this._updateMinimizedState(tool);
    }
  }

  _updateMinimizedState(tool) {
    const {windowEl, contentEl, headerEl} = tool.window;
    if (tool.isMinimized) {
      windowEl.classList.add("minimized");
      headerEl.style.display = "none";
    } else {
      windowEl.classList.remove("minimized");
      headerEl.style.display = "flex";
    }

    const normalPanel = contentEl.querySelector(".panel-normal");
    const minimizedPanel = contentEl.querySelector(".panel-minimized");

    if (tool.isMinimized) {
      if (normalPanel) normalPanel.style.display = "none";
      if (minimizedPanel) {
        minimizedPanel.style.display = "flex";
        const moveBtn = minimizedPanel.querySelector(".minimized-move-btn");
        if (moveBtn) {
          this._enableDragging(windowEl, moveBtn);
        }
      }
    } else {
      if (normalPanel) normalPanel.style.display = "block";
      if (minimizedPanel) minimizedPanel.style.display = "none";
    }
  }

  _showWindow(tool) {
    const {windowEl} = tool.window;
    if (!windowEl.isConnected) {
      this.windowLayer.appendChild(windowEl);
    }

    windowEl.style.display = "flex";
    this._updateMinimizedState(tool);
    if (!tool.window.hasBeenPositioned) {
      this._positionWindow(windowEl, tool);
      tool.window.hasBeenPositioned = true;
    }
    windowEl.classList.add("open");
    tool.isOpen = true;
    this._bringToFront(windowEl);
    this._updateButtonStates();
  }

  async _loadTool(tool) {
    // Fetch the HTML fragment and module for the tool window, wiring a cleanup hook when provided.
    if (!tool.window?.contentEl) {
      return;
    }

    const {contentEl} = tool.window;
    try {
      if (typeof tool.cleanup === "function") {
        tool.cleanup();
        tool.cleanup = null;
      }

      const html = await loadHtml(tool.htmlPath);
      contentEl.innerHTML = html;
      this._updateMinimizedState(tool);
      const cleanup = await loadToolModule(tool.jsPath, contentEl);
      if (typeof cleanup === "function") {
        tool.cleanup = cleanup;
      }

      // Wire up internal minimize/restore buttons if they exist in the loaded HTML
      const restoreBtn = contentEl.querySelector(".minimized-restore-btn");
      if (restoreBtn) {
        restoreBtn.addEventListener("click", () => this.restore(tool.id));
      }
    } catch (error) {
      contentEl.innerHTML = `<pre class="toolbar-error">${error.message}</pre>`;
      // eslint-disable-next-line no-console
      console.error(error);
    }
  }

  _createWindow(tool) {
    const windowEl = document.createElement("div");
    windowEl.className = "tool-window";
    windowEl.dataset.toolId = tool.id;

    const headerEl = document.createElement("div");
    headerEl.className = "tool-window-header";

    const titleEl = document.createElement("span");
    titleEl.className = "tool-window-title";
    titleEl.textContent = tool.title || tool.id;

    const controlsEl = document.createElement("div");
    controlsEl.className = "tool-window-controls";

    const closeButton = document.createElement("button");
    closeButton.type = "button";
    closeButton.className = "tool-window-close";
    closeButton.setAttribute("aria-label", "Close");
    closeButton.setAttribute("data-no-drag", "");
    closeButton.innerHTML = "&times;";

    closeButton.addEventListener("click", (event) => {
      event.stopPropagation();
      this.close(tool.id);
    });

    if (tool.options?.minimized) {
      const minimizeButton = document.createElement("button");
      minimizeButton.type = "button";
      minimizeButton.className = "tool-window-minimize";
      minimizeButton.setAttribute("aria-label", "Minimize");
      minimizeButton.setAttribute("data-no-drag", "");
      // Simple dash icon
      minimizeButton.innerHTML = `<svg width="10" height="2" viewBox="0 0 10 2"><rect width="10" height="2" fill="currentColor"/></svg>`;
      
      minimizeButton.addEventListener("click", (event) => {
        event.stopPropagation();
        this.minimize(tool.id);
      });
      controlsEl.appendChild(minimizeButton);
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

    windowEl.style.display = "none";

    windowEl.addEventListener("pointerdown", () => {
      this._bringToFront(windowEl);
    });

    return {
      windowEl,
      contentEl,
      headerEl,
      hasBeenPositioned: false,
    };
  }

  _bringToFront(windowEl) {
    this._zIndexCursor += 1;
    windowEl.style.zIndex = String(this._zIndexCursor);
  }

  _enableDragging(windowEl, handleEl) {
    let dragging = false;
    let pointerId = null;
    let offsetX = 0;
    let offsetY = 0;

    let windowWidth = 0;
    let windowHeight = 0;

    const onPointerMove = (event) => {
      if (!dragging || pointerId !== event.pointerId) {
        return;
      }

      const left = event.clientX - offsetX;
      const top = event.clientY - offsetY;
      const minLeft = 16;
      const minTop = 16;
      const maxLeft = Math.max(minLeft, window.innerWidth - windowWidth - 16);
      const maxTop = Math.max(minTop, window.innerHeight - windowHeight - 16);
      windowEl.style.left = `${clamp(left, minLeft, maxLeft)}px`;
      windowEl.style.top = `${clamp(top, minTop, maxTop)}px`;
    };

    const endDrag = (event) => {
      if (!dragging || pointerId !== event.pointerId) {
        return;
      }
      dragging = false;
      if (typeof handleEl.hasPointerCapture !== "function" || handleEl.hasPointerCapture(pointerId)) {
        handleEl.releasePointerCapture(pointerId);
      }
      pointerId = null;
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", endDrag);
      window.removeEventListener("pointercancel", endDrag);
    };

    handleEl.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) {
        return;
      }

      if (event.target?.closest("[data-no-drag]")) {
        return;
      }

      this._bringToFront(windowEl);

      const rect = windowEl.getBoundingClientRect();

      // Lock in the current position as top/left before clearing bottom/right
      windowEl.style.top = `${rect.top}px`;
      windowEl.style.left = `${rect.left}px`;
      windowEl.style.bottom = "auto";
      windowEl.style.right = "auto";

      offsetX = event.clientX - rect.left;
      offsetY = event.clientY - rect.top;
      windowWidth = rect.width;
      windowHeight = rect.height;
      dragging = true;
      pointerId = event.pointerId;
      handleEl.setPointerCapture(pointerId);
      event.preventDefault();

      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", endDrag);
      window.addEventListener("pointercancel", endDrag);
    });
  }

  _positionWindow(windowEl, tool) {
    if (tool?.options?.default_pos && typeof tool.options.default_pos === "string") {
      // Append the user-provided CSS string.
      // We use a semicolon to ensure we don't break existing inline styles.
      windowEl.style.cssText += ";" + tool.options.default_pos;
      return;
    }

    const hostRect = this.host.getBoundingClientRect();
    const offset = (this._windowCascadeOffset % 6) * 24;
    this._windowCascadeOffset += 1;

    const baseTop = 96 + offset;
    const baseLeft = hostRect.right + 24 + offset;
    const width = windowEl.offsetWidth || 320;
    const height = windowEl.offsetHeight || 240;
    const minLeft = 16;
    const minTop = 16;
    const maxLeft = Math.max(minLeft, window.innerWidth - width - 16);
    const maxTop = Math.max(minTop, window.innerHeight - height - 16);

    windowEl.style.top = `${clamp(baseTop, minTop, maxTop)}px`;
    windowEl.style.left = `${clamp(baseLeft, minLeft, maxLeft)}px`;
  }

  _updateButtonStates() {
    this._tools.forEach((tool) => {
      if (tool.isOpen) {
        tool.button.classList.add("active");
      } else {
        tool.button.classList.remove("active");
      }
    });
  }
}
