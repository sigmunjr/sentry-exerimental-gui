import {
    Cartesian2,
    Cartesian3,
    CallbackProperty,
    Color,
    Matrix4,
    Quaternion,
    JulianDate,
    VerticalOrigin,
  PointPrimitiveCollection, // <-- for history dots
} from "cesium";
import {
  getPlatformIconDescriptor,
  getTargetIconDescriptor,
} from "../target_icons/iconRegistry.js";

/**
 * Changes border color when a new UAV is detected and tracked
 *
 */
function setMapBorder(color) {
  const container = document.getElementById("cesiumContainer");
  if (container) {
    container.style.borderColor = color;
    container.style.boxShadow = `0 0 15px ${color}`;
  }
}


const UNIT_SCALE = new Cartesian3(1, 1, 1);
/**
 * Manages Cesium entities representing the platform and tracked objects.
 * Converts incoming websocket payloads into world-space billboards and polylines.
 */
export default class TrackRendering {
  constructor(viewer, options = {}) {
    if (!viewer || !viewer.entities) {
      throw new Error("TrackRendering requires a Cesium Viewer instance");
    }
    this.viewer = viewer;
    this.entities = viewer.entities;
    this.tracks = new Map();
    this.trackMetadata = new Map();
    this.trackGroundPositions = new Map();
    this.platformEntity = null;
    this._polylinePositionScratch = new Cartesian3();
    this.previousTrackIds = new Set();
    this.lastNewTrackTime = 0;

    this.options = {
      pointSize: 12,
      trackColor: Color.PINK,
      trackOutlineColor: Color.BLACK,
      labelFont: "14px sans-serif",
      labelOffset: new Cartesian2(0, -20),
      platformColor: Color.YELLOW,
      trackTtlMs: options.trackTtlMs ?? 8000, // remove if no update within 8s

      // --- history (dots) options ---
      historyEnabled: options.historyEnabled ?? true,
      historyMaxPointsPerTrack: options.historyMaxPointsPerTrack ?? 60,
      historyPointPixelSize: options.historyPointPixelSize ?? 6,
      historyMinDistanceMeters: options.historyMinDistanceMeters ?? 5,
      historyFadeMs: options.historyFadeMs ?? 15000,

      // --- icon sizing ---
      trackBillboardSize: options.trackBillboardSize ?? 40, // px
      clutterScale: options.clutterScale ?? 0.6,            // clutter smaller

      ...options,
    };

    // filtering state: null = show all; otherwise Set of allowed classes (number or string)
    this._allowedClasses = null;

    // point history storage
    this._historyByTrack = new Map(); // trackId -> {points: PointPrimitive[], lastPos: Cartesian3}
    this._historyCollection = this.viewer.scene.primitives.add(
      new PointPrimitiveCollection()
    );
  }

  /**
   * Public API: set allowed classes for filtering (e.g., new Set([1, "uav"]))
   */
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


    if (Array.isArray(message.tracker_pos)) {
      const platformPosition = Cartesian3.fromArray(message.tracker_pos);
      this._upsertPlatformEntity(
        platformPosition,
        message.tracker_id || "platform",
      );
      this.platformFrame = frame;
    }
    const currentTrackIds = new Set();
    const now = Date.now();

