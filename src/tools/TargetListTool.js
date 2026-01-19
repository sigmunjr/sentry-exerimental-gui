import BaseTool from "./BaseTool.js";
import {getIconDescriptorByKey, getTargetIconDescriptor} from "../target_icons/iconRegistry.js";
import {missionIconUrlWithFallback} from "../assets/target_icons/mission_sets/missionSetIcons.js";

const CLASS_NAME_TO_ID = {
  clutter: 0,
  person: 1,
  vehicle: 2,
  uav: 3,
  airplane: 4,
  bird: 5,
  helicopter: 6,
  boat: 7,
};

const CLASS_PRIORITY = new Map([
  ["uav", 0],
  ["clutter", 2],
]);

function normaliseClassName(name) {
  return (name ?? "").toString().trim().toLowerCase();
}

function setHas(set, value) {
  if (value === null || value === undefined) return false;
  return set.has(value) || set.has(String(value)) || set.has(normaliseClassName(value));
}

function formatAge(ms) {
  if (!Number.isFinite(ms) || ms < 0) return "—";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const totalSec = Math.floor(ms / 1000);
  if (totalSec < 60) return `${(ms / 1000).toFixed(1)}s`;
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  if (m < 60) return `${m}m ${s.toString().padStart(2, "0")}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

export default class TargetListTool extends BaseTool {
  constructor(core) {
    super("Target List", core);
    this.state = {
        tracks: [],
        visibleClasses: new Set([0, 1, 2, 3, 4, 5, 6, 7]),
        interceptorId: null,
        targetId: null,
        timeEntitySelected: null
    };
    this.iconCache = new Map();
    this.timers = { age: null, refresh: null };
  }

  async activate(container) {
    await super.activate(container);
    const html = await this.loadHtml(new URL("../button_overlay/tools/target_list.html", import.meta.url).href);
    container.innerHTML = html;

    this.listEl = container.querySelector("[data-target-list]");
    this.emptyEl = container.querySelector("[data-target-list-empty]");
    this.scrollEl = container.querySelector("[data-target-list-scroll]");

    this._bindEvents();
    this._startTimers();
    this._render();
  }

  deactivate() {
    this._stopTimers();
    this._unbindEvents();
    super.deactivate();
  }

  // --- Subscriptions ---

  _bindEvents() {
    this.core.appEvents.addEventListener("tracker-state", this._onTrackerState);
    this.core.appEvents.addEventListener("interception-state", this._onInterceptionState);
    this.core.appEvents.addEventListener("track-filter-changed", this._onFilterChange);
    this.core.appEvents.addEventListener("mission-set-changed", this._onMissionSetChange);
    this.core.appEvents.addEventListener("clear-tracker-state", this._onClearState);
    
    // Viewer Selection
    this.core.viewer.selectedEntityChanged.addEventListener(this._onSelectionChanged);
    
    // UI Click
    this.listEl.addEventListener("click", this._onListClick);
  }

  _unbindEvents() {
    this.core.appEvents.removeEventListener("tracker-state", this._onTrackerState);
    this.core.appEvents.removeEventListener("interception-state", this._onInterceptionState);
    this.core.appEvents.removeEventListener("track-filter-changed", this._onFilterChange);
    this.core.appEvents.removeEventListener("mission-set-changed", this._onMissionSetChange);
    this.core.appEvents.removeEventListener("clear-tracker-state", this._onClearState);
    
    this.core.viewer.selectedEntityChanged.removeEventListener(this._onSelectionChanged);
    
    if (this.listEl) this.listEl.removeEventListener("click", this._onListClick);
  }

  // --- Handlers ---

  _onTrackerState = (e) => {
    const rawTracks = Array.isArray(e.detail?.tracks) ? e.detail.tracks : [];
    // Map to internal format
    const newTracks = rawTracks.map(t => ({
        trackId: t.trackId,
        entityId: t.entityId,
        label: t.label,
        iconKey: t.iconKey,
        className: t.className,
        range: Number.isFinite(t.range) ? t.range : null,
        velocity: Number.isFinite(t.velocity) ? t.velocity : null,
        firstSeenMs: t.firstSeenMs ?? this._fetchFirstSeenRaw(t.trackId), // Fallback if missing
        riskScore: Number.isFinite(t.riskScore) ? t.riskScore : null
    }));

    newTracks.sort((a, b) => this._compareTracks(a, b));
    
    // Check diff? For simplicity, we just update state and re-render if count changes or periodically.
    // The original code did deep equality checks.
    // Let's at least check length or IDs.
    this.state.tracks = newTracks;
    this._render();
  }

  _onInterceptionState = (e) => {
      this.state.interceptorId = e.detail.interceptorId;
      this.state.targetId = e.detail.targetId;
      this._render();
  }

  _onFilterChange = (e) => {
      if (e.detail?.visibleClasses) {
          this.state.visibleClasses = new Set(e.detail.visibleClasses);
          this._render();
      }
  }

  _onMissionSetChange = () => {
      this.iconCache.clear();
      this._render();
  }

  _onClearState = () => {
      this.state.tracks = [];
      this._render();
  }

  _onSelectionChanged = (entity) => {
    // Update highlight class on list items
    const selectedId = entity?.id;
    if (!this.listEl) return;
    this.listEl.querySelectorAll(".target-list-item").forEach(item => {
        if (item.dataset.entityId === selectedId) item.classList.add("selected");
        else item.classList.remove("selected");
    });
  }

  _onListClick = (e) => {
    const item = e.target.closest(".target-list-item");
    if (!item) return;

    const entityId = item.dataset.entityId;
    if (!entityId) return;

    const entity = this.core.viewer.entities.getById(entityId);
    if (entity) {
        const now = Date.now();
        if (this.core.viewer.selectedEntity === entity && 
            this.state.timeEntitySelected && 
            (now - this.state.timeEntitySelected < 500)) 
        {
            this.core.viewer.trackedEntity = entity;
        } else {
            this.core.viewer.selectedEntity = entity;
            this.core.viewer.trackedEntity = null;
        }
        this.state.timeEntitySelected = now;
    }
  }

  // --- Rendering ---

  _render() {
      if (!this.listEl) return;
      
      const visible = this.state.tracks.filter(t => this._isTrackVisible(t));

      if (visible.length === 0) {
          this.listEl.innerHTML = "";
          this.emptyEl.style.display = "block";
          if (this.scrollEl) this.scrollEl.style.display = "none";
          return;
      }
      
      this.emptyEl.style.display = "none";
      if (this.scrollEl) this.scrollEl.style.display = "block";
      
      const existing = new Map();
      this.listEl.querySelectorAll(".target-list-row").forEach(li => {
          const btn = li.querySelector(".target-list-item");
          if (btn && btn.dataset.trackId) {
              existing.set(btn.dataset.trackId, li);
          }
      });
      
      const currentIds = new Set(visible.map(t => String(t.trackId)));
      existing.forEach((li, id) => {
          if (!currentIds.has(id)) li.remove();
      });
      
      visible.forEach((track, index) => {
          const trackIdStr = String(track.trackId);
          let li = existing.get(trackIdStr);
          
          if (!li) {
              li = this._createRow();
          }
          
          this._updateRow(li, track);
          
          const currentChild = this.listEl.children[index];
          if (currentChild !== li) {
              this.listEl.insertBefore(li, currentChild || null);
          }
      });
  }

  _createRow() {
      const li = document.createElement("li");
      li.className = "target-list-row";
      
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "target-list-item";
      
      const iconCol = document.createElement("span");
      iconCol.className = "target-list-icon-stack";
      const iconHolder = document.createElement("span");
      iconHolder.className = "target-list-icon";
      const caption = document.createElement("span");
      caption.className = "target-list-icon-caption";
      iconCol.append(iconHolder, caption);
      
      const infoCol = document.createElement("span");
      infoCol.className = "target-list-info";
      
      const teleCol = document.createElement("span");
      teleCol.className = "target-list-telemetry";
      const rangeEl = document.createElement("span");
      rangeEl.className = "target-list-range-item";
      const velEl = document.createElement("span");
      velEl.className = "target-list-vel-item";
      teleCol.append(rangeEl, velEl);
      
      const ageCol = document.createElement("span");
      ageCol.className = "target-list-age";
      
      btn.append(iconCol, infoCol, teleCol, ageCol);
      li.appendChild(btn);
      
      return li;
  }

  _updateRow(li, track) {
      const btn = li.querySelector(".target-list-item");
      if (!btn) return;

      const entityId = String(track.entityId);
      const isSelected = entityId === this.core.viewer.selectedEntity?.id;
      
      if (isSelected) btn.classList.add("selected");
      else btn.classList.remove("selected");
      
      btn.dataset.trackId = track.trackId;
      btn.dataset.entityId = entityId;
      btn.title = track.label || "";
      
      const iconHolder = btn.querySelector(".target-list-icon");
      const iconDesc = this._getIconDescriptor(track);
      
      let img = iconHolder.querySelector("img");
      if (iconDesc.kind === "url") {
          if (!img || img.src !== iconDesc.value) {
              iconHolder.innerHTML = "";
              img = document.createElement("img");
              img.src = iconDesc.value;
              img.draggable = false;
              iconHolder.appendChild(img);
          }
          img.alt = iconDesc.alt;
          img.style.transform = (track.trackId === this.state.targetId) ? "scale(1.3)" : "";
      } else {
          if (img || iconHolder.innerHTML !== (iconDesc.value || "")) {
              iconHolder.innerHTML = iconDesc.value || "";
          }
      }
      
      const caption = btn.querySelector(".target-list-icon-caption");
      const txt = normaliseClassName(track.class ?? track.className) || "Unknown";
      if (caption.textContent !== txt) caption.textContent = txt;
      
      const infoCol = btn.querySelector(".target-list-info");
      const trkId = String(track.trackId);
      if (infoCol.textContent !== trkId) infoCol.textContent = trkId;
      
      const rangeEl = btn.querySelector(".target-list-range-item");
      const rangeTxt = track.range ? `Range: ${Math.round(track.range)} m` : "Range: —";
      if (rangeEl.textContent !== rangeTxt) rangeEl.textContent = rangeTxt;
      
      const velEl = btn.querySelector(".target-list-vel-item");
      const velTxt = track.velocity ? `Velocity: ${Math.round(track.velocity * 10)/10} m/s` : "Velocity: —";
      if (velEl.textContent !== velTxt) velEl.textContent = velTxt;
      
      const ageCol = btn.querySelector(".target-list-age");
      const firstSeen = track.firstSeenMs || this._fetchFirstSeenRaw(track.trackId);
      if (ageCol.dataset.firstSeenMs != firstSeen) {
           ageCol.dataset.firstSeenMs = firstSeen;
           ageCol.textContent = firstSeen ? formatAge(Date.now() - firstSeen) : "—";
      }
  }

  // --- Logic Helpers ---

  _startTimers() {
      if (!this.timers.age) {
          this.timers.age = setInterval(() => this._updateAge(), 1000);
      }
      if (!this.timers.refresh) {
          // If we want slightly faster updates for velocity/range labels without full re-render
          // We could do it here. For now, we rely on tracker-state events which come fast enough.
      }
  }
  
  _stopTimers() {
      if (this.timers.age) clearInterval(this.timers.age);
      this.timers.age = null;
  }
  
  _updateAge() {
      // Direct DOM update for ages
      if (!this.listEl) return;
      const now = Date.now();
      this.listEl.querySelectorAll(".target-list-age").forEach(el => {
          const fs = parseInt(el.dataset.firstSeenMs);
          if (fs) el.textContent = formatAge(now - fs);
      });
  }

  _isTrackVisible(track) {
      const cls = normaliseClassName(track.iconKey || track.className);
      const id = CLASS_NAME_TO_ID[cls];
      if (setHas(this.state.visibleClasses, id)) return true;
      if (setHas(this.state.visibleClasses, cls)) return true;
      // Fallback to checking renderer metadata classification directly if needed?
      return false;
  }

  _compareTracks(a, b) {
      // Risk score desc
      const riskA = a.riskScore ?? 0;
      const riskB = b.riskScore ?? 0;
      if (riskA !== riskB) return riskB - riskA;
      
      // Class Priority
      const priA = CLASS_PRIORITY.get(normaliseClassName(a.iconKey)) ?? 1;
      const priB = CLASS_PRIORITY.get(normaliseClassName(b.iconKey)) ?? 1;
      if (priA !== priB) return priA - priB;
      
      // First Seen
      const fsA = a.firstSeenMs || Number.MAX_VALUE;
      const fsB = b.firstSeenMs || Number.MAX_VALUE;
      if (fsA !== fsB) return fsA - fsB;
      
      return String(a.trackId).localeCompare(String(b.trackId));
  }

  _getIconDescriptor(track) {
      // Logic from legacy, slightly simplified
      const { missionSet, overrides } = this._getRendererMissionContext();
      
      let cls = "clutter";
      if (track.trackId === this.state.interceptorId) cls = "interceptor";
      else if (track.trackId === this.state.targetId) cls = "target";
      else cls = normaliseClassName(track.className || track.iconKey);

      const cacheKey = `${missionSet}|${cls}`;
      if (this.iconCache.has(cacheKey)) return this.iconCache.get(cacheKey);

      // Try mission set
      try {
          const override = overrides?.[cls];
          const url = missionIconUrlWithFallback(missionSet, cls, {overrideFile: override});
          if (url) {
              const res = { kind: "url", value: url, alt: cls };
              this.iconCache.set(cacheKey, res);
              return res;
          }
      } catch {}

      // Fallback
      const fb = getIconDescriptorByKey(cls, track.label);
      const res = { kind: "raw", value: fb?.raw, url: fb?.url, alt: cls };
      this.iconCache.set(cacheKey, res);
      return res;
  }

  _getRendererMissionContext() {
      const opts = this.core.trackRenderer?.options;
      return { missionSet: opts?.missionSet ?? "default", overrides: opts?.missionSetOverrides };
  }
  
  _fetchFirstSeenRaw(trackId) {
      const meta = this.core.trackRenderer?.trackMetadata?.get(trackId);
      return meta?.firstSeenMs;
  }
}
