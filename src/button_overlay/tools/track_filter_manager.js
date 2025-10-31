import { missionIconUrlWithFallback } from "../../assets/target_icons/mission_sets/missionSetIcons.js";
import { getIconDescriptorByKey } from "../../target_icons/iconRegistry.js";
import { DEFAULT_MISSION_SET, resolveMissionSetFolder } from "../../target_icons/missionSetRegistry.js";

const ICON_CACHE = new Map();

function normaliseClassName(name) {
  return (name ?? "")
    .toString()
    .trim()
    .toLowerCase();
}

function getMissionSetContext() {
  const renderer = getTrackRenderer();
  const missionSetOption = renderer?.options?.missionSet;
  const resolved = resolveMissionSetFolder(missionSetOption) ?? DEFAULT_MISSION_SET ?? "default";
  return {
    missionSet: resolved ?? "default",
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

function getIconDescriptorForClass(className) {
  const key = normaliseClassName(className);
  if (!key) {
    return null;
  }

  const {missionSet, overrides} = getMissionSetContext();
  const overrideFile = getOverrideForClass(overrides, key);
  const cacheKey = `${missionSet}|${key}|${overrideFile ?? ""}`;

  if (ICON_CACHE.has(cacheKey)) {
    return ICON_CACHE.get(cacheKey);
  }

  const alt = `${key} icon`;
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
      console.warn(`[TrackFilter] Failed to resolve mission icon for ${key} in set ${missionSet}`, error);
    }
  }

  if (!descriptor) {
    const fallback = getIconDescriptorByKey(key, key);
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

  ICON_CACHE.set(cacheKey, descriptor);
  return descriptor;
}

function renderIconElement(element) {
  if (!element) {
    return;
  }

  const className = normaliseClassName(element.dataset.trackFilterIcon);
  element.innerHTML = "";

  if (!className) {
    element.classList.add("track-filter-icon--missing");
    return;
  }

  const descriptor = getIconDescriptorForClass(className);
  if (!descriptor) {
    element.classList.add("track-filter-icon--missing");
    return;
  }

  element.classList.remove("track-filter-icon--missing");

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
    img.alt = descriptor.alt ?? className;
    img.draggable = false;
    element.appendChild(img);
    return;
  }

  element.classList.add("track-filter-icon--missing");
}

function getTrackRenderer() {
  return globalThis.trackRenderer;
}

function getAppEvents() {
  return globalThis.appEvents;
}

function updateStatus(statusEl, visibleClasses, totalClasses) {
  if (!statusEl) {
    return;
  }
  const visibleCount = visibleClasses.size;
  if (visibleCount === totalClasses) {
    statusEl.textContent = "All classes visible";
  } else if (visibleCount === 0) {
    statusEl.textContent = "All classes hidden";
  } else {
    statusEl.textContent = `${visibleCount} of ${totalClasses} classes visible`;
  }
}

export default function initTrackFilter(container) {
  const renderer = getTrackRenderer();
  const events = getAppEvents();

  const checkboxes = Array.from(
    container.querySelectorAll('[data-track-class]')
  );
  const showAllBtn = container.querySelector('[data-track-filter-all]');
  const hideAllBtn = container.querySelector('[data-track-filter-none]');
  const statusEl = container.querySelector('[data-track-filter-status]');
  const iconElements = Array.from(
    container.querySelectorAll('[data-track-filter-icon]')
  );

  function updateClassIcons({invalidateCache = false} = {}) {
    if (invalidateCache) {
      ICON_CACHE.clear();
    }
    iconElements.forEach((element) => renderIconElement(element));
  }

  updateClassIcons({invalidateCache: true});

  if (!renderer) {
    if (statusEl) {
      statusEl.textContent = "Track renderer unavailable.";
    }
    return () => {};
  }

  // Initialize visible classes set
  const visibleClasses = new Set(
    checkboxes.map(cb => parseInt(cb.dataset.trackClass))
  );

  function notifyFilterChange() {
    if (events) {
      events.dispatchEvent(new CustomEvent("track-filter-changed", {
        detail: { visibleClasses: new Set(visibleClasses) }
      }));
    }
  }

  function handleCheckboxChange(checkbox) {
    const trackClass = parseInt(checkbox.dataset.trackClass);

    if (checkbox.checked) {
      visibleClasses.add(trackClass);
    } else {
      visibleClasses.delete(trackClass);
    }

    if (renderer.setClassFilter) {
      renderer.setClassFilter(visibleClasses);
    }

    updateStatus(statusEl, visibleClasses, checkboxes.length);
    notifyFilterChange();
  }

  function handleShowAll() {
    checkboxes.forEach(checkbox => {
      checkbox.checked = true;
      const trackClass = parseInt(checkbox.dataset.trackClass);
      visibleClasses.add(trackClass);
    });

    if (renderer.setClassFilter) {
      renderer.setClassFilter(visibleClasses);
    }

    updateStatus(statusEl, visibleClasses, checkboxes.length);
    notifyFilterChange();
  }

  function handleHideAll() {
    checkboxes.forEach(checkbox => {
      checkbox.checked = false;
      const trackClass = parseInt(checkbox.dataset.trackClass);
      visibleClasses.delete(trackClass);
    });

    if (renderer.setClassFilter) {
      renderer.setClassFilter(visibleClasses);
    }

    updateStatus(statusEl, visibleClasses, checkboxes.length);
    notifyFilterChange();
  }

  const checkboxListeners = checkboxes.map(checkbox => {
    const listener = () => handleCheckboxChange(checkbox);
    checkbox.addEventListener('change', listener);
    return { checkbox, listener };
  });

  if (showAllBtn) {
    showAllBtn.addEventListener('click', handleShowAll);
  }

  if (hideAllBtn) {
    hideAllBtn.addEventListener('click', handleHideAll);
  }

  updateStatus(statusEl, visibleClasses, checkboxes.length);

  if (renderer.setClassFilter) {
    renderer.setClassFilter(visibleClasses);
  }

  notifyFilterChange();

  const missionSetChangedHandler = () => {
    updateClassIcons({invalidateCache: true});
  };

  if (events) {
    events.addEventListener("mission-set-changed", missionSetChangedHandler);
  }

  return () => {
    checkboxListeners.forEach(({ checkbox, listener }) => {
      checkbox.removeEventListener('change', listener);
    });

    if (showAllBtn) {
      showAllBtn.removeEventListener('click', handleShowAll);
    }

    if (hideAllBtn) {
      hideAllBtn.removeEventListener('click', handleHideAll);
    }

    if (events) {
      events.removeEventListener("mission-set-changed", missionSetChangedHandler);
    }
  };
}