    message.objects.forEach((object) => {
      const id = object.id ?? object.track_id;
      const positionArray = object.pos ?? object.position;

      // Skip if no id or invalid position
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
            setMapBorder("red");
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
        console.warn(
          `[TrackRendering] Skipping track with zero position:`,
          id,
          positionArray,
        );
        return;
      }

      // Convert to world position (already in ECEF)
      const worldPosition = this._toWorldPosition(positionArray, frame);
      if (!worldPosition) return;

      // --- Map numeric labels to icon names ---
      const labelToIconLabel = {
        0: "clutter",
        1: "person",
        2: "vehicle",
        3: "uav",
        4: "airplane",
        5: "bird",
        6: "helicopter",
        7: "boat",
      };

      // If `object.label` is numeric, convert to string name
      let labelName = "clutter";
      if (typeof object.label === "number") {
        labelName = labelToIconLabel[object.label] ?? "clutter";
      } else if (typeof object.label === "string") {
        labelName = object.label;
      }

      const label = `${labelName} (${object.id ?? id})`;
      const iconDescriptor = getTargetIconDescriptor(labelName, {
        variant: "hostile",
      });

      const entity = this._upsertTrackEntity(
        id,
        worldPosition,
        label,
        sampleTime,
        iconDescriptor,
        labelName, // pass class name so we can size billboards
      );
      if (!entity) return;

        seenIds.add(id);
        this.trackMetadata.set(id, {
            entityId: entity.id,
            label,
            iconKey: iconDescriptor.key,
        classification: object.label ?? 0, // number or string
        lastUpdateMs: Date.now(),
        });

      // Add a small history dot at this position (grey)
      this._recordHistory(id, worldPosition, sampleTime, entity.show);

      // Apply visibility based on class filter
      this._applyTrackVisibility(entity, object.label ?? 0, id);
    });

    // --- prune missing tracks (ids not seen in this message) ---
    const toRemove = [];
    this.tracks.forEach((entity, trackId) => {
      if (!seenIds.has(trackId)) {
        toRemove.push(trackId);
      }
    });
    toRemove.forEach((trackId) => this._removeTrack(trackId));

    // --- TTL sweep for stale tracks (haven't updated within trackTtlMs) ---
    const nowMs = Date.now();
    if (Number.isFinite(this.options.trackTtlMs) && this.options.trackTtlMs > 0) {
      const stale = [];
      this.trackMetadata.forEach((meta, trackId) => {
        if (!meta?.lastUpdateMs) return;
        if (nowMs - meta.lastUpdateMs > this.options.trackTtlMs) {
          stale.push(trackId);
        }
      });
      stale.forEach((trackId) => this._removeTrack(trackId));
    }

    // Fade history dots a bit each tick
    this._updateHistoryFading();

    // Border color logic after pruning
    if (this.tracks.size === 0) {
      setMapBorder("#00ff00"); // green when no tracks
    } else {
      const elapsed = now - this.lastNewTrackTime;
      if (elapsed > 2000) {
        setMapBorder("orange"); // orange if >2000 ms since last new track
      }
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
      return Matrix4.multiplyByPoint(
        this.platformTransform,
        posCartesian,
        new Cartesian3(),
      );
    }

    // ECEF/world frame or unknown frame: return as-is
    return posCartesian;
  }

  /**
   * Creates the platform billboard if missing, otherwise nudges it to the new location.
   */
  _upsertPlatformEntity(position, trackerId) {
    if (!this.platformEntity) {
      const platformIcon = getPlatformIconDescriptor();
      this.platformEntity = this.entities.add({
        id: "platform",
        name: "Platform",
        position,
        billboard: {
          image: platformIcon.url,
          width: 52,
          height: 52,
          scale: 1,
          verticalOrigin: VerticalOrigin.BOTTOM,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        label: {
          text: "Platform",
          fillColor: Color.BLACK,
          showBackground: true,
          backgroundColor: this.options.platformColor.withAlpha(0.7),
          font: this.options.labelFont,
          pixelOffset: new Cartesian2(0, -66),
        },
      });
    } else {
      this.platformEntity.position = position;
      if (this.platformEntity.billboard) {
        this.platformEntity.billboard.image = getPlatformIconDescriptor().url;
      }
    }
  }

  /**
   * Ensures a billboard exists for the given track id and appends the latest sample to its position history.
   */
  _upsertTrackEntity(trackId, worldPosition, label, sampleTime, iconDescriptor, className) {
    const entityId = `track-${trackId}`;
    let entity = this.tracks.get(trackId);
    const icon = iconDescriptor ?? getTargetIconDescriptor(label);
    const { position: projectedPosition, ground: groundPosition } =
      this._projectTrackPosition(worldPosition);
    const sampledPosition = Cartesian3.clone(
      projectedPosition ?? worldPosition,
    );

    const dims = this._getBillboardDimsFor(className);

    if (!entity) {
      entity = this.entities.add({
        id: entityId,
        name: `Track ${trackId}`,
        position: sampledPosition,
        billboard: {
          image: icon.url,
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
        },
      });
      this.tracks.set(trackId, entity);
    } else {
      if (entity.position && typeof entity.position.addSample === "function") {
        // If the position is a SampledPositionProperty, update it
        entity.position.addSample(sampleTime, sampledPosition);
      } else {
        // Otherwise just set the Cartesian3 directly
        entity.position = sampledPosition;
      }
      if (entity.label) {
        entity.label.text = label ?? trackId;
        entity.label.pixelOffset = new Cartesian2(0, dims.pixelOffsetY);
      }
      if (entity.billboard) {
        if (icon.url && entity.billboard.image !== icon.url) {
        entity.billboard.image = icon.url;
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
        false,
      );
    }
    if (!entity.polyline) {
      entity.polyline = {
        positions: entity._trackPolylineCallback,
        width: 4,
        material: Color.GRAY.withAlpha(0.6), // grey ground line
      };
      return;
    }
    entity.polyline.positions = entity._trackPolylineCallback;
    entity.polyline.width = entity.polyline.width ?? 2;
    entity.polyline.material = Color.GRAY.withAlpha(0.6);
  }

  _getTrackPolylinePositions(trackId, entity, time, result) {
    const groundPosition = this.trackGroundPositions.get(trackId);
    if (!groundPosition) {
      return result;
    }
    const sampleTime =
      time ?? this.viewer?.clock?.currentTime ?? JulianDate.now();
    const entityPosition = this._getEntityPosition(
      entity,
      sampleTime,
      this._polylinePositionScratch,
    );
    if (!entityPosition) {
      return result;
    }
    if (!result) {
      result = [];
    }
    if (!result[0]) {
      result[0] = new Cartesian3();
    }
    if (!result[1]) {
      result[1] = new Cartesian3();
    }
    Cartesian3.clone(entityPosition, result[0]);
    Cartesian3.clone(groundPosition, result[1]);
    return result;
  }

  _getEntityPosition(entity, time, scratch) {
    if (!entity?.position) {
      return null;
    }
    if (typeof entity.position.getValue === "function") {
      return entity.position.getValue(time, scratch);
    }
    return entity.position;
  }

  /**
   * Pushes a 3D sample to the surface so we can draw a line-of-sight polyline down to the ground.
   */
  _projectTrackPosition(worldPosition) {
    if (!worldPosition) {
      return { position: null, ground: null };
    }
    const scene = this.viewer?.scene;
    const globe = scene?.globe;
    const ellipsoid = globe?.ellipsoid;
    if (!ellipsoid) {
      return { position: Cartesian3.clone(worldPosition), ground: null };
    }

    const cartographic = ellipsoid.cartesianToCartographic(worldPosition);
    if (!cartographic) {
      return { position: Cartesian3.clone(worldPosition), ground: null };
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
      surfaceHeight,
    );

    const altitude =
      initialAltitude !== undefined ? initialAltitude : surfaceHeight;
    const adjustedHeight =
      altitude < surfaceHeight ? surfaceHeight + 20 : altitude;
    const adjustedPosition = Cartesian3.fromRadians(
      cartographic.longitude,
      cartographic.latitude,
      adjustedHeight,
    );

    return {
      position: adjustedPosition,
      ground: groundPosition,
    };
  }

  _updateTrackGroundPosition(trackId, groundPosition, entity) {
    if (groundPosition) {
      this.trackGroundPositions.set(trackId, Cartesian3.clone(groundPosition));
      if (entity?.polyline) {
        entity.polyline.show = true;
      }
      return;
    }
    this.trackGroundPositions.delete(trackId);
    if (entity?.polyline) {
      entity.polyline.show = false;
    }
  }

  _removeTrack(trackId) {
    const entity = this.tracks.get(trackId);
    if (entity) {
      this.entities.remove(entity);
      this.tracks.delete(trackId);
      this.trackMetadata.delete(trackId);
      this.trackGroundPositions.delete(trackId);
      this._removeTrackHistory(trackId); // remove dots
      if (this.viewer?.trackedEntity === entity) {
        this.viewer.trackedEntity = null;
      }
    }
  }

  _getTrackSummaries() {
    return Array.from(this.trackMetadata.entries()).map(([trackId, meta]) => ({
      trackId,

      entityId: meta?.entityId ?? `track-${trackId}`,
      label: meta?.label ?? `Track ${trackId}`,
      iconKey: meta?.iconKey ?? null,
    }));
  }

  clear() {
    Array.from(this.tracks.keys()).forEach((trackId) =>
      this._removeTrack(trackId),
    );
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
      } catch (_) {}
      this._historyCollection = this.viewer.scene.primitives.add(
        new PointPrimitiveCollection()
      );
    }
  }

  /**
   * Chooses a timestamp for the latest sample so Cesium can interpolate motion correctly.
   */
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

  /**
   * Internal: toggle entity visibility based on current class filter.
   * Also toggles history dots for that track.
   */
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

  // ---------- Icon sizing helper ----------
  _getBillboardDimsFor(className) {
    const base = this.options.trackBillboardSize;
    const isClutter = String(className).toLowerCase() === "clutter";
    const scale = isClutter ? this.options.clutterScale : 1.0;
    const size = Math.max(10, Math.round(base * scale)); // don’t let it get too tiny
    // label sits just above icon; negative Y moves label upward
    return { width: size, height: size, pixelOffsetY: -(size + 4) };
  }

  // ---------- History (dots) helpers ----------

  _recordHistory(trackId, worldPosition, sampleTime, isVisible = true) {
    if (!this.options.historyEnabled) return;
    if (!worldPosition) return;

    const { position: adjustedPos } = this._projectTrackPosition(worldPosition);
    const pos = adjustedPos ?? worldPosition;

    let entry = this._historyByTrack.get(trackId);
    if (!entry) {
      entry = { points: [], lastPos: null };
      this._historyByTrack.set(trackId, entry);
    }

    // Distance gate to avoid dense speckling
    if (entry.lastPos) {
      const d = Cartesian3.distance(entry.lastPos, pos);
      if (Number.isFinite(d) && d < this.options.historyMinDistanceMeters) {
        return;
      }
    }
    entry.lastPos = Cartesian3.clone(pos);

    // Create the dot (grey)
    const p = this._historyCollection.add({
      position: pos,
      pixelSize: this.options.historyPointPixelSize,
        color: Color.GRAY.withAlpha(0.9),
      show: !!isVisible,
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
    });
    p._createdMs = Date.now();

    entry.points.push(p);

    // Trim excess
    const maxPts = this.options.historyMaxPointsPerTrack;
    while (entry.points.length > maxPts) {
      const old = entry.points.shift();
      try { this._historyCollection.remove(old); } catch (_) {}
    }
  }

  _updateHistoryFading(nowMs = Date.now()) {
    if (!this.options.historyEnabled) return;
    const fadeMs = this.options.historyFadeMs;
    if (!Number.isFinite(fadeMs) || fadeMs <= 0) return;

    this._historyByTrack.forEach(({ points }) => {
      for (const pt of points) {
        const age = Math.max(0, nowMs - (pt._createdMs ?? nowMs));
        const t = Math.min(1, age / fadeMs); // 0..1
        const alpha = 0.9 * (1 - t);         // fade 0.9 -> 0
        const c = pt.color ?? Color.GRAY;
        if (c.alpha !== alpha) {
          pt.color = new Color(c.red, c.green, c.blue, alpha);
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
      try { this._historyCollection.remove(pt); } catch (_) {}
    }
    this._historyByTrack.delete(trackId);
  }
}
