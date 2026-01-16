import {
  Cartesian2,
  Cartesian3,
  CallbackProperty,
  Color,
  Matrix4,
  JulianDate,
  VerticalOrigin,
  PointPrimitiveCollection,
  PolylineCollection,
  ArcType,
  Transforms,
  Material,
} from "cesium";
import {
  DEFAULT_MISSION_SET,
  resolveMissionSetFolder,
} from "../target_icons/missionSetRegistry.js";

/**
 * Utility: turn classifier id/string into a canonical class name used for icon filenames.
 */
function classIdToName(label) {
  if (typeof label === "number") {
    switch (label) {
      case 0:
        return "clutter";
      case 1:
        return "person";
      case 2:
        return "vehicle";
      case 3:
        return "uav";
      case 4:
        return "airplane";
      case 5:
        return "bird";
      case 6:
        return "helicopter";
      case 7:
        return "boat";
      default:
        return "clutter";
    }
  }
  if (typeof label === "string" && label.trim()) {
    return label.trim().toLowerCase();
  }
  return "clutter";
}

function resetBorder() {
  const container = document.getElementById("cesiumContainer");
  if (container) {
    container.classList.remove('corners-enabled', 'border-pulse');
    container.style.borderColor = "";
    container.style.boxShadow = "";
    container.style.removeProperty("--pulse-color-a");
    container.style.removeProperty("--pulse-color-b");
    container.style.removeProperty("--edge-color");
  }
}

function setMapBorder(color) {
  resetBorder();
  const container = document.getElementById("cesiumContainer");
  if (container) {
    container.style.borderColor = color;
    container.style.boxShadow = `0 0 15px ${color}`;
  }
}

function setPulsatingBorder(colorA, colorB) {
  resetBorder();
  const container = document.getElementById("cesiumContainer");
  if (container) {
    container.style.setProperty("--pulse-color-a", colorA);
    container.style.setProperty("--pulse-color-b", colorB);
    container.classList.add("border-pulse");
  }
}

function ensureCorners(container) {
  if (container.querySelector('.corner-overlay')) return;
  ['top-left', 'top-right', 'bottom-left', 'bottom-right'].forEach(pos => {
    const corner = document.createElement('div');
    corner.className = `corner-overlay corner-${pos}`;

    const h = document.createElement('div');
    h.className = 'horizontal';

    const v = document.createElement('div');
    v.className = 'vertical';

    corner.appendChild(h);
    corner.appendChild(v);
    container.appendChild(corner);
  });
}

function ensureModeOverlay(container) {
  if (container.querySelector('.mode-overlay')) return;
  const overlay = document.createElement('div');
  overlay.className = 'mode-overlay';
  overlay.innerHTML = `
    <div class="mode-overlay-status-light"></div>
    <div class="mode-overlay-status-label"></div>
  `;

  container.appendChild(overlay);
}

function addModeOverlay(modeType, mode) {
  console.log("Attempting to add overlay");
  const container = document.getElementById("cesiumContainer");
  if (container) {
    ensureModeOverlay(container);
    console.log("Overlay is ensured");
    const overlay = container.querySelector('.mode-overlay');
    const light = overlay.querySelector('.mode-overlay-status-light');
    const text = overlay.querySelector('.mode-overlay-status-label');

    light.classList.remove(
      "is-interceptor-target",
      "is-interceptor",
      "is-off",
      "is-target",
      "is-hostile",
      "is-nonhostile"
    );

    let lightColor = null;
    let label = null;

    if (modeType === "interception") {
      if (mode === "interceptor") {
        light.classList.add("is-interceptor");
        label = "Select Interceptor"
      } else if (mode === "target") {
        light.classList.add("is-interceptor-target");
        label = "Select Interceptor Target";
      }
    } else if (modeType === "target-selection") {
      if (mode === "target") {
        light.classList.add("is-target");
        label = "Select Target";
      } else if (mode === "nonhostile") {
        light.classList.add("is-nonhostile");
        label = "Mark Non-Hostile";
      } else if (mode === "hostile") {
        light.classList.add("is-hostile");
        label = "Mark Hostile";
      }
    }

    if (label) {
      text.textContent = "Mode: " + label;
      overlay.classList.add("mode-overlay-visible");
    } else {
      console.log("Remove overlay");
      overlay.classList.remove("mode-overlay-visible");
    }

  }
}

function setCornerBrackets(color) {
  resetBorder();
  const container = document.getElementById("cesiumContainer");
  if (container) {
    ensureCorners(container);
    container.style.borderColor = color;
    container.classList.add('corners-enabled');
  }
}

