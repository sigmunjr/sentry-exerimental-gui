import BaseTool from "./BaseTool.js";

/**
 * Adapter for legacy tools (HTML file + JS function).
 */
export default class RawHtmlTool extends BaseTool {
  /**
   * @param {string} id 
   * @param {Object} core 
   * @param {string} htmlPath - Path relative to this module 
   * @param {string} jsPath - Path relative to this module
   * @param {Object} options 
   */
  constructor(id, core, htmlPath, jsPath, options = {}) {
    super(id, core);
    this.htmlPath = htmlPath;
    this.jsPath = jsPath;
    this.options = options;
    this._cleanup = null;
  }

  setMode(mode) {
    // Legacy tools might not support modes, or we could hack it via DOM
    console.log(`[LegacyToolWrapper] ${this.id} mode: ${mode}`);
    // If we wanted, we could dispatch an event to the container
  }

  async activate(container) {
    this.element = container;
    this.active = true;

    try {
      if (this.htmlPath) {
        // Resolve path relative to this file? 
        // We might need to handle absolute URLs or resolve via Vite's mechanics if possible.
        // For now, assume paths passed are usable by fetch/import relative to where we are executing.
        // If passing URLs from main.js, we might need new URL(path, import.meta.url).
        
        const html = await this.loadHtml(this.htmlPath);
        container.innerHTML = html;
      }

      if (this.jsPath) {
        // Vite handling: we might need /* @vite-ignore */ if variable paths are used
        const module = await import(/* @vite-ignore */ this.jsPath);
        if (module && typeof module.default === "function") {
          this._cleanup = module.default(container);
        }
      }
      
      this.onActivated();
    } catch (e) {
      console.error(`Failed to activate legacy tool ${this.id}`, e);
      container.innerHTML = `<div class="error">Failed to load tool: ${e.message}</div>`;
    }
  }

  deactivate() {
    if (typeof this._cleanup === "function") {
      try {
        this._cleanup();
      } catch (e) {
        console.error(`Cleanup failed for ${this.id}`, e);
      }
    }
    this._cleanup = null;
    super.deactivate();
  }
}
