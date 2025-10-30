import { getIconDescriptorByKey, getTargetIconDescriptor } from "../../target_icons/iconRegistry.js";
import { missionIconUrlWithFallback } from "../../assets/target_icons/mission_sets/missionSetIcons.js";

function getViewer() {
    return globalThis.cesiumViewer;
}

function getAppEvents() {
    return globalThis.appEvents;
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

function getIconDescriptorForTrack(track) {
    const className = normaliseClassName(track?.iconKey) || "clutter";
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

export default function initTargetList(container) {
    const listEl = container.querySelector("[data-target-list]");
    const emptyEl = container.querySelector("[data-target-list-empty]");
    const resizerEl = container.querySelector("[data-target-list-resizer]");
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
        visibleClasses: new Set([0, 1, 2, 3, 4, 5, 6, 7]), // defaults
        desiredHeight: 320,
    };

    let ageTimer = null;
    let resizeState = null;

    const rootPanel = container.closest(".target-list-panel");
    if (rootPanel) {
        rootPanel.style.setProperty("--target-list-height", `${state.desiredHeight}px`);
    }

    function applyHeight(height) {
        const clamped = Math.max(180, Math.min(640, height));
        state.desiredHeight = clamped;
        rootPanel?.style.setProperty("--target-list-height", `${clamped}px`);
    }

    function beginResize(event) {
        if (!rootPanel) return;
        const rect = rootPanel.getBoundingClientRect();
        resizeState = {
            startY: event.clientY,
            startHeight: rect.height,
        };
        document.addEventListener("pointermove", onResizeMove, {passive: true});
        document.addEventListener("pointerup", endResize, {passive: true});
    }

    function onResizeMove(event) {
        if (!resizeState) return;
        const delta = event.clientY - resizeState.startY;
        applyHeight(resizeState.startHeight + delta);
    }

    function endResize() {
        if (!resizeState) return;
        resizeState = null;
        document.removeEventListener("pointermove", onResizeMove, {passive: true});
        document.removeEventListener("pointerup", endResize, {passive: true});
    }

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

            const iconDesc = getIconDescriptorForTrack(track);
            const iconHolder = document.createElement("span");
            iconHolder.className = "target-list-icon";
            const iconAlt = iconDesc?.alt ?? track.label ?? track.iconKey ?? "Track icon";
            if (iconDesc?.kind === "url") {
                const img = document.createElement("img");
                img.src = iconDesc.value;
                img.alt = iconAlt;
                img.draggable = false;
                iconHolder.appendChild(img);
            } else {
                iconHolder.innerHTML = iconDesc?.value ?? "";
            }

            const iconCaption = document.createElement("span");
            iconCaption.className = "target-list-icon-caption";
            iconCaption.textContent = track.label || "Unknown";

            iconCol.appendChild(iconHolder);
            iconCol.appendChild(iconCaption);

            // Middle: Track ID + Telemetry
            const infoCol = document.createElement("span");
            infoCol.className = "target-list-info";
            infoCol.textContent = track.trackId ? String(track.trackId) : "Track";

            const telemetryCol = document.createElement("span");
            telemetryCol.className = "target-list-telemetry";

            const rangeValue = Number.isFinite(track.range) ? track.range : null;
            const altitudeValue = Number.isFinite(track.altitude) ? track.altitude : null;

            const rangeEl = document.createElement("span");
            rangeEl.className = "target-list-telemetry-item";
            rangeEl.textContent = rangeValue !== null ? `Range: ${Math.round(rangeValue)} m` : "Range: —";
            rangeEl.title = "Range";

            const altitudeEl = document.createElement("span");
            altitudeEl.className = "target-list-telemetry-item";
            altitudeEl.textContent = altitudeValue !== null ? `Altitude: ${Math.round(altitudeValue)} m` : "Altitude: —";
            altitudeEl.title = "Altitude";

            telemetryCol.appendChild(rangeEl);
            telemetryCol.appendChild(altitudeEl);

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

    function handleTrackerState(event) {
        const tracks = Array.isArray(event.detail?.tracks) ? event.detail.tracks : [];
        const mappedTracks = tracks.map((t) => ({
            trackId: t.trackId,
            entityId: t.entityId,
            label: t.label,
            iconKey: t.iconKey,
            range: Number.isFinite(t.range) ? t.range : null,
            altitude: Number.isFinite(t.altitude) ? t.altitude : null,
        }));
        mappedTracks.sort(compareTrackRecords);
        if (tracksEqual(mappedTracks)) {
            return; // structure unchanged; ages will still tick via timer
        }
        state.tracks = mappedTracks;
        render();
    }

    function handleMissionSetChanged() {
        ICON_CACHE.clear();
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
    events.addEventListener("mission-set-changed", handleMissionSetChanged);
    events.addEventListener("track-filter-changed", handleFilterChange);

    if (resizerEl) {
        const handleResizeStart = (event) => {
            if (event.button !== 0) return;
            if (resizerEl.setPointerCapture) {
                resizerEl.setPointerCapture(event.pointerId);
            }
            beginResize(event);
        };
        resizerEl.addEventListener("pointerdown", handleResizeStart);
        resizerEl._onResizeStart = handleResizeStart;
    }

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
            events.removeEventListener("mission-set-changed", handleMissionSetChanged);
        }
        if (resizerEl && resizerEl._onResizeStart) {
            resizerEl.removeEventListener("pointerdown", resizerEl._onResizeStart);
            delete resizerEl._onResizeStart;
        }
        if (selectionListener?.removeEventListener) {
            selectionListener.removeEventListener(handleSelectionChanged);
        }
    };
}
