/**
 * Base class for all Toolbar Tools.
 */
export default class BaseTool {
  /**
   * @param {string} id - Unique ID for the tool
   * @param {Object} core - Reference to AppCore (access to managers)
   */
  constructor(id, core) {
    if (!id) throw new Error("Tool must have an ID");
    this.id = id;
    this.core = core;
    this.element = null; // The container element in the DOM
    this.active = false;
  }

  /**
   * Called on application startup.
   * Use this for background tasks or one-time setup.
   */
  init() {
    // Optional override
  }

  /**
   * Called when the tool is opened/activated.
   * @param {HTMLElement} container - The DOM element to render into.
   */
  async activate(container) {
    this.element = container;
    this.active = true;
    await this.render(container);
    this.onActivated();
  }

  /**
   * Called when the tool is closed.
   */
  deactivate() {
    this.active = false;
    this.onDeactivated();
    if (this.element) {
      this.element.innerHTML = ""; // Cleanup DOM
      this.element = null;
    }
  }

  /**
   * Subclasses should implement this to render their UI.
   * @param {HTMLElement} container
   */
  async render(container) {
    container.textContent = `Tool ${this.id} active`;
  }

  /**
   * Optional: Logic after rendering
   */
  onActivated() {}

  /**
   * Optional: Cleanup logic
   */
  onDeactivated() {}

  /**
   * Handle mode change (small/large).
   * @param {string} mode - 'small' | 'large'
   */
  setMode(mode) {
    console.log(`[${this.id}] switched to mode: ${mode}`);
  }

  // --- Helpers ---

  async loadHtml(path) {
    const response = await fetch(path);
    if (!response.ok) throw new Error(`Failed to load template ${path}`);
    return await response.text();
  }
}