export default class TrackRendering {
  constructor(core, options = {}) {
    if (!core || !core.viewer) {
      throw new Error("TrackRendering requires AppCore with a Cesium Viewer");
    }
    this.core = core;
    this.viewer = core.viewer;
    this.entities = this.viewer.entities;
    this.events = core.appEvents;

    // Entities and metadata
    this.tracks = new Map();                 // trackId -> entity
    this.ecefTracks = new Map();             // trackId -> entity
    this.ecefTracksMetadata = new Map();     // trackId -> {entityId, lastUpdateMs, firstSeenMs}
    this.trackMetadata = new Map();          // trackId -> {entityId, label, iconKey, classification, lastUpdateMs, firstSeenMs}
    this.trackGroundPositions = new Map();   // trackId -> ground Cartesian3
    this.platformEntity = null;
    this._polylinePositionScratch = new Cartesian3();
    this.previousTrackIds = new Set();
    this.lastNewTrackTime = 0;
    this.targetId = null;
    this.interceptorId = null;
    this.prioritized_id = null;
    this.staleECEFTrackUpdaterTimer = null;
    this.staleTrackerStateUpdaterTimer = null;
    this.trackerStateLastUpdateMs = 0;
    this.overwriteTrackBorder = false;

    // this.startStaleECEFUpdater(); // Moved to init()

    this.options = {
      // visuals
      pointSize: 12,
      trackColor: Color.PINK,
      trackOutlineColor: Color.BLACK,
      labelFont: "14px sans-serif",
      labelOffset: new Cartesian2(0, -20),
      platformColor: Color.YELLOW,

      // lifetimes / TTL
      trackTtlMs: options.trackTtlMs ?? 3000, // remove if no update within 8s

      // history (dots)
      historyEnabled: options.historyEnabled ?? true,
      historyMaxPointsPerTrack: options.historyMaxPointsPerTrack ?? 60,
      historyPointPixelSize: options.historyPointPixelSize ?? 6,
      historyMinDistanceMeters: options.historyMinDistanceMeters ?? 5,
      historyFadeMs: options.historyFadeMs ?? 30000,

      // billboard sizing
      trackBillboardSize: options.trackBillboardSize ?? 40, // px
      clutterScale: options.clutterScale ?? 0.6,            // clutter smaller

      // platform range rings
      rangeRingsEnabled: options.rangeRingsEnabled ?? true,
      rangeRingSpacingMeters: options.rangeRingSpacingMeters ?? 200,
      rangeRingCount: options.rangeRingCount ?? 10,
      rangeRingOutlineWidth: options.rangeRingOutlineWidth ?? 4,
      rangeRingColor: options.rangeRingColor ?? Color.GRAY.withAlpha(0.8),
      rangeRingSegments: options.rangeRingSegments ?? 128,
      rangeRingElevation: options.rangeRingElevation ?? 1,

      // NEW: toggle for showing clutter labels
      showClutterLabels: options.showClutterLabels ?? false,

      // --- MISSION SETS ---
      // The folder name under target_icons/mission_sets/<missionSet>/... (e.g., "nato", "civil", "default")
      missionSet: options.missionSet ?? DEFAULT_MISSION_SET ?? "default",
      // missionSet: options.missionSet ?? "hostile",
      // Optional per-class filename overrides, e.g. { uav: "uav_alt.svg", platform: "platform_big.svg" }
      missionSetOverrides: {...(options.missionSetOverrides ?? {})},

      ...options,
    };

    this.options.missionSet = this._resolveMissionSetFolderName(this.options.missionSet);

    // filtering state: null = show all; otherwise Set of allowed classes (number or string)
    this._allowedClasses = null;

    // point history storage
    this._historyByTrack = new Map(); // trackId -> {points: PointPrimitive[], lastPos: Cartesian3}
    this._historyCollection = this.viewer.scene.primitives.add(
      new PointPrimitiveCollection()
    );

    // selection highlight
    this._selectedTrackId = null;
    // platform-centric rings
    this._platformGround = null;      // Cartesian3 on ellipsoid/terrain under platform
    this._platformRangeRings = [];    // ring polylines centered on platform
    this._platformRingCollection = this.options.rangeRingsEnabled
      ? this.viewer.scene.primitives.add(new PolylineCollection())
      : null;
    this._platformRingFrameScratch = new Matrix4();
    this._platformRingLocalScratch = new Cartesian3();
    this._platformRingWorldScratch = new Cartesian3();

    // Cache icon URLs for current mission set to avoid string churn
    this._iconUrlCache = new Map(); // key: `${missionSet}|${name}|${overrideFile ?? ""}` -> url

    // (Optional) external transformation from tracker frame to ECEF/world
    this.platformTransform = null;
  }

  init() {
    this.startStaleECEFUpdater();
    
    // Connection Subscriptions
    const conn = this.core.connectionManager;
    
    conn.subscribe("TrackerState", (msg) => {
        const summary = this.handleTrackerState(msg);
        this.core.appEvents.dispatchEvent(new CustomEvent("tracker-state", {detail: summary}));
    });

    conn.subscribe("ECEFTrack", (msg) => this.handleECEFTrack(msg));

    // Interception State Relays
    const relay = (type, fn) => conn.subscribe(type, (m) => {
        const d = this[fn](m);
        this.core.appEvents.dispatchEvent(new CustomEvent("interception-state", {detail: d}));
    });
    relay("TargetId", "handleTargetId");
    relay("ClearTargetId", "handleClearTarget");
    relay("InterceptorId", "handleInterceptorId");
    relay("ClearInterceptorId", "handleClearInterceptor");

    // App Events
    const events = this.core.appEvents;
    events.addEventListener("mission-set-changed", (e) => this.setMissionSet(e.detail?.name, e.detail?.overrides));
    events.addEventListener("selection-mode-changed", (e) => this.handleModeChange(e));
    events.addEventListener("interception-mode-changed", (e) => this.handleModeChange(e));
    events.addEventListener("target-selection-mode-changed", (e) => this.handleModeChange(e));

    // Viewer Interactions
    this.viewer.selectedEntityChanged.addEventListener((entity) => {
        const id = entity?.id && String(entity.id).startsWith("track-") ? String(entity.id).slice(6) : null;
        this._applySelectionHighlight(id);
    });

    this.viewer.clock.onTick.addEventListener(() => {
        if (this.platformEntity?.position) {
            const time = this.viewer.clock.currentTime;
            const p = typeof this.platformEntity.position.getValue === "function" 
                ? this.platformEntity.position.getValue(time) 
                : this.platformEntity.position;
            this._updatePlatformGroundFromPosition(p);
        }
    });
    
    this.activateAllPlatforms();
  }

  /* ========== Mission set support ========== */

  _resolveMissionSetFolderName(name) {
    return resolveMissionSetFolder(name) ?? DEFAULT_MISSION_SET ?? name ?? "Default";
  }

  _iconUrlFor(name, {isPlatform = false} = {}) {
    const setName = this._resolveMissionSetFolderName(this.options.missionSet);
    const overrideFile = isPlatform
      ? (this.options.missionSetOverrides?.platform ?? null)
      : (this.options.missionSetOverrides?.[name] ?? null);

    const cacheKey = `${setName}|${name}|${overrideFile ?? ""}`;
    if (this._iconUrlCache.has(cacheKey)) return this._iconUrlCache.get(cacheKey);

    const file = overrideFile ?? `${name}.svg`;

    // Use import.meta.url to get a reliable, bundler-friendly absolute URL
    let url;
    try {
      url = new URL(
        `../assets/target_icons/mission_sets/${setName}/${file}`,
        import.meta.url
      ).toString();
    } catch {
      // Fallback to relative (some toolchains may still handle it)
      url = `../assets/target_icons/mission_sets/${setName}/${file}`;
    }

    this._iconUrlCache.set(cacheKey, url);
    return url;
  }

