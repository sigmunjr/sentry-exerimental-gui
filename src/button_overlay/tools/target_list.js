import {getIconDescriptorByKey, getTargetIconDescriptor} from "../../target_icons/iconRegistry.js";
import {missionIconUrlWithFallback} from "../../assets/target_icons/mission_sets/missionSetIcons.js";

function getViewer() {
  return globalThis.cesiumViewer;
}

function getAppEvents() {
  return globalThis.appEvents;
}

function getWebsocket() {
  return globalThis.websocketConnection;
}

function loadManuallySelectedTrack() {
  if (!globalThis.persistentAppParams.manuallySelectedTrack) {
    return null;
  }
  return globalThis.persistentAppParams.manuallySelectedTrack;
}

const ICON_CACHE = new Map();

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

function normaliseClassName(name) {
  return (name ?? "").toString().trim().toLowerCase();
}

function setHas(set, value) {
  if (value === null || value === undefined) {
    return false;
  }
  return set.has(value) || set.has(String(value)) || set.has(normaliseClassName(value));
}

function getMissionSetContext() {
  const renderer = globalThis.trackRenderer;
  return {
    missionSet: renderer?.options?.missionSet ?? "Default",
    overrides: renderer?.options?.missionSetOverrides ?? {},
  };
}

function getOverrideForClass(overrides, className) {
  if (!overrides || !className) {
    return null;
  }
  const key = normaliseClassName(className);
  return overrides?.[key] ?? null;
}

function getIconDescriptorForTrack(track, interceptorId, targetId) {
  let className;
  if (track.trackId === interceptorId){
    className = "interceptor";
  }
  else if (track.trackId === targetId) {
    className = "target";
  }
  else{
    className = normaliseClassName(track?.className) || "clutter";
  }
  console.log("Icon descriptor for ", track.trackId, className);
  const {missionSet, overrides} = getMissionSetContext();
  const overrideFile = getOverrideForClass(overrides, className);
  const cacheKey = `${missionSet}|${className}|${overrideFile ?? ""}`;
  if (ICON_CACHE.has(cacheKey)) {
    return ICON_CACHE.get(cacheKey);
  }

  let descriptor = null;
  if (missionSet) {
    try {
      const url = missionIconUrlWithFallback(missionSet, className, {overrideFile});
      if (url) {
        descriptor = {
          kind: "url",
          value: url,
          alt: track?.label || className || "Track icon",
        };
      }
    } catch (error) {
      // Fallback to static icon registry below
      console.warn(`[TargetList] Failed to resolve mission icon for ${className} in set ${missionSet}`, error);
    }
  }

  if (!descriptor) {
    const fallback = className
        ? getIconDescriptorByKey(className, track?.label)
        : getTargetIconDescriptor(track?.label || "");
    descriptor = {
      kind: "raw",
      value: fallback?.raw ?? "",
      url: fallback?.url ?? "",
      alt: track?.label || className || "Track icon",
    };
  }

  ICON_CACHE.set(cacheKey, descriptor);
  return descriptor;
}

function getRendererMeta(trackId) {
  const renderer = globalThis.trackRenderer;
  return renderer?.trackMetadata?.get(trackId) ?? null;
}

function getRendererClassification(trackId) {
  return getRendererMeta(trackId)?.classification ?? 0;
}

function getRendererFirstSeenMs(trackId) {
  return getRendererMeta(trackId)?.firstSeenMs ?? null;
}

function formatAge(ms) {
  if (!Number.isFinite(ms) || ms < 0) return "—";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const totalSec = Math.floor(ms / 1000);
  if (totalSec < 60) return `${(ms / 1000).toFixed(1)}s`;
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  if (m < 60) return `${m}m ${s.toString().padStart(2, "0")}s`;
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return `${h}h ${mm.toString().padStart(2, "0")}m`;
}

const CLASS_PRIORITY = new Map([
  ["uav", 0],
  ["clutter", 2],
]);

