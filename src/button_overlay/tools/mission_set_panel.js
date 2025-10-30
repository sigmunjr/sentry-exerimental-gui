import {
  AVAILABLE_MISSION_SETS,
  DEFAULT_MISSION_SET,
  resolveMissionSetFolder,
  getMissionSetLabel,
} from "../../target_icons/missionSetRegistry.js";
import {
  CLASS_FILE_BASENAMES,
  missionIconUrlWithFallback,
} from "../../assets/target_icons/mission_sets/missionSetIcons.js";
import { getIconDescriptorByKey } from "../../target_icons/iconRegistry.js";

const MISSION_SET_STORAGE_KEY = "sentry.selectedMissionSet";

function normaliseClassName(name) {
  return (name ?? "")
    .toString()
    .trim()
    .toLowerCase();
}

function formatClassLabel(name) {
  if (!name) {
    return "";
  }
  const upper = name.toUpperCase();
  if (upper === name) {
    return upper;
  }
  return name.charAt(0).toUpperCase() + name.slice(1);
}

const CLASS_DEFINITIONS = Object.keys(CLASS_FILE_BASENAMES).map((key) => ({
  key,
  label: formatClassLabel(key),
}));

function getTrackRenderer() {
  return globalThis.trackRenderer;
}

function getAppEvents() {
  return globalThis.appEvents;
}

function loadStoredMissionSet() {
  try {
    return window.localStorage.getItem(MISSION_SET_STORAGE_KEY);
  } catch {
    return null;
  }
}

function persistMissionSet(name) {
  try {
    if (!name) {
      window.localStorage.removeItem(MISSION_SET_STORAGE_KEY);
      return;
    }
    window.localStorage.setItem(MISSION_SET_STORAGE_KEY, name);
  } catch {
    // ignore storage failures
  }
}