  /**
   * Public: switch active mission set (and optional overrides) and refresh all icons.
   */
  setMissionSet(missionSetName, overrides = undefined) {
    const resolvedName = this._resolveMissionSetFolderName(missionSetName);
    if (!resolvedName || typeof resolvedName !== "string") return;
    this.options.missionSet = resolvedName;
    if (overrides && typeof overrides === "object") {
      this.options.missionSetOverrides = {...overrides};
    }

    // Clear cache since mission set / overrides changed
    this._iconUrlCache.clear();

    // Refresh all existing icons
    this.tracks.forEach((entity, trackId) => {
      const meta = this.trackMetadata.get(trackId);
      const className = classIdToName(meta?.classification ?? "clutter");
      let url;
      if (this.prioritized_id === trackId) {
        url = this._iconUrlFor(className + '_firstpri');
      } else {
        url = this._iconUrlFor(className);
      }

      if (entity?.billboard && url) entity.billboard.image = url;
    });

    // Update platform billboard
    if (this.platformEntity?.billboard) {
      const platUrl = this._iconUrlFor("platform", {isPlatform: true});
      if (platUrl) this.platformEntity.billboard.image = platUrl;
    }
  }

  // ========= Public API (filters & toggles) =========

  setClassFilter(allowed) {
    if (!allowed || (allowed.size ?? 0) === 0) {
      this._allowedClasses = null;
    } else {
      this._allowedClasses = new Set(allowed);
    }
    // re-apply to existing entities
    this.tracks.forEach((entity, trackId) => {
      const meta = this.trackMetadata.get(trackId);
      this._applyTrackVisibility(entity, meta?.classification, trackId);
    });
  }

  activateAllPlatforms() {
    if (this.platformEntity) {
      this.platformEntity.show = true;
    }
    this.tracks.forEach((entity, trackId) => {
      const meta = this.trackMetadata.get(trackId);
      const classification = meta?.classification;
      const className = classIdToName(classification ?? "clutter");
      if (className === "platform") {
        entity.show = true;
        if (entity.label) entity.label.show = true;
      }
    });
    if (typeof globalThis.activateAllWebsocketConnections === "function") {
      try {
        globalThis.activateAllWebsocketConnections();
      } catch (error) {
        console.warn("Failed to activate all platforms via websocket", error);
      }
    }
  }

  /**
   * Public API: clear filtering (show all)
   */
  clearClassFilter() {
    this._allowedClasses = null;
    this.tracks.forEach((entity, trackId) => {
      entity.show = true;
      this._setHistoryVisibility(trackId, true);
    });
  }

  /**
   * Synchronises tracked-entity billboards with a `TrackerState` payload.
   * Missing ids are pruned so the scene mirrors the most recent message exactly.
   */
  setShowClutterLabels(show) {
    this.options.showClutterLabels = !!show;

    // Apply immediately to existing clutter tracks
    this.tracks.forEach((entity, trackId) => {
      const meta = this.trackMetadata.get(trackId);
      const className = classIdToName(meta?.classification ?? "clutter");
      if (className === "clutter" && entity?.label) {
        entity.label.show = !!this.options.showClutterLabels;
      }
    });
  }

  handleUpdateSelectionMode(modeType, mode) {
    // console.log("Handling mode change, mode: ", mode, " modetype: ", modeType);
    let overWriteBorder = false;
    if (modeType === "interception") {
      // console.log("Mode type interception");
      if (mode === "interceptor") {
        overWriteBorder = true;
        setMapBorder("#00aaff");
      } else if (mode === "target") {
        overWriteBorder = true;
        setMapBorder("red");
      }
    } else if (modeType === "target-selection") {
      if (mode === "target") {
        overWriteBorder = true;
        setCornerBrackets("black");
      } else if (mode === "nonhostile") {
        overWriteBorder = true;
        setCornerBrackets("#00aaff");
      } else if (mode === "hostile") {
        overWriteBorder = true;
        setCornerBrackets("red");
      }
    }
    addModeOverlay(modeType, mode);
    this.overwriteTrackBorder = overWriteBorder;
  }

  handleModeChange(event) {
    // console.log("Got selection mode change event", event);
    const modeType = event?.detail?.modeType;
    const mode = event?.detail?.mode;
    if (!modeType || !mode) {
      addModeOverlay(null, null);
      this.resetMapBorder();
    } else {
      // console.log("Trying to handle change");
      this.handleUpdateSelectionMode(modeType, mode);
    }
  }

  handleTargetId(message) {
    const id = message.id ?? message.track_id;
    if (!id) {
      this.targetId = null;
    } else {
      if (id === this.interceptorId) {
        console.log("Interceptor id overwritten");
        this.interceptorId = null;
      }
      console.log("Rendering - updating target id");
      this.targetId = id;
    }
    return {
      interceptorId: this.interceptorId,
      targetId: this.targetId
    };
  }

  handleClearTarget() {
    console.log("Rendering - clearing target id");
    this.targetId = null;
    return {
      interceptorId: this.interceptorId,
      targetId: this.targetId
    };
  }

  handleInterceptorId(message) {
    const id = message.id ?? message.track_id;
    if (!id) {
      this.interceptorId = null;
    } else {
      if (id === this.targetId) {
        console.log("Target id overwritten");
        this.targetId = null;
      }
      console.log("Rendering - updating interceptor id");
      this.interceptorId = id;
    }
    return {
      interceptorId: this.interceptorId,
      targetId: this.targetId
    };
  }

  handleClearInterceptor() {
    console.log("Rendering - clearing interceptor id");
    this.interceptorId = null;
    return {
      interceptorId: this.interceptorId,
      targetId: this.targetId
    };
  }

  /**
   * Remove ecef tracks older than trackTtlMs
   */
  startStaleECEFUpdater() {
    if (this.staleECEFTrackUpdaterTimer) return;
    this.staleECEFTrackUpdaterTimer = setInterval(() => {
      const now = Date.now();
      const stale = [];
      this.ecefTracksMetadata.forEach((meta, trackId) => {
        if (!meta?.lastUpdateMs) return;
        if (now - meta.lastUpdateMs > this.options.trackTtlMs) stale.push(trackId);
      });
      stale.forEach((trackId) => this._removeECEFTrack(trackId));
    }, 250)
  }