function getClassPriority(iconKey) {
  const key = normaliseClassName(iconKey);
  return CLASS_PRIORITY.has(key) ? CLASS_PRIORITY.get(key) : 1;
}

function getClassSortKey(iconKey) {
  return normaliseClassName(iconKey);
}

function compareTrackRecords(a, b) {
  const priorityDiff = getClassPriority(a.iconKey) - getClassPriority(b.iconKey);
  if (priorityDiff !== 0) {
    return priorityDiff;
  }

  const classKeyDiff = getClassSortKey(a.iconKey).localeCompare(getClassSortKey(b.iconKey));
  if (classKeyDiff !== 0) {
    return classKeyDiff;
  }

  const aFirstSeen = getRendererFirstSeenMs(a.trackId);
  const bFirstSeen = getRendererFirstSeenMs(b.trackId);
  const aSort = Number.isFinite(aFirstSeen) ? aFirstSeen : Number.POSITIVE_INFINITY;
  const bSort = Number.isFinite(bFirstSeen) ? bFirstSeen : Number.POSITIVE_INFINITY;
  if (aSort !== bSort) {
    return aSort - bSort;
  }

  return String(a.trackId).localeCompare(String(b.trackId));
}

function compareByRisk(a, b) {
  const aScore = Number.isFinite(a.riskScore) ? a.riskScore : 0.0;
  const bScore = Number.isFinite(b.riskScore) ? b.riskScore : 0.0;
  if (aScore !== bScore) {
    return bScore - aScore;
  }
  return compareTrackRecords(a, b);
}

