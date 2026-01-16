import BaseTool from "./BaseTool.js";
import { missionIconUrlWithFallback } from "../assets/target_icons/mission_sets/missionSetIcons.js";
import { getIconDescriptorByKey } from "../target_icons/iconRegistry.js";
import { DEFAULT_MISSION_SET, resolveMissionSetFolder } from "../target_icons/missionSetRegistry.js";

const ICON_CACHE = new Map();

function normaliseClassName(name) {
  return (name ?? "").toString().trim().toLowerCase();
}

export default class TrackFilterTool extends BaseTool {
  constructor(core) {
    super("Track Filters", core);
    
    // Initial visible classes (0-7 as per original default)
    this.visibleClasses = new Set([0, 1, 2, 3, 4, 5, 6, 7]);
  }

  async activate(container) {
    await super.activate(container);
    const html = await this.loadHtml(new URL("../button_overlay/tools/track_class_filter_panel.html", import.meta.url).href);
    container.innerHTML = html;

    this.ui = {
        checkboxes: Array.from(container.querySelectorAll('[data-track-class]')),
        showAllBtn: container.querySelector('[data-track-filter-all]'),
        hideAllBtn: container.querySelector('[data-track-filter-none]'),
        status: container.querySelector('[data-track-filter-status]'),
        iconElements: Array.from(container.querySelectorAll('[data-track-filter-icon]'))
    };

    this._bindUi();
    this._bindEvents();
    
    // Initial Render
    this._updateClassIcons({ invalidateCache: true });
    this._syncCheckboxes(); // If we persist state, sync UI
    this._applyFilter(); // Apply initial filter to renderer
    this._updateStatus();
  }

  deactivate() {
    this._unbindUi();
    this._unbindEvents();
    super.deactivate();
  }

  // --- Logic ---

  _bindUi() {
      this.ui.checkboxes.forEach(cb => {
          cb.onchange = () => this._onCheckboxChange(cb);
      });
      if(this.ui.showAllBtn) this.ui.showAllBtn.onclick = () => this._showAll();
      if(this.ui.hideAllBtn) this.ui.hideAllBtn.onclick = () => this._hideAll();
  }

  _unbindUi() {
      // DOM cleanup handles listeners
  }

  _bindEvents() {
      this.core.appEvents.addEventListener("mission-set-changed", this._onMissionSetChange);
  }

  _unbindEvents() {
      this.core.appEvents.removeEventListener("mission-set-changed", this._onMissionSetChange);
  }

  _onMissionSetChange = () => {
      this._updateClassIcons({ invalidateCache: true });
  }

  _onCheckboxChange(cb) {
      const cls = parseInt(cb.dataset.trackClass);
      if (cb.checked) this.visibleClasses.add(cls);
      else this.visibleClasses.delete(cls);
      
      this._applyFilter();
      this._updateStatus();
  }

  _showAll() {
      this.ui.checkboxes.forEach(cb => {
          cb.checked = true;
          this.visibleClasses.add(parseInt(cb.dataset.trackClass));
      });
      this._applyFilter();
      this._updateStatus();
  }

  _hideAll() {
      this.visibleClasses.clear();
      this.ui.checkboxes.forEach(cb => cb.checked = false);
      this._applyFilter();
      this._updateStatus();
  }

  _applyFilter() {
      // Apply to renderer
      if (this.core.trackRenderer?.setClassFilter) {
          this.core.trackRenderer.setClassFilter(new Set(this.visibleClasses));
      }
      
      // Notify others
      this.core.appEvents.dispatchEvent(new CustomEvent("track-filter-changed", {
          detail: { visibleClasses: new Set(this.visibleClasses) }
      }));
  }

  _syncCheckboxes() {
      this.ui.checkboxes.forEach(cb => {
          const cls = parseInt(cb.dataset.trackClass);
          cb.checked = this.visibleClasses.has(cls);
      });
  }

  _updateStatus() {
      if (!this.ui.status) return;
      
      const count = this.visibleClasses.size;
      const total = this.ui.checkboxes.length;
      
      if (count === total) this.ui.status.textContent = "All classes visible";
      else if (count === 0) this.ui.status.textContent = "All classes hidden";
      else this.ui.status.textContent = `${count} of ${total} classes visible`;
  }

  // --- Icon Handling ---

  _getMissionSetContext() {
       const opts = this.core.trackRenderer?.options;
       const resolved = resolveMissionSetFolder(opts?.missionSet) ?? DEFAULT_MISSION_SET ?? "default";
       return {
           missionSet: resolved,
           overrides: opts?.missionSetOverrides ?? {}
       };
  }

  _getIconDescriptorForClass(className) {
      const key = normaliseClassName(className);
      if (!key) return null;

      const { missionSet, overrides } = this._getMissionSetContext();
      const overrideFile = overrides?.[key] ?? null;
      const cacheKey = `${missionSet}|${key}|${overrideFile ?? ""}`;
      
      if (ICON_CACHE.has(cacheKey)) return ICON_CACHE.get(cacheKey);
      
      const alt = `${key} icon`;
      let desc = null;
      
      // Try mission set
      try {
          const url = missionIconUrlWithFallback(missionSet, key, { overrideFile });
          if (url) desc = { kind: "url", value: url, alt };
      } catch (e) {
          console.warn(`[TrackFilter] Failed to resolve icon for ${key}`, e);
      }
      
      // Fallback
      if (!desc) {
          const fallback = getIconDescriptorByKey(key, key);
          if (fallback?.raw) desc = { kind: "raw", value: fallback.raw, alt };
          else if (fallback?.url) desc = { kind: "url", value: fallback.url, alt };
      }
      
      ICON_CACHE.set(cacheKey, desc);
      return desc;
  }

  _updateClassIcons({ invalidateCache = false } = {}) {
      if (invalidateCache) ICON_CACHE.clear();
      
      this.ui.iconElements.forEach(el => {
          const cls = normaliseClassName(el.dataset.trackFilterIcon);
          el.innerHTML = "";
          
          if (!cls) {
              el.classList.add("track-filter-icon--missing");
              return;
          }
          
          const desc = this._getIconDescriptorForClass(cls);
          if (!desc) {
              el.classList.add("track-filter-icon--missing");
              return;
          }
          
          el.classList.remove("track-filter-icon--missing");
          
          if (desc.kind === "raw" && desc.value) {
              el.innerHTML = desc.value;
              const svg = el.querySelector("svg");
              if (svg) {
                  svg.setAttribute("aria-hidden", "true");
                  if (!svg.hasAttribute("fill")) svg.setAttribute("fill", "currentColor");
              }
          } else if (desc.kind === "url" && desc.value) {
              const img = document.createElement("img");
              img.src = desc.value;
              img.alt = desc.alt ?? cls;
              img.draggable = false;
              el.appendChild(img);
          } else {
              el.classList.add("track-filter-icon--missing");
          }
      });
  }
}