  handleECEFTrack(message) {
    const sampleTime = this._getSampleTime(message);
    const id = message.id ?? message.track_id;
    const positionArray = message.pos ?? message.position;
    if (!id || !positionArray) return;
    let className = "clutter";
    const label = `${className} (${id})`;
    const entity = this._upsertECEFTrackEntity(
      id,
      positionArray,
      label,
      sampleTime,
      className
    );
    if (!entity) return;
    const prevMeta = this.ecefTracksMetadata.get(id);
    const firstSeenMs = prevMeta?.firstSeenMs ?? Date.now();
    this.ecefTracksMetadata.set(id, {
      entityId: entity.id,
      label,
      className: className,
      classification: message.label ?? 0,
      lastUpdateMs: Date.now(),
      firstSeenMs
    });
    // Fade history for these tracks?
  }

  startStaleTrackerStateUpdater() {
    if (this.staleTrackerStateUpdaterTimer) return;
    this.staleTrackerStateUpdaterTimer = setInterval(() => {
      const now = Date.now();
      const stale = [];
      if (now - this.trackerStateLastUpdateMs > this.options.trackTtlMs) {
        appEvents.dispatchEvent(new CustomEvent("clear-tracker-state", {}));
        this.trackMetadata.forEach((meta, trackId) => {
          stale.push(trackId);
        });
      }
      stale.forEach((trackId) => this._removeTrack(trackId));
    }, 500)
  }

  /**
   * Main sync with a `TrackerState` payload.
   */
  handleTrackerState(message) {

    if (!message || !Array.isArray(message.objects)) {
      return {
        frame: message?.frame || "E",
        trackCount: this.tracks.size,
        trackIds: Array.from(this.tracks.keys()),
        tracks: this._getTrackSummaries(),
      };
    }

    const frame = message.frame || "E";
    const seenIds = new Set();
    const sampleTime = this._getSampleTime(message);
    this.prioritized_id = message?.prioritized_id || null

    if (Array.isArray(message.tracker_pos)) {
      const platformPosition = Cartesian3.fromArray(message.tracker_pos);
      this._upsertPlatformEntity(platformPosition);
      this.platformFrame = frame;
    }
    const currentTrackIds = new Set();
    const now = Date.now();
    this.trackerStateLastUpdateMs = now;
    this.startStaleTrackerStateUpdater();
    message.objects.forEach((object) => {
      const id = object.id ?? object.track_id;
      const positionArray = object.pos ?? object.position;

      if (!id || !positionArray) return;

      // Handle explicit "dead" flags immediately
      const isDead =
        object.is_dead === true ||
        object.dead === true ||
        (typeof object.status === "string" &&
          object.status.toUpperCase() === "DEAD");
      if (isDead) {
        this._removeTrack(id);
        return;
      }

      currentTrackIds.add(id);

      if (!this.previousTrackIds.has(id)) {
        if (!this.overwriteTrackBorder) {
          setPulsatingBorder("red", "orange");
        }
        this.lastNewTrackTime = now;
      }

      // Skip positions that are all zeros
      const isZeroPosition =
        (positionArray instanceof Cartesian3 &&
          positionArray.x === 0 &&
          positionArray.y === 0 &&
          positionArray.z === 0) ||
        (Array.isArray(positionArray) &&
          positionArray[0] === 0 &&
          positionArray[1] === 0 &&
          positionArray[2] === 0);

      if (isZeroPosition) {
        console.warn("[TrackRendering] Skipping track with zero position:", id, positionArray);
        return;
      }

      // Convert to world position (already in ECEF)
      const worldPosition = this._toWorldPosition(positionArray, frame);
      if (!worldPosition) return;
      //console.log(object.affiliation, "affiliation")
      // Determine class & label
      let className = classIdToName(object.label ?? "clutter");
      if (object?.affiliation === 1) {
        className += '_friendly'
      }
      const label = `${className} (${object.id ?? id})`;

      const entity = this._upsertTrackEntity(
        id,
        worldPosition,
        label,
        sampleTime,
        className
      );
      if (!entity) return;

      // preserve firstSeenMs across updates
      const prevMeta = this.trackMetadata.get(id);
      const firstSeenMs = prevMeta?.firstSeenMs ?? Date.now();

      const rangeValue = Array.isArray(object.range)
        ? Number(object.range[0])
        : Number(object.range ?? prevMeta?.range ?? NaN);
      const velocityValue = Array.isArray(object.velocity)
        ? Number(object.velocity[0])
        : Number(object.velocity ?? prevMeta?.velocity ?? NaN);
      const altitudeValue = Array.isArray(object.altitude)
        ? Number(object.altitude[0])
        : Number(object.altitude ?? prevMeta?.altitude ?? NaN);
      const riskScoreValue = Array.isArray(object.risk_score)
        ? Number(object.risk_score[0])
        : Number(object.risk_score ?? prevMeta?.risk_score ?? NaN);
      //console.log("Risk score ", riskScoreValue)
      seenIds.add(id);
      if (id === this.prioritized_id) {
        className += '_firstpri'
      }
      this.trackMetadata.set(id, {
        entityId: entity.id,
        label,
        className: className,
        classification: object.label ?? 0,
        lastUpdateMs: Date.now(),
        firstSeenMs,
        range: Number.isFinite(rangeValue) ? rangeValue : null,
        velocity: Number.isFinite(velocityValue) ? velocityValue : null,
        altitude: Number.isFinite(altitudeValue) ? altitudeValue : null,
        riskScore: Number.isFinite(riskScoreValue) ? riskScoreValue : null,
      });

      // History dot (selected track red, others grey), respecting depth so billboards are on top
      this._recordHistory(id, worldPosition, entity.show);

      // Apply visibility based on class filter
      this._applyTrackVisibility(entity, object.label ?? 0, id);
    });

    // --- prune missing tracks (ids not seen in this message) ---
    const toRemove = [];
    this.tracks.forEach((_, trackId) => {
      if (!seenIds.has(trackId)) toRemove.push(trackId);
    });
    toRemove.forEach((trackId) => this._removeTrack(trackId));

    // Fade history dots a bit each tick
    this._updateHistoryFading();

    // Border color logic after pruning
    if (this.tracks.size === 0) {
      if (!this.overwriteTrackBorder) {
        setMapBorder("#00ff00");
      }
    } else {
      const elapsed = Date.now() - this.lastNewTrackTime;
      if (elapsed > 2000 && !this.overwriteTrackBorder) setMapBorder("orange");
    }

    this.previousTrackIds = currentTrackIds;
    return {
      frame,
      trackCount: this.tracks.size,
      trackIds: Array.from(this.tracks.keys()),
      tracks: this._getTrackSummaries(),
    };
  }