export default function initTargetList(container) {
  const selectTrackBtn = container.querySelector("[data-select-track]");
  const resetSortBtn = container.querySelector("[data-reset-sort]");
  const clearTrackBtn = container.querySelector("[data-clear-track]");
  const flagTrackBtn = container.querySelector("[data-flag-track]");
  const manualTrackEl = container.querySelector("[data-manually-chosen-track]");
  const listEl = container.querySelector("[data-target-list]");
  const emptyEl = container.querySelector("[data-target-list-empty]");
  const events = getAppEvents();
  const viewer = getViewer();
  let interceptionMode = null;
  let interceptorId = null;
  let targetId = null;
  let selectedTrackId = null;
  let timeEntitySelected = null;
  let manuallySelectedTrack = loadManuallySelectedTrack()
  if (manuallySelectedTrack) {
    manualTrackEl.textContent = "Manually selected " + manuallySelectedTrack;
    resetSortBtn.disabled = false;
  } else {
    resetSortBtn.disabled = true;
  }

  if (!manualTrackEl || !selectTrackBtn || !resetSortBtn || !clearTrackBtn || !flagTrackBtn || !listEl || !emptyEl) {
    throw new Error("Target list container missing required elements");
  }

  selectTrackBtn.disabled = true;
  clearTrackBtn.disabled = true;
  flagTrackBtn.disabled = true;

  if (!events) {
    emptyEl.textContent = "Event bus unavailable.";
    return () => {
    };
  }

  const state = {
    tracks: [],
    visibleClasses: new Set([0, 1, 2, 3, 4, 5, 6, 7]), // defaults
  };

  let ageTimer = null;
  let rangeAndVelTimer = null;

  function tracksEqual(nextTracks) {
    if (state.tracks.length !== nextTracks.length) return false;
    for (let i = 0; i < nextTracks.length; i++) {
      const a = state.tracks[i];
      const b = nextTracks[i];
      if (!a || !b) return false;
      if (a.trackId !== b.trackId || a.entityId !== b.entityId || a.label !== b.label || a.iconKey !== b.iconKey) {
        return false;
      }
      a.range = b.range;
      a.velocity = b.velocity;
    }
    return true;
  }

  function isTrackVisible(track) {
    const className = normaliseClassName(track?.iconKey);
    const classId = CLASS_NAME_TO_ID[className];
    const classification = getRendererClassification(track.trackId);
    const normalizedClassification = typeof classification === "string"
        ? CLASS_NAME_TO_ID[normaliseClassName(classification)] ?? normaliseClassName(classification)
        : classification;

    return (
        setHas(state.visibleClasses, classId) ||
        setHas(state.visibleClasses, className) ||
        setHas(state.visibleClasses, normalizedClassification)
    );
  }

  function render() {
    const scrollContainer = listEl.parentElement;

    const visibleTracks = state.tracks.filter((track) => isTrackVisible(track));

    if (!visibleTracks.length) {
      listEl.innerHTML = "";
      emptyEl.style.display = "block";
      if (scrollContainer) scrollContainer.style.display = "none";
      return;
    }

    emptyEl.style.display = "none";
    if (scrollContainer) scrollContainer.style.display = "block";
    listEl.innerHTML = "";
    const frag = document.createDocumentFragment();

    visibleTracks.forEach((track) => {
      //console.log(track, "track")
      const li = document.createElement("li");
      li.className = "target-list-row";

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "target-list-item";
      btn.dataset.trackId = track.trackId;
      btn.dataset.entityId = track.entityId;
      if (track.label) btn.title = track.label;

      // Left: icon + caption
      const iconCol = document.createElement("span");
      iconCol.className = "target-list-icon-stack";
      const iconDesc = getIconDescriptorForTrack(track, interceptorId, targetId);
      const iconHolder = document.createElement("span");
      iconHolder.className = "target-list-icon";
      const iconAlt = iconDesc?.alt ?? track.label ?? track.iconKey ?? "Track icon";
      if (iconDesc?.kind === "url") {
        const img = document.createElement("img");
        img.src = iconDesc.value;
        if (track.trackId === targetId){
          img.style.transform = "scale(1.3)";
        }
        img.alt = iconAlt;
        img.draggable = false;
        iconHolder.appendChild(img);
      } else {
        iconHolder.innerHTML = iconDesc?.value ?? "";
      }

      const iconCaption = document.createElement("span");
      iconCaption.className = "target-list-icon-caption";
      iconCaption.textContent = normaliseClassName(track.iconKey) || "Unknown";

      iconCol.appendChild(iconHolder);
      iconCol.appendChild(iconCaption);

      // Middle: Track ID + Telemetry
      const infoCol = document.createElement("span");
      infoCol.className = "target-list-info";
      infoCol.textContent = track.trackId ? String(track.trackId) : "Track";

      const telemetryCol = document.createElement("span");
      telemetryCol.className = "target-list-telemetry";

      const rangeValue = Number.isFinite(track.range) ? track.range : null;
      const rangeEl = document.createElement("span");
      rangeEl.className = "target-list-range-item";
      rangeEl.textContent = rangeValue !== null ? `Range: ${Math.round(rangeValue)} m` : "Range: —";
      rangeEl.title = "Range";

      const velocityValue = Number.isFinite(track.velocity) ? track.velocity : null;
      const velocityEl = document.createElement("span");
      velocityEl.className = "target-list-vel-item";
      velocityEl.textContent = velocityValue !== null ? `Velocity: ${Math.round(velocityValue*10)/10} m/s` : "Velocity: —";
      velocityEl.title = "Velocity";

      telemetryCol.appendChild(rangeEl);
      telemetryCol.appendChild(velocityEl);

      // Right: Lifetime (age since first seen)
      const ageCol = document.createElement("span");
      ageCol.className = "target-list-age";
      const firstSeenMs = getRendererFirstSeenMs(track.trackId);
      ageCol.dataset.firstSeenMs = firstSeenMs ? String(firstSeenMs) : "";
      ageCol.textContent = firstSeenMs ? formatAge(Date.now() - firstSeenMs) : "—";

      btn.appendChild(iconCol);
      btn.appendChild(infoCol);
      btn.appendChild(telemetryCol);
      btn.appendChild(ageCol);

      if (viewer?.selectedEntity?.id === track.entityId) {
        btn.classList.add("selected");
      }

      li.appendChild(btn);
      frag.appendChild(li);
    });

    listEl.appendChild(frag);
    startAgeUpdater();
    startRangeAndVelUpdater();
  }

  function getRange(id) {
    for (let track of state.tracks) {
      if (id === track.trackId) {
        return track?.range ?? null;
      }
    }
  }

  function getVelocity(id) {
    for (let track of state.tracks) {
      if (id === track.trackId) {
        return track?.velocity ?? null;
      }
    }
  }

  function startRangeAndVelUpdater() {
    if (rangeAndVelTimer) return;
    rangeAndVelTimer = setInterval(() => {
      listEl.querySelectorAll(".target-list-item").forEach((item) => {
        const trackId = item.dataset.trackId;
        const rangeEl = item.querySelector(".target-list-range-item");
        const velocityEl = item.querySelector(".target-list-vel-item")
        if (!rangeEl || !velocityEl) return;
        const rangeValue = getRange(trackId);
        const velocityValue = getVelocity(trackId);
        if (rangeValue) {
          rangeEl.textContent = `Range: ${Math.round(rangeValue)} m`;
        }
        if (velocityValue) {
          velocityEl.textContent = `Velocity: ${Math.round(velocityValue*10)/10} m/s`;
        }
      });
    }, 150);
  }

  function startAgeUpdater() {
    if (ageTimer) return;
    ageTimer = setInterval(() => {
      const now = Date.now();
      listEl.querySelectorAll(".target-list-item").forEach((item) => {
        const trackId = item.dataset.trackId;
        const ageEl = item.querySelector(".target-list-age");
        if (!ageEl) return;
        // Re-fetch firstSeenMs from renderer in case a track was recycled or metadata updated
        const firstSeenMs = getRendererFirstSeenMs(trackId);
        if (firstSeenMs) {
          ageEl.dataset.firstSeenMs = String(firstSeenMs);
          ageEl.textContent = formatAge(now - firstSeenMs);
        } else {
          ageEl.dataset.firstSeenMs = "";
          ageEl.textContent = "—";
        }
      });
    }, 250);
  }

  function stopAgeUpdater() {
    if (ageTimer) {
      clearInterval(ageTimer);
      ageTimer = null;
    }
  }

  function stopRangeAngVelUpdater() {
    if (rangeAndVelTimer) {
      clearInterval(rangeAndVelTimer);
      rangeAndVelTimer = null;
    }
  }

  function handleTrackerState(event) {
    const tracks = Array.isArray(event.detail?.tracks) ? event.detail.tracks : [];
    const mappedTracks = tracks.map((t) => ({
      trackId: t.trackId,
      entityId: t.entityId,
      label: t.label,
      iconKey: t.iconKey,
      className: t.className,
      range: Number.isFinite(t.range) ? t.range : null,
      velocity: Number.isFinite(t.velocity) ? t.velocity : null,
      altitude: Number.isFinite(t.altitude) ? t.altitude : null,
      riskScore: Number.isFinite(t.riskScore) ? t.riskScore : null,
    }));
    mappedTracks.sort(compareByRisk);
    if (tracksEqual(mappedTracks)) {
      return; // structure unchanged; ages will still tick via timer
    }
    state.tracks = mappedTracks;
    if (selectedTrackIsDead()){
      manuallySelectedTrack = null;
      globalThis.persistentAppParams.manuallySelectedTrack = null;
      manualTrackEl.textContent = "Automatically sorting tracks";
      resetSortBtn.diabled = true;
    }
    render();
  }

  function handleClearTrackerState(event) {
    state.tracks = [];
    render();
  }

  function handleInterceptionStates(event) {
    interceptorId = event.detail.interceptorId;
    targetId = event.detail.targetId;
    console.log("Updating interception state");
    console.log("InterceptorId", interceptorId);
    console.log("TargetId", targetId);
    render();
  }

  function selectedTrackIsDead(){
    if (manuallySelectedTrack){
      for (let track of state.tracks){
        if (track.id === manuallySelectedTrack){
          return false;
        }
      }
      return true;
    }
    return false;
  }

  function handleMissionSetChanged() {
    ICON_CACHE.clear();
    render();
  }

  function sendInterceptId(trackId) {
    const websocket = getWebsocket();
    if (!websocket) {
      return;
    }
    const payload = {
      type: "InterceptId",
      id: trackId
    };
    try {
      websocket.send(payload);
    } catch (error) {
      console.error("Failed to send interceptor id", error);
    }
  }

  function sendTargetId(trackId) {
    const websocket = getWebsocket();
    if (!websocket) {
      return;
    }
    const payload = {
      type: "TargetId",
      id: trackId
    };
    try {
      websocket.send(payload);
    } catch (error) {
      console.error("Failed to send target id", error);
    }
  }

  function handleSelectionChanged(entity) {
    const selectedId = entity?.id;
    let noTrackIdSelected = true;
    listEl.querySelectorAll(".target-list-item").forEach((item) => {
      if (item.dataset.entityId === selectedId) {
        selectedTrackId = selectedId.replace('track-', '');
        item.classList.add("selected");
        noTrackIdSelected = false;
        if (interceptionMode === "interceptor"){
          sendInterceptId(selectedTrackId);
        }
        else if (interceptionMode === "target")
        {
          sendTargetId(selectedTrackId);
        }
        else {
          selectTrackBtn.disabled = false;
          clearTrackBtn.disabled = false;
          flagTrackBtn.disabled = false;
        }
      } else item.classList.remove("selected");
    });
    if (noTrackIdSelected) {
      selectedTrackId = null;
      selectTrackBtn.disabled = true;
      clearTrackBtn.disabled = true;
      flagTrackBtn.disabled = true;
    }

    if (viewer && viewer.trackedEntity !== entity) {
      viewer.trackedEntity = null;
    }
  }

  function handleSelectTrack(event) {
    if (selectTrackBtn.disabled) {
      return;
    }
    if (selectedTrackId) {
      const websocket = getWebsocket();
      if (!websocket) {
        return;
      }
      const payload = {
        type: "SelectTrack",
        id: selectedTrackId
      };
      try {
        websocket.send(payload);
        manuallySelectedTrack = selectedTrackId;
        globalThis.persistentAppParams.manuallySelectedTrack = manuallySelectedTrack;
        manualTrackEl.textContent = "Manually selected " + selectedTrackId;
        resetSortBtn.disabled = false;
      } catch (error) {
        console.error("Failed to send manual sorting command", error);
      }
    }
  }

  function handleResetSort(event) {
    if (resetSortBtn.disabled) {
      return;
    }
    const websocket = getWebsocket();
    if (!websocket) {
      console.log("handleResetSort: No websocket connection available");
      return;
    }
    const payload = {
      type: "RestartAutomaticSort",
    }
    try {
      websocket.send(payload);
      manuallySelectedTrack = null;
      globalThis.persistentAppParams.manuallySelectedTrack = null;
      resetSortBtn.disabled = true;
      manualTrackEl.textContent = "Automatically sorting tracks";
    } catch (error) {
      console.error("Failed to restart automatic sorting", error);
    }
  }

  function handleClearTrack(event) {
    if (clearTrackBtn.disabled || !selectedTrackId) {
      return;
    }
    //console.log(selectedTrackId, "Cleared track")
    const websocket = getWebsocket();
    if (!websocket) {
      console.log("handleClearTrack: No websocket connection available");
      return;
    }
    const payload = {
      type: "NonHostileTrack",
      id: selectedTrackId,
    }
    try {
      websocket.send(payload);
    } catch (error) {
      console.error("Failed to clear track", error);
    }
  }

  function handleFlagTrack(event) {
    if (flagTrackBtn.disabled || !selectedTrackId) {
      return;
    }
    //console.log(selectedTrackId, "Flagged track")
    const websocket = getWebsocket();
    if (!websocket) {
      console.log("handleClearTrack: No websocket connection available");
      return;
    }
    const payload = {
      type: "HostileTrack",
      id: selectedTrackId,
    }
    try {
      websocket.send(payload);
    } catch (error) {
      console.error("Failed to clear track", error);
    }
  }

  function handleClick(event) {
    const item = event.target.closest(".target-list-item");
    if (!item) {
      selectTrackBtn.disabled = true;
      clearTrackBtn.disabled = true;
      flagTrackBtn.disabled = true;
      return;
    }
    const entityId = item.dataset.entityId;
    const trackId = item.dataset.trackId;
    if (!entityId || !viewer || !viewer.entities || !trackId) {
      selectTrackBtn.disabled = true;
      clearTrackBtn.disabled = true;
      flagTrackBtn.disabled = true;
      return;
    }

    const entity = viewer.entities.getById(entityId);
    if (entity) {
      selectedTrackId = trackId;
      if (interceptionMode !== "target" && interceptionMode !== "interceptor") {
        selectTrackBtn.disabled = false;
        clearTrackBtn.disabled = false;
        flagTrackBtn.disabled = false;
      }

      const now = Date.now();
      if (viewer.selectedEntity === entity && timeEntitySelected && now - timeEntitySelected < 500){
        viewer.trackedEntity = entity;
      } else if (viewer.selectedEntity !== entity){
        viewer.selectedEntity = entity;
      }
      timeEntitySelected = now;
    } else {
      selectTrackBtn.disabled = true;
      clearTrackBtn.disabled = true;
      flagTrackBtn.disabled = true;
      console.warn(`Entity for track ${trackId} not found`);
    }
  }

  function handleFilterChange(event) {
    if (event.detail?.visibleClasses) {
      state.visibleClasses = new Set(event.detail.visibleClasses);
      render();
    }
  }

  function handleModeChange(event) {
    interceptionMode = event.detail?.mode;
    if (event.detail?.mode != null) {
      selectTrackBtn.disabled = true;
      clearTrackBtn.disabled = true;
      flagTrackBtn.disabled = true;
      resetSortBtn.disabled = true;
      viewer.trackedEntity = null;
      return;
    }
    resetSortBtn.disabled = !manuallySelectedTrack;
  }

  render();

  selectTrackBtn.addEventListener("click", handleSelectTrack);
  resetSortBtn.addEventListener("click", handleResetSort);
  clearTrackBtn.addEventListener("click", handleClearTrack);
  flagTrackBtn.addEventListener("click", handleFlagTrack);

  listEl.addEventListener("click", handleClick);
  events.addEventListener("tracker-state", handleTrackerState);
  events.addEventListener("clear-tracker-state", handleClearTrackerState);
  events.addEventListener("interception-state", handleInterceptionStates);
  events.addEventListener("mission-set-changed", handleMissionSetChanged);
  events.addEventListener("track-filter-changed", handleFilterChange);
  events.addEventListener("interception-mode-changed", handleModeChange);

  const selectionListener = viewer?.selectedEntityChanged;
  if (selectionListener?.addEventListener) {
    selectionListener.addEventListener(handleSelectionChanged);
  }

// Cleanup
  return () => {
    stopAgeUpdater();
    stopRangeAngVelUpdater();
    selectTrackBtn.removeEventListener("click", handleSelectTrack);
    resetSortBtn.removeEventListener("click", handleResetSort);
    clearTrackBtn.removeEventListener("click", handleClearTrack);
    flagTrackBtn.removeEventListener("click", handleFlagTrack);
    listEl.removeEventListener("click", handleClick);
    if (events?.removeEventListener) {
      events.removeEventListener("tracker-state", handleTrackerState);
      events.removeEventListener("interception-state", handleInterceptionStates);
      events.removeEventListener("track-filter-changed", handleFilterChange);
      events.removeEventListener("mission-set-changed", handleMissionSetChanged);
      events.removeEventListener("interception-mode-changed", handleModeChange);
      events.removeEventListener("clear-tracker-state", handleClearTrackerState);
    }
    if (selectionListener?.removeEventListener) {
      selectionListener.removeEventListener(handleSelectionChanged);
    }
  };
}
