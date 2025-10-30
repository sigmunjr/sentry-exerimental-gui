import {
  AVAILABLE_MISSION_SETS,
  DEFAULT_MISSION_SET,
  resolveMissionSetFolder,
  getMissionSetLabel,
} from "../../target_icons/missionSetRegistry.js";

const MISSION_SET_STORAGE_KEY = "sentry.selectedMissionSet";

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
  const missionSetSelect = container.querySelector('[data-mission-set-select]');
  const missionSetStatusEl = container.querySelector('[data-current-mission-set]');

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
    activeMissionSet = availableMissionSets[0]?.id ?? "Default";
  }

  function updateMissionSetControls(name) {
    if (missionSetSelect && name) {
      const hasOption = Array.from(missionSetSelect.options).some((opt) => opt.value === name);
      if (!hasOption) {
        // Ensure the option exists even if not part of the initial manifest.
        const opt = document.createElement("option");
        opt.value = name;
        opt.textContent = getMissionSetLabel(name);
        missionSetSelect.appendChild(opt);
      }
      missionSetSelect.value = name;
    }
    if (missionSetStatusEl) {
      missionSetStatusEl.textContent = getMissionSetLabel(name);
    }
  }

  function applyMissionSet(nextName, {broadcast = true, persist = true, force = false} = {}) {
    const resolved = resolveMissionSetFolder(nextName) ?? activeMissionSet ?? resolveMissionSetFolder(DEFAULT_MISSION_SET ?? "Default");
    if (!resolved) {
      return;
    }
    updateMissionSetControls(resolved);
    const changed = resolved !== activeMissionSet;
    if (!changed && !force) {
      return;
    }
    activeMissionSet = resolved;
    if (renderer.setMissionSet) {
      renderer.setMissionSet(resolved);
    }
    if (persist) {
      persistMissionSet(resolved);
    }
    if (broadcast && events) {
      events.dispatchEvent(new CustomEvent("mission-set-changed", {
        detail: {name: resolved},
      }));
    }
  }

  if (missionSetSelect) {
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
  }

  if (storedResolved && storedResolved !== renderer?.options?.missionSet) {
    applyMissionSet(storedResolved, {broadcast: true, persist: true, force: true});
  } else {
    updateMissionSetControls(activeMissionSet);
  }

  const missionSetEventHandler = (event) => {
    const nextName = event?.detail?.name;
    if (!nextName) {
      return;
    }
    applyMissionSet(nextName, {broadcast: false, persist: false});
  };

  if (events) {
    events.addEventListener("mission-set-changed", missionSetEventHandler);
  }

  let missionSetSelectListener = null;
  if (missionSetSelect) {
    missionSetSelectListener = (event) => {
      applyMissionSet(event.target.value, {broadcast: true, persist: true});
    };
    missionSetSelect.addEventListener("change", missionSetSelectListener);
  }

  function notifyFilterChange() {
    // Dispatch event to notify other components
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
    
    // Update the track renderer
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

  // Add event listeners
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

  // Initialize status
  updateStatus(statusEl, visibleClasses, checkboxes.length);

  // Set initial state in renderer
  if (renderer.setClassFilter) {
    renderer.setClassFilter(visibleClasses);
  }

  // Notify initial state
  notifyFilterChange();

  // Cleanup function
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

    if (missionSetSelect && missionSetSelectListener) {
      missionSetSelect.removeEventListener('change', missionSetSelectListener);
    }

    if (events) {
      events.removeEventListener("mission-set-changed", missionSetEventHandler);
    }
  };
}