  /**
   * Lifts a raw position array into world coordinates, applying the current platform transform when needed.
   */
  _toWorldPosition(position, frame) {
    const posCartesian =
      position instanceof Cartesian3
        ? position
        : Cartesian3.fromArray(position);

    if (frame === "tracker") {
      if (!this.platformTransform) return null;
      return Matrix4.multiplyByPoint(this.platformTransform, posCartesian, new Cartesian3());
    }
    return posCartesian;
  }

  _upsertPlatformEntity(position) {
    if (!this.platformEntity) {
      const platformIconUrl = this._iconUrlFor("platform", {isPlatform: true});
      this.platformEntity = this.entities.add({
        id: "platform",
        name: "Platform",
        position,
        billboard: {
          image: platformIconUrl,
          width: 52,
          height: 52,
          scale: 1,
          verticalOrigin: VerticalOrigin.BOTTOM,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      });
    } else {
      this.platformEntity.position = position;
      if (this.platformEntity.billboard) {
        this.platformEntity.billboard.image = this._iconUrlFor("platform", {isPlatform: true});
      }
    }

    // Update ground position and ensure rings now
    const time = this.viewer?.clock?.currentTime;
    const p = typeof this.platformEntity.position.getValue === "function"
      ? this.platformEntity.position.getValue(time)
      : this.platformEntity.position;
    this._updatePlatformGroundFromPosition(p);
    this._ensurePlatformRangeRings();
  }

  _upsertECEFTrackEntity(trackId, worldPosition, label, sampleTime, className) {
    const entityId = `track-${trackId}`;
    let entity = this.ecefTracks.get(trackId);
    const iconUrl = this._iconUrlFor(className);
    const {position: projectedPosition, ground: groundPosition} =
      this._projectTrackPosition(worldPosition);
    const sampledPosition = Cartesian3.clone(projectedPosition ?? worldPosition);
    const dims = this._getBillboardDimsFor(className);
    const labelShouldShow = false;
    if (!entity) {
      entity = this.entities.add({
        id: entityId,
        name: `Track ${trackId}`,
        position: sampledPosition,
        billboard: {
          image: iconUrl,
          width: dims.width,
          height: dims.height,
          scale: 1,
          verticalOrigin: VerticalOrigin.BOTTOM,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        label: {
          text: label ?? trackId,
          font: this.options.labelFont,
          fillColor: Color.WHITE,
          outlineWidth: 2,
          outlineColor: Color.BLACK,
          showBackground: true,
          backgroundColor: Color.BLACK.withAlpha(0.6),
          pixelOffset: new Cartesian2(0, dims.pixelOffsetY),
          show: labelShouldShow,
        },
      });
      this.ecefTracks.set(trackId, entity);
    } else {
      if (entity.position && typeof entity.position.addSample === "function") {
        entity.position.addSample(sampleTime, sampledPosition);
      } else {
        entity.position = sampledPosition;
      }
      if (entity.label) {
        entity.label.text = label ?? trackId;
        entity.label.pixelOffset = new Cartesian2(0, dims.pixelOffsetY);
        entity.label.show = labelShouldShow;
      }
      if (entity.billboard) {
        if (iconUrl && entity.billboard.image !== iconUrl) {
          entity.billboard.image = iconUrl;
        }
        entity.billboard.width = dims.width;
        entity.billboard.height = dims.height;
      }
    }
    return entity;
  }

  /**
   * Ensures a billboard exists for the given track id and appends the latest sample to its position history.
   */
  _upsertTrackEntity(trackId, worldPosition, label, sampleTime, className) {
    const entityId = `track-${trackId}`;
    let entity = this.tracks.get(trackId);
    let iconUrl;
    if (this.targetId === trackId) {
      className = "target";
      iconUrl = this._iconUrlFor("target");
    } else if (this.interceptorId === trackId) {
      iconUrl = this._iconUrlFor("interceptor");
    } else if (this.prioritized_id === trackId) {
      iconUrl = this._iconUrlFor(className + '_firstpri');
    } else {
      iconUrl = this._iconUrlFor(className);
    }

    const {position: projectedPosition, ground: groundPosition} =
      this._projectTrackPosition(worldPosition);
    const sampledPosition = Cartesian3.clone(projectedPosition ?? worldPosition);

    const dims = this._getBillboardDimsFor(className);
    const isClutter = String(className).toLowerCase() === "clutter";
    const labelShouldShow = !isClutter || !!this.options.showClutterLabels;

    if (!entity) {
      entity = this.entities.add({
        id: entityId,
        name: `Track ${trackId}`,
        position: sampledPosition,
        billboard: {
          image: iconUrl,
          width: dims.width,
          height: dims.height,
          scale: 1,
          verticalOrigin: VerticalOrigin.BOTTOM,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        label: {
          text: label ?? trackId,
          font: this.options.labelFont,
          fillColor: Color.WHITE,
          outlineWidth: 2,
          outlineColor: Color.BLACK,
          showBackground: true,
          backgroundColor: Color.BLACK.withAlpha(0.6),
          pixelOffset: new Cartesian2(0, dims.pixelOffsetY),
          show: labelShouldShow,
        },
      });
      this.tracks.set(trackId, entity);
    } else {
      if (entity.position && typeof entity.position.addSample === "function") {
        entity.position.addSample(sampleTime, sampledPosition);
      } else {
        entity.position = sampledPosition;
      }
      if (entity.label) {
        entity.label.text = label ?? trackId;
        entity.label.pixelOffset = new Cartesian2(0, dims.pixelOffsetY);
        entity.label.show = labelShouldShow;
      }
      if (entity.billboard) {
        if (iconUrl && entity.billboard.image !== iconUrl) {
          entity.billboard.image = iconUrl;
        }
        entity.billboard.width = dims.width;
        entity.billboard.height = dims.height;
      }
    }
    this._ensureTrackPolyline(trackId, entity);
    this._updateTrackGroundPosition(trackId, groundPosition, entity);
    return entity;
  }

  _ensureTrackPolyline(trackId, entity) {
    if (!entity) return;

    if (!entity._trackPolylineCallback) {
      entity._trackPolylineCallback = new CallbackProperty(
        (time, result) =>
          this._getTrackPolylinePositions(trackId, entity, time, result),
        false
      );
    }
    const isSelected = !!entity._isSelected;
    const baseColor = isSelected ? Color.RED.withAlpha(0.8) : Color.GRAY.withAlpha(0.8);

    if (!entity.polyline) {
      entity.polyline = {
        positions: entity._trackPolylineCallback,
        width: 3,
        clampToGround: false,
        material: baseColor,
        depthFailMaterial: baseColor,
      };
      return;
    }
    entity.polyline.positions = entity._trackPolylineCallback;
    entity.polyline.width = 3;
    entity.polyline.material = Color.WHITE.withAlpha(0.8) // baseColor;
    entity.polyline.depthFailMaterial = Color.WHITE.withAlpha(0.8) // baseColor;
  }

  _getTrackPolylinePositions(trackId, entity, time, result) {
    const groundPosition = this.trackGroundPositions.get(trackId);
    if (!groundPosition) return result;

    const sampleTime =
      time ?? this.viewer?.clock?.currentTime ?? JulianDate.now();
    const entityPosition = this._getEntityPosition(
      entity,
      sampleTime,
      this._polylinePositionScratch
    );
    if (!entityPosition) return result;

    if (!result) result = [];
    if (!result[0]) result[0] = new Cartesian3();
    if (!result[1]) result[1] = new Cartesian3();
    Cartesian3.clone(entityPosition, result[0]);
    Cartesian3.clone(groundPosition, result[1]);
    return result;
  }

  _getEntityPosition(entity, time, scratch) {
    if (!entity?.position) return null;
    if (typeof entity.position.getValue === "function") {
      return entity.position.getValue(time, scratch);
    }
    return entity.position;
  }

  _projectTrackPosition(worldPosition) {
    if (!worldPosition) {
      return {position: null, ground: null};
    }
    const scene = this.viewer?.scene;
    const globe = scene?.globe;
    const ellipsoid = globe?.ellipsoid;
    if (!ellipsoid) {
      return {position: Cartesian3.clone(worldPosition), ground: null};
    }

    const cartographic = ellipsoid.cartesianToCartographic(worldPosition);
    if (!cartographic) {
      return {position: Cartesian3.clone(worldPosition), ground: null};
    }

    const initialAltitude = Number.isFinite(cartographic.height)
      ? cartographic.height
      : undefined;
    const surfaceHeightSample =
      typeof globe?.getHeight === "function"
        ? globe.getHeight(cartographic)
        : undefined;
    const surfaceHeight = Number.isFinite(surfaceHeightSample)
      ? surfaceHeightSample
      : 0;
    const groundPosition = Cartesian3.fromRadians(
      cartographic.longitude,
      cartographic.latitude,
      surfaceHeight
    );

    const altitude =
      initialAltitude !== undefined ? initialAltitude : surfaceHeight;
    const adjustedHeight =
      altitude < surfaceHeight ? surfaceHeight + 20 : altitude;
    const adjustedPosition = Cartesian3.fromRadians(
      cartographic.longitude,
      cartographic.latitude,
      adjustedHeight
    );

    return {
      position: adjustedPosition,
      ground: groundPosition,
    };
  }

  _updateTrackGroundPosition(trackId, groundPosition, entity) {
    if (groundPosition) {
      const gp = Cartesian3.clone(groundPosition);
      this.trackGroundPositions.set(trackId, gp);
      if (entity?.polyline) entity.polyline.show = true;
      return;
    }
    this.trackGroundPositions.delete(trackId);
    if (entity?.polyline) entity.polyline.show = false;
  }

  _removeECEFTrack(trackId) {
    const entity = this.ecefTracks.get(trackId);
    if (entity) {
      this.entities.remove(entity);
      this.ecefTracks.delete(trackId);
    }
  }

  _removeTrack(trackId) {
    const entity = this.tracks.get(trackId);
    if (entity) {
      this.entities.remove(entity);
      this.tracks.delete(trackId);
      this.trackMetadata.delete(trackId);
      this.trackGroundPositions.delete(trackId);
      this._removeTrackHistory(trackId);
      if (this.viewer?.trackedEntity === entity) {
        this.viewer.trackedEntity = null;
      }
      if (this._selectedTrackId === trackId) {
        this._selectedTrackId = null;
      }
    }
  }

  _getTrackSummaries() {
    return Array.from(this.trackMetadata.entries()).map(([trackId, meta]) => ({
      trackId,
      riskScore: meta?.riskScore ?? 0.0,
      entityId: meta?.entityId ?? `track-${trackId}`,
      label: meta?.label ?? `Track ${trackId}`,
      // For legacy consumers expecting an iconKey, return the class name.
      iconKey: classIdToName(meta?.classification ?? "clutter"),
      className: meta?.className ?? "clutter",
      range: meta?.range ?? null,
      velocity: meta?.velocity ?? null,
      altitude: meta?.altitude ?? null,
    }));
  }

  clear() {
    Array.from(this.tracks.keys()).forEach((trackId) => this._removeTrack(trackId));
    if (this.platformEntity) {
      this.entities.remove(this.platformEntity);
      this.platformEntity = null;
    }
    this.platformTransform = null;
    this.trackMetadata.clear();
    this.trackGroundPositions.clear();

    // Clear history dots
    this._historyByTrack.forEach((_, trackId) => this._removeTrackHistory(trackId));
    this._historyByTrack.clear();
    if (this._historyCollection) {
      try {
        this.viewer.scene.primitives.remove(this._historyCollection);
      } catch (_) {
      }
      this._historyCollection = this.viewer.scene.primitives.add(
        new PointPrimitiveCollection()
      );
    }

    // Clear platform rings
    this._removePlatformRangeRings();
    this._platformGround = null;

    this._selectedTrackId = null;
  }

  _getSampleTime(message) {
    const timestamp = message?.timestamp;
    if (typeof timestamp === "number" && Number.isFinite(timestamp)) {
      const millis = timestamp > 1e12 ? timestamp : timestamp * 1000;
      return JulianDate.fromDate(new Date(millis));
    }
    if (this.viewer && this.viewer.clock && this.viewer.clock.currentTime) {
      return JulianDate.clone(this.viewer.clock.currentTime);
    }
    return JulianDate.now();
  }

  _applyTrackVisibility(entity, classification, trackIdFromCaller) {
    if (!entity) return;
    const trackId =
      trackIdFromCaller ??
      (typeof entity.id === "string" && entity.id.startsWith("track-")
        ? entity.id.slice(6)
        : null);

    if (!this._allowedClasses || this._allowedClasses.size === 0) {
      if (entity.show !== true) entity.show = true;
      if (trackId) this._setHistoryVisibility(trackId, true);
      return;
    }
    const show =
      this._allowedClasses.has(classification) ||
      this._allowedClasses.has(String(classification));
    if (entity.show !== show) entity.show = show;
    if (trackId) this._setHistoryVisibility(trackId, show);
  }

  // ========= History (dots) =========

  // ---------- History (dots) helpers ----------
  _recordHistory(trackId, worldPosition, isVisible = true) {
    if (!this.options.historyEnabled) return;
    if (!worldPosition) return;

    const {position: adjustedPos} = this._projectTrackPosition(worldPosition);
    const pos = adjustedPos ?? worldPosition;

    let entry = this._historyByTrack.get(trackId);
    if (!entry) {
      entry = {points: [], lastPos: null};
      this._historyByTrack.set(trackId, entry);
    }

    // Distance gate
    if (entry.lastPos) {
      const d = Cartesian3.distance(entry.lastPos, pos);
      if (Number.isFinite(d) && d < this.options.historyMinDistanceMeters) {
        return;
      }
    }
    entry.lastPos = Cartesian3.clone(pos);

    // base color depends on selection
    const isSelected = (trackId === this._selectedTrackId);
    const baseColor = isSelected ? Color.RED : Color.GRAY;

    // Draw dots with depth testing ON so billboards stay on top visually
    const p = this._historyCollection.add({
      position: pos,
      pixelSize: this.options.historyPointPixelSize,
      color: baseColor.withAlpha(0.9),
      show: !!isVisible,
      disableDepthTestDistance: 0.0, // so billboards draw on top
      // heightReference: HeightReference.CLAMP_TO_GROUND,
    });
    p._createdMs = Date.now();
    p._baseColor = baseColor;

    entry.points.push(p);

    // Trim
    const maxPts = this.options.historyMaxPointsPerTrack;
    while (entry.points.length > maxPts) {
      const old = entry.points.shift();
      try {
        this._historyCollection.remove(old);
      } catch {
      }
    }
  }

  _updateHistoryFading(nowMs = Date.now()) {
    if (!this.options.historyEnabled) return;
    const fadeMs = this.options.historyFadeMs;
    if (!Number.isFinite(fadeMs) || fadeMs <= 0) return;

    this._historyByTrack.forEach(({points}) => {
      for (const pt of points) {
        const age = Math.max(0, nowMs - (pt._createdMs ?? nowMs));
        const t = Math.min(1, age / fadeMs);
        const alpha = 0.9 * (1 - t);
        const base = pt._baseColor ?? Color.GRAY;
        const cur = pt.color ?? base;
        if (
          cur.alpha !== alpha ||
          cur.red !== base.red ||
          cur.green !== base.green ||
          cur.blue !== base.blue
        ) {
          pt.color = new Color(base.red, base.green, base.blue, alpha);
        }
      }
    });
  }

  _setHistoryVisibility(trackId, show) {
    const entry = this._historyByTrack.get(trackId);
    if (!entry) return;
    for (const pt of entry.points) pt.show = !!show;
  }

  _removeTrackHistory(trackId) {
    const entry = this._historyByTrack.get(trackId);
    if (!entry) return;
    for (const pt of entry.points) {
      try {
        this._historyCollection.remove(pt);
      } catch {
      }
    }
    this._historyByTrack.delete(trackId);
  }

  // ---------- Platform range rings (follow platform; clamp to ground) ----------

  _updatePlatformGroundFromPosition(platformPosition) {
    const scene = this.viewer?.scene;
    const globe = scene?.globe;
    const ellipsoid = globe?.ellipsoid;
    if (!ellipsoid || !platformPosition) {
      if (this._platformGround) {
        this._platformGround = null;
        this._refreshPlatformRangeRingPositions();
      }
      return;
    }
    const carto = ellipsoid.cartesianToCartographic(platformPosition);
    if (!carto) {
      if (this._platformGround) {
        this._platformGround = null;
        this._refreshPlatformRangeRingPositions();
      }
      return;
    }
    const next = Cartesian3.fromRadians(
      carto.longitude,
      carto.latitude,
      0,
      ellipsoid,
      this._platformRingWorldScratch
    );
    if (!this._platformGround) {
      this._platformGround = new Cartesian3();
      Cartesian3.clone(next, this._platformGround);
      this._refreshPlatformRangeRingPositions();
      return;
    }
    if (!Cartesian3.equalsEpsilon(this._platformGround, next, 0.01)) {
      Cartesian3.clone(next, this._platformGround);
      this._refreshPlatformRangeRingPositions();
    }
  }

  _ensurePlatformRangeRings() {
    if (!this.options.rangeRingsEnabled) {
      this._removePlatformRangeRings();
      return;
    }

    const want = Math.max(0, this.options.rangeRingCount | 0);
    const spacing = this.options.rangeRingSpacingMeters;
    const outlineWidth = this.options.rangeRingOutlineWidth;
    const color = this.options.rangeRingColor;

    if (!this._platformRingCollection || this._platformRingCollection.isDestroyed?.()) {
      this._platformRingCollection = this.viewer.scene.primitives.add(new PolylineCollection());
      this._platformRangeRings = [];
    }

    const colorMaterial = (baseColor) =>
      Material.fromType("Color", {color: Color.clone(baseColor, new Color())});

    for (let i = this._platformRangeRings.length; i < want; i++) {
      const material = colorMaterial(color);
      const polyline = this._platformRingCollection.add({
        positions: [],
        width: outlineWidth,
        material,
        arcType: ArcType.NONE,
        show: true,
      });
      this._platformRangeRings.push({
        polyline,
        material,
        radius: (i + 1) * spacing,
        positions: [],
      });
    }

    for (let i = 0; i < want; i++) {
      const entry = this._platformRangeRings[i];
      const nextRadius = (i + 1) * spacing;
      entry.radius = nextRadius;
      if (entry.polyline.width !== outlineWidth) {
        entry.polyline.width = outlineWidth;
      }
      if (entry.material?.uniforms?.color) {
        Color.clone(color, entry.material.uniforms.color);
      } else {
        entry.material = colorMaterial(color);
        entry.polyline.material = entry.material;
      }
      entry.polyline.show = true;
    }

    for (let j = want; j < this._platformRangeRings.length; j++) {
      const entry = this._platformRangeRings[j];
      if (entry?.polyline && this._platformRingCollection) {
        try {
          this._platformRingCollection.remove(entry.polyline);
        } catch (_) {
        }
      }
      entry.material = null;
    }
    this._platformRangeRings.length = want;

    this._refreshPlatformRangeRingPositions();
  }

  _removePlatformRangeRings() {
    if (this._platformRangeRings?.length) {
      for (const entry of this._platformRangeRings) {
        if (entry?.polyline && this._platformRingCollection) {
          try {
            this._platformRingCollection.remove(entry.polyline);
          } catch (_) {
          }
        }
        entry.material = null;
      }
      this._platformRangeRings.length = 0;
    }
    if (this._platformRingCollection && !this._platformRingCollection.isDestroyed?.()) {
      try {
        this.viewer.scene.primitives.remove(this._platformRingCollection);
      } catch (_) {
      }
    }
    this._platformRingCollection = null;
  }

  _refreshPlatformRangeRingPositions() {
    if (!this._platformRangeRings?.length) return;
    if (!this._platformRingCollection) return;

    if (!this._platformGround) {
      for (const entry of this._platformRangeRings) {
        if (entry?.polyline) entry.polyline.show = false;
      }
      return;
    }

    const scene = this.viewer?.scene;
    const ellipsoid = scene?.globe?.ellipsoid;
    if (!ellipsoid) return;

    const configuredSegments = Number(this.options.rangeRingSegments);
    const segments = Math.max(
      16,
      Number.isFinite(configuredSegments) && configuredSegments > 0
        ? Math.floor(configuredSegments)
        : 128
    );

    const frame = Transforms.eastNorthUpToFixedFrame(
      this._platformGround,
      ellipsoid,
      this._platformRingFrameScratch
    );

    const localScratch = this._platformRingLocalScratch;
    const worldScratch = this._platformRingWorldScratch;
    const elevation = this.options.rangeRingElevation ?? 1;

    for (const entry of this._platformRangeRings) {
      if (!entry?.polyline) {
        continue;
      }

      const positions = entry.positions ?? [];
      const requiredLength = segments + 1;
      if (positions.length < requiredLength) {
        for (let i = positions.length; i < requiredLength; i++) {
          positions[i] = new Cartesian3();
        }
      }

      for (let i = 0; i <= segments; i++) {
        const angle = (i / segments) * Math.PI * 2;
        localScratch.x = Math.cos(angle) * entry.radius;
        localScratch.y = Math.sin(angle) * entry.radius;
        localScratch.z = elevation;
        Matrix4.multiplyByPoint(frame, localScratch, worldScratch);
        Cartesian3.clone(worldScratch, positions[i]);
      }

      positions.length = requiredLength;

      entry.positions = positions;
      entry.polyline.positions = positions;
      entry.polyline.arcType = ArcType.NONE;
      entry.polyline.show = true;
    }
  }

  // ---------- Selection highlight ----------

  _applySelectionHighlight(nextTrackId) {
    const prev = this._selectedTrackId;
    if (prev === nextTrackId) return;

    // de-highlight previous
    if (prev) {
      this._setHistoryBaseColor(prev, Color.GRAY);
      this._setPolylineColor(prev, Color.GRAY.withAlpha(0.8));
      const prevEnt = this.tracks.get(prev);
      if (prevEnt) prevEnt._isSelected = false;
    }

    // highlight new
    this._selectedTrackId = nextTrackId || null;
    if (this._selectedTrackId) {
      this._setHistoryBaseColor(this._selectedTrackId, Color.RED);
      this._setPolylineColor(this._selectedTrackId, Color.RED.withAlpha(0.8));
      const ent = this.tracks.get(this._selectedTrackId);
      if (ent) ent._isSelected = true;
    }
  }

  _setHistoryBaseColor(trackId, baseColor) {
    const entry = this._historyByTrack.get(trackId);
    if (!entry) return;
    const now = Date.now();
    for (const pt of entry.points) {
      pt._baseColor = baseColor;
      // immediately update its displayed color to the same age-based alpha
      const t = this.options.historyFadeMs > 0
        ? Math.min(1, (now - (pt._createdMs ?? now)) / this.options.historyFadeMs)
        : 0;
      const alpha = 0.9 * (1 - t);
      pt.color = new Color(baseColor.red, baseColor.green, baseColor.blue, alpha);
    }
  }

  _setPolylineColor(trackId, color) {
    const ent = this.tracks.get(trackId);
    if (ent?.polyline) {
      ent.polyline.material = color;
      ent.polyline.depthFailMaterial = color;
    }
  }

  // ========= Sizing helper =========

  _getBillboardDimsFor(className) {
    const base = this.options.trackBillboardSize;
    let scale;
    if (String(className).toLowerCase() === "clutter") {
      scale = this.options.clutterScale;
    } else if (String(className).toLowerCase() === "target") {
      scale = 1.3;
    } else {
      scale = 1.;
    }
    const size = Math.max(10, Math.round(base * scale));
    return {width: size, height: size, pixelOffsetY: -(size + 4)};
  }

  resetMapBorder() {
    resetBorder();
    this.overwriteTrackBorder = false;
    if (this.tracks.size === 0) {
      setMapBorder("#00ff00");
    } else {
      const elapsed = Date.now() - this.lastNewTrackTime;
      if (elapsed > 2000) {
        setMapBorder("orange");
      } else {
        setPulsatingBorder("red", "orange");
      }
    }
  }
}