export default function initMissionSetPanel(container) {
  const renderer = getTrackRenderer();
  const events = getAppEvents();

  const missionSetSelect = container.querySelector("[data-mission-set-select]");
  const missionSetStatusEl = container.querySelector("[data-current-mission-set]");
  const missionSetIconList = container.querySelector("[data-mission-set-icon-list]");

  if (!renderer || !missionSetSelect) {
    return () => {};
  }

  const iconCache = new Map();
  let iconEntries = [];

  function getRendererOverrides() {
    return renderer?.options?.missionSetOverrides ?? {};
  }

  function getIconDescriptorForClassName(className, missionSet) {
    const key = normaliseClassName(className);
    if (!key) {
      return null;
    }

    const overrides = getRendererOverrides();
    const overrideFile = overrides?.[key] ?? null;
    const cacheKey = `${missionSet}|${key}|${overrideFile ?? ""}`;
    if (iconCache.has(cacheKey)) {
      return iconCache.get(cacheKey);
    }

    const alt = `${formatClassLabel(key)} icon`;
    let descriptor = null;

    if (missionSet) {
      try {
        const url = missionIconUrlWithFallback(missionSet, key, {overrideFile});
        if (url) {
          descriptor = {
            kind: "url",
            value: url,
            alt,
          };
        }
      } catch (error) {
        console.warn(`[MissionSetPanel] Failed to resolve mission icon for ${key} in set ${missionSet}`, error);
      }
    }

    if (!descriptor) {
      const fallback = getIconDescriptorByKey(key, alt);
      if (fallback?.raw) {
        descriptor = {
          kind: "raw",
          value: fallback.raw,
          alt,
        };
      } else if (fallback?.url) {
        descriptor = {
          kind: "url",
          value: fallback.url,
          alt,
        };
      }
    }

    iconCache.set(cacheKey, descriptor);
    return descriptor;
  }

  function renderClassIcon(element, className, missionSet) {
    if (!element) {
      return;
    }

    element.innerHTML = "";
    element.classList.remove("mission-set-overview-icon--missing");

    const descriptor = getIconDescriptorForClassName(className, missionSet);
    if (!descriptor) {
      element.classList.add("mission-set-overview-icon--missing");
      element.textContent = "?";
      return;
    }

    if (descriptor.kind === "raw" && descriptor.value) {
      element.innerHTML = descriptor.value;
      const svg = element.querySelector("svg");
      if (svg) {
        svg.setAttribute("aria-hidden", "true");
        if (!svg.hasAttribute("fill")) {
          svg.setAttribute("fill", "currentColor");
        }
      }
      return;
    }

    if (descriptor.kind === "url" && descriptor.value) {
      const img = document.createElement("img");
      img.src = descriptor.value;
      img.alt = descriptor.alt ?? formatClassLabel(className);
      img.draggable = false;
      element.appendChild(img);
      return;
    }

    element.classList.add("mission-set-overview-icon--missing");
    element.textContent = "?";
  }

  function buildIconEntries(listEl) {
    if (!listEl) {
      return [];
    }

    listEl.innerHTML = "";
    const fragment = document.createDocumentFragment();
    const definitions = CLASS_DEFINITIONS.length
      ? CLASS_DEFINITIONS
      : [{key: "clutter", label: "Clutter"}];

    const entries = definitions.map(({key, label}) => {
      const item = document.createElement("li");
      item.className = "mission-set-overview-item";

      const iconEl = document.createElement("span");
      iconEl.className = "mission-set-overview-icon";

      const labelEl = document.createElement("span");
      labelEl.className = "mission-set-overview-label";
      labelEl.textContent = label;

      item.appendChild(iconEl);
      item.appendChild(labelEl);
      fragment.appendChild(item);

      return {className: key, iconEl};
    });

    listEl.appendChild(fragment);
    return entries;
  }

  const availableMissionSets = AVAILABLE_MISSION_SETS.length > 0
    ? AVAILABLE_MISSION_SETS
    : [
        {
          id: resolveMissionSetFolder(DEFAULT_MISSION_SET ?? "Default") ?? "Default",
          label: getMissionSetLabel(DEFAULT_MISSION_SET ?? "Default"),
        },
      ];

  let activeMissionSet = resolveMissionSetFolder(renderer?.options?.missionSet ?? DEFAULT_MISSION_SET ?? "Default");
  const storedMissionSet = loadStoredMissionSet();
  const storedResolved = resolveMissionSetFolder(storedMissionSet);
  if (storedResolved && storedResolved !== activeMissionSet) {
    activeMissionSet = storedResolved;
  }
  if (!activeMissionSet) {
    activeMissionSet = availableMissionSets[0]?.id
      ?? resolveMissionSetFolder(DEFAULT_MISSION_SET ?? "Default")
      ?? "default";
  }

  iconEntries = buildIconEntries(missionSetIconList);

  function renderClassIcons({invalidateCache = false} = {}) {
    if (!iconEntries.length) {
      return;
    }
    if (invalidateCache) {
      iconCache.clear();
    }
    const fallbackMissionSet = availableMissionSets[0]?.id
      ?? resolveMissionSetFolder(DEFAULT_MISSION_SET ?? "Default")
      ?? "default";
    const missionSetToUse = activeMissionSet ?? fallbackMissionSet;
    iconEntries.forEach(({className, iconEl}) => renderClassIcon(iconEl, className, missionSetToUse));
  }

  function updateMissionSetControls(name) {
    if (!name) return;
    const hasOption = Array.from(missionSetSelect.options).some((opt) => opt.value === name);
    if (!hasOption) {
      const opt = document.createElement("option");
      opt.value = name;
      opt.textContent = getMissionSetLabel(name);
      missionSetSelect.appendChild(opt);
    }
    missionSetSelect.value = name;
    if (missionSetStatusEl) {
      missionSetStatusEl.textContent = getMissionSetLabel(name);
    }
  }

  function applyMissionSet(nextName, {broadcast = true, persist = true, force = false} = {}) {
    const resolved = resolveMissionSetFolder(nextName)
      ?? activeMissionSet
      ?? resolveMissionSetFolder(DEFAULT_MISSION_SET ?? "Default");
    if (!resolved) {
      return;
    }
    updateMissionSetControls(resolved);
    const changed = resolved !== activeMissionSet;
    if (!changed && !force) {
      renderClassIcons({invalidateCache: false});
      return;
    }
    activeMissionSet = resolved;
    renderClassIcons({invalidateCache: true});
    if (changed && renderer.setMissionSet) {
      renderer.setMissionSet(resolved);
    }
    if (persist && (changed || force)) {
      persistMissionSet(resolved);
    }
    if (broadcast && events && changed) {
      events.dispatchEvent(new CustomEvent("mission-set-changed", {
        detail: {name: resolved},
      }));
    }
  }

  missionSetSelect.innerHTML = "";
  availableMissionSets.forEach(({id, label}) => {
    if (!id) {
      return;
    }
    const option = document.createElement("option");
    option.value = id;
    option.textContent = label;
    missionSetSelect.appendChild(option);
  });
  updateMissionSetControls(activeMissionSet);
  renderClassIcons({invalidateCache: true});

  if (storedResolved && storedResolved !== renderer?.options?.missionSet) {
    applyMissionSet(storedResolved, {broadcast: true, persist: true, force: true});
  }

  const missionSetEventHandler = (event) => {
    const nextName = event?.detail?.name;
    if (!nextName) {
      return;
    }
    applyMissionSet(nextName, {broadcast: false, persist: false, force: true});
  };

  if (events) {
    events.addEventListener("mission-set-changed", missionSetEventHandler);
  }

  const missionSetSelectListener = (event) => {
    applyMissionSet(event.target.value, {broadcast: true, persist: true});
  };
  missionSetSelect.addEventListener("change", missionSetSelectListener);

  return () => {
    missionSetSelect.removeEventListener("change", missionSetSelectListener);
    if (events) {
      events.removeEventListener("mission-set-changed", missionSetEventHandler);
    }
  };
}

