import { getIconDescriptorByKey, getTargetIconDescriptor } from "../../target_icons/iconRegistry.js";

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
        visibleClasses: new Set([0, 1, 2, 3, 4, 6, 7]), // defaults
    };

    let ageTimer = null;

    function tracksEqual(nextTracks) {
        if (state.tracks.length !== nextTracks.length) return false;
        for (let i = 0; i < nextTracks.length; i++) {
            const a = state.tracks[i];
            const b = nextTracks[i];
            if (!a || !b) return false;
            if (a.trackId !== b.trackId || a.entityId !== b.entityId || a.label !== b.label || a.iconKey !== b.iconKey) {
                return false;
            }
        }
        return true;
    }

    function getMeta(trackId) {
        const renderer = globalThis.trackRenderer;
        return renderer?.trackMetadata?.get(trackId) ?? null;
    }

    function getClassificationForTrack(trackId) {
        return getMeta(trackId)?.classification ?? 0;
    }

    function getFirstSeenMsForTrack(trackId) {
        return getMeta(trackId)?.firstSeenMs ?? null;
    }

    function render() {
        const scrollContainer = listEl.parentElement;

        const visibleTracks = state.tracks.filter((t) => state.visibleClasses.has(getClassificationForTrack(t.trackId)));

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

            const iconDesc = getIcon(track.label, track.iconKey);
            const iconHolder = document.createElement("span");
            iconHolder.className = "target-list-icon";
            iconHolder.innerHTML = iconDesc.raw || "";

            const iconCaption = document.createElement("span");
            iconCaption.className = "target-list-icon-caption";
            iconCaption.textContent = track.label || "Unknown";

            iconCol.appendChild(iconHolder);
            iconCol.appendChild(iconCaption);

            // Middle: Track ID
            const idCol = document.createElement("span");
            idCol.className = "target-list-info";
            idCol.textContent = track.trackId ? String(track.trackId) : "Track";

            // Right: Lifetime (age since first seen)
            const ageCol = document.createElement("span");
            ageCol.className = "target-list-age";
            const firstSeenMs = getFirstSeenMsForTrack(track.trackId);
            ageCol.dataset.firstSeenMs = firstSeenMs ? String(firstSeenMs) : "";
            ageCol.textContent = firstSeenMs ? formatAge(Date.now() - firstSeenMs) : "—";

            btn.appendChild(iconCol);
            btn.appendChild(idCol);
            btn.appendChild(ageCol);

            if (viewer?.selectedEntity?.id === track.entityId) {
                btn.classList.add("selected");
            }

            li.appendChild(btn);
            frag.appendChild(li);
        });

        listEl.appendChild(frag);
        startAgeUpdater();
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
                const firstSeenMs = getFirstSeenMsForTrack(trackId);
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

    function handleTrackerState(event) {
        const tracks = Array.isArray(event.detail?.tracks) ? event.detail.tracks : [];
        if (tracksEqual(tracks)) {
            return; // structure unchanged; ages will still tick via timer
        }
        state.tracks = tracks.map((t) => ({
            trackId: t.trackId,
            entityId: t.entityId,
            label: t.label,
            iconKey: t.iconKey,
        }));
        render();
    }

    function handleSelectionChanged(entity) {
        const selectedId = entity?.id;
        listEl.querySelectorAll(".target-list-item").forEach((item) => {
            if (item.dataset.entityId === selectedId) item.classList.add("selected");
            else item.classList.remove("selected");
        });

        if (viewer && viewer.trackedEntity !== entity) {
            viewer.trackedEntity = null;
        }
    }

    function handleClick(event) {
        const item = event.target.closest(".target-list-item");
        if (!item) return;
        const entityId = item.dataset.entityId;
        const trackId = item.dataset.trackId;
        if (!entityId || !viewer || !viewer.entities) return;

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

    // Cleanup
    return () => {
        stopAgeUpdater();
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
