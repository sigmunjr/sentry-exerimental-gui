import {getIconDescriptorByKey, getTargetIconDescriptor} from "../../target_icons/iconRegistry.js";

function getViewer() {
  return globalThis.cesiumViewer;
}

function getAppEvents() {
  return globalThis.appEvents;
}

const ICON_CACHE = new Map();

function getIcon(label, iconKey) {
  const cacheKey = iconKey || label || "";
  if (ICON_CACHE.has(cacheKey)) {
    return ICON_CACHE.get(cacheKey);
  }
  const descriptor = iconKey
    ? getIconDescriptorByKey(iconKey, label)
    : getTargetIconDescriptor(label || "");
  ICON_CACHE.set(cacheKey, descriptor);
  return descriptor;
}

export default function initTargetList(container) {
  const listEl = container.querySelector("[data-target-list]");
  const emptyEl = container.querySelector("[data-target-list-empty]");
  const events = getAppEvents();
  const viewer = getViewer();

  if (!listEl || !emptyEl) {
    throw new Error("Target list container missing required elements");
  }

  if (!events) {
    emptyEl.textContent = "Event bus unavailable.";
    return () => {};
  }

  const state = {
    tracks: [],
    visibleClasses: new Set([0, 1, 2, 3, 4, 6, 7]), // All classes visible by default
  };

  function tracksEqual(nextTracks) {
    if (state.tracks.length !== nextTracks.length) {
      return false;
    }
    for (let index = 0; index < nextTracks.length; index += 1) {
      const current = state.tracks[index];
      const next = nextTracks[index];
      if (!current || !next) {
        return false;
      }
      if (
        current.trackId !== next.trackId ||
        current.entityId !== next.entityId ||
        current.label !== next.label ||
        current.iconKey !== next.iconKey
      ) {
        return false;
      }
    }
    return true;
  }

  function render() {
    const scrollContainer = listEl.parentElement;
    
    // Filter tracks based on visible classes
    const visibleTracks = state.tracks.filter(track => {
      // Extract classification from track metadata
      const renderer = globalThis.trackRenderer;
      if (renderer && renderer.trackMetadata) {
        const metadata = renderer.trackMetadata.get(track.trackId);
        const classification = metadata?.classification ?? 0;
        return state.visibleClasses.has(classification);
      }
      return true; // Show by default if we can't determine classification
    });
    
    if (!visibleTracks.length) {
      listEl.innerHTML = "";
      emptyEl.style.display = "block";
      if (scrollContainer) {
        scrollContainer.style.display = "none";
      }
      return;
    }

    emptyEl.style.display = "none";
    if (scrollContainer) {
      scrollContainer.style.display = "block";
    }
    listEl.innerHTML = "";
    const fragment = document.createDocumentFragment();

    visibleTracks.forEach((track) => {
      const listItem = document.createElement("li");
      listItem.className = "target-list-row";

      const button = document.createElement("button");
      button.type = "button";
      button.className = "target-list-item";
      button.dataset.trackId = track.trackId;
      button.dataset.entityId = track.entityId;
      if (track.label) {
        button.title = track.label;
      }

      const iconColumn = document.createElement("span");
      iconColumn.className = "target-list-icon-stack";

      const iconDescriptor = getIcon(track.label, track.iconKey);
      const iconHolder = document.createElement("span");
      iconHolder.className = "target-list-icon";
      iconHolder.innerHTML = iconDescriptor.raw || "";

      const iconCaption = document.createElement("span");
      iconCaption.className = "target-list-icon-caption";
      iconCaption.textContent = track.label || "Unknown";

      iconColumn.appendChild(iconHolder);
      iconColumn.appendChild(iconCaption);

      const infoColumn = document.createElement("span");
      infoColumn.className = "target-list-info";
      infoColumn.textContent = track.trackId ? String(track.trackId) : "Track";

      button.appendChild(iconColumn);
      button.appendChild(infoColumn);

      if (viewer?.selectedEntity?.id === track.entityId) {
        button.classList.add("selected");
      }
      listItem.appendChild(button);
      fragment.appendChild(listItem);
    });

    listEl.appendChild(fragment);
  }

  function handleTrackerState(event) {
    const tracks = Array.isArray(event.detail?.tracks) ? event.detail.tracks : [];
    if (tracksEqual(tracks)) {
      return;
    }
    state.tracks = tracks.map((track) => ({
      trackId: track.trackId,
      entityId: track.entityId,
      label: track.label,
      iconKey: track.iconKey,
    }));
    render();
  }

  function handleSelectionChanged(entity) {
    const selectedId = entity?.id;
    listEl.querySelectorAll(".target-list-item").forEach((item) => {
      if (item.dataset.entityId === selectedId) {
        item.classList.add("selected");
      } else {
        item.classList.remove("selected");
      }
    });

    if (viewer && viewer.trackedEntity !== entity) {
      viewer.trackedEntity = null;
    }
  }

  function handleClick(event) {
    const item = event.target.closest(".target-list-item");
    if (!item) {
      return;
    }
    const entityId = item.dataset.entityId;
    const trackId = item.dataset.trackId;
    if (!entityId || !viewer || !viewer.entities) {
      return;
    }

    const entity = viewer.entities.getById(entityId);
    if (entity) {
      if (viewer.selectedEntity === entity && viewer.trackedEntity === entity) {
        viewer.trackedEntity = null;
      } else if (viewer.selectedEntity === entity) {
        viewer.trackedEntity = entity;
      } else {
        viewer.selectedEntity = entity;
      }
    } else {
      console.warn(`Entity for track ${trackId} not found`);
    }
  }

  function handleFilterChange(event) {
    if (event.detail?.visibleClasses) {
      state.visibleClasses = new Set(event.detail.visibleClasses);
      render();
    }
  }

  render();

  listEl.addEventListener("click", handleClick);
  events.addEventListener("tracker-state", handleTrackerState);
  events.addEventListener("track-filter-changed", handleFilterChange);
  
  const selectionListener = viewer?.selectedEntityChanged;
  if (selectionListener?.addEventListener) {
    selectionListener.addEventListener(handleSelectionChanged);
  }

  return () => {
    listEl.removeEventListener("click", handleClick);
    if (events?.removeEventListener) {
      events.removeEventListener("tracker-state", handleTrackerState);
      events.removeEventListener("track-filter-changed", handleFilterChange);
    }
    if (selectionListener?.removeEventListener) {
      selectionListener.removeEventListener(handleSelectionChanged);
    }
  };
}
