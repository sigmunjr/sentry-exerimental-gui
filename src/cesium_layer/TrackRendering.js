import {
    Cartesian2,
    Cartesian3,
    CallbackProperty,
    Color,
    Matrix4,
    Quaternion,
    JulianDate,
    VerticalOrigin,
  PointPrimitiveCollection,
  HeightReference,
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

export default class TrackRendering {
  constructor(viewer, options = {}) {
    if (!viewer || !viewer.entities) {
      throw new Error("TrackRendering requires a Cesium Viewer instance");
    }
    this.viewer = viewer;
    this.entities = viewer.entities;

    // Entities and metadata
    this.tracks = new Map();                 // trackId -> entity
    this.trackMetadata = new Map();          // trackId -> {entityId, label, iconKey, classification, lastUpdateMs, firstSeenMs}
    this.trackGroundPositions = new Map();   // trackId -> ground Cartesian3
    this.platformEntity = null;
    this._polylinePositionScratch = new Cartesian3();
    this.previousTrackIds = new Set();
    this.lastNewTrackTime = 0;

    this.options = {
      // visuals
      pointSize: 12,
      trackColor: Color.PINK,
      trackOutlineColor: Color.BLACK,
      labelFont: "14px sans-serif",
      labelOffset: new Cartesian2(0, -20),
      platformColor: Color.YELLOW,

      // lifetimes / TTL
      trackTtlMs: options.trackTtlMs ?? 8000, // remove if no update within 8s

      // history (dots)
      historyEnabled: options.historyEnabled ?? true,
      historyMaxPointsPerTrack: options.historyMaxPointsPerTrack ?? 60,
      historyPointPixelSize: options.historyPointPixelSize ?? 6,
      historyMinDistanceMeters: options.historyMinDistanceMeters ?? 5,
      historyFadeMs: options.historyFadeMs ?? 15000,

      // billboard sizing
      trackBillboardSize: options.trackBillboardSize ?? 40, // px
      clutterScale: options.clutterScale ?? 0.6,            // clutter smaller

      // platform range rings
      rangeRingsEnabled: options.rangeRingsEnabled ?? true,
      rangeRingSpacingMeters: options.rangeRingSpacingMeters ?? 200,
      rangeRingCount: options.rangeRingCount ?? 10,
      rangeRingOutlineWidth: options.rangeRingOutlineWidth ?? 4,
      rangeRingColor: options.rangeRingColor ?? Color.GRAY.withAlpha(0.8),

      // NEW: toggle for showing clutter labels
      showClutterLabels: options.showClutterLabels ?? false,

      ...options,
    };

    // filtering state: null = show all; otherwise Set of allowed classes (number or string)
    this._allowedClasses = null;

    // point history storage
    this._historyByTrack = new Map(); // trackId -> {points: PointPrimitive[], lastPos: Cartesian3}
    this._historyCollection = this.viewer.scene.primitives.add(
      new PointPrimitiveCollection()
    );

    // selection highlight
    this._selectedTrackId = null;
    if (this.viewer?.selectedEntityChanged?.addEventListener) {
      this.viewer.selectedEntityChanged.addEventListener((entity) => {
        const nextId =
          entity?.id && String(entity.id).startsWith("track-")
            ? String(entity.id).slice(6)
            : null;
        this._applySelectionHighlight(nextId);
      });
    }

    // platform-centric rings
    this._platformGround = null;      // Cartesian3 on ellipsoid/terrain under platform
    this._platformRangeRings = [];    // ring entities centered on platform

    // Keep rings synced with platform even if no tracker_pos arrives this tick
    if (this.viewer?.clock?.onTick?.addEventListener) {
      this.viewer.clock.onTick.addEventListener(() => {
        if (this.platformEntity?.position) {
          const time = this.viewer.clock.currentTime;
          const p = typeof this.platformEntity.position.getValue === "function"
            ? this.platformEntity.position.getValue(time)
            : this.platformEntity.position;
          this._updatePlatformGroundFromPosition(p);
        }
      });
    }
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
  setShowClutterLabels(show) {
    this.options.showClutterLabels = !!show;

    // Apply immediately to existing clutter tracks
    this.tracks.forEach((entity, trackId) => {
      const meta = this.trackMetadata.get(trackId);
      const classVal = meta?.classification;
      const className = String(
        typeof classVal === "number"
          ? ({0:"clutter",1:"person",2:"vehicle",3:"uav",4:"airplane",5:"bird",6:"helicopter",7:"boat"}[classVal] ?? "clutter")
          : classVal ?? "clutter"
      ).toLowerCase();

      if (className === "clutter" && entity?.label) {
        entity.label.show = !!this.options.showClutterLabels;
      }
    });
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


    if (Array.isArray(message.tracker_pos)) {
      const platformPosition = Cartesian3.fromArray(message.tracker_pos);
      this._upsertPlatformEntity(platformPosition, message.tracker_id || "platform");
      this.platformFrame = frame;
    }
    const currentTrackIds = new Set();
    const now = Date.now();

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
        console.warn("[TrackRendering] Skipping track with zero position:", id, positionArray);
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
      const iconDescriptor = getTargetIconDescriptor(labelName, { variant: "hostile" });

/*

        const isUAV =
            (typeof object.label === "number" && object.label === 3) ||
            String(labelName).toLowerCase() === "uav";

        const label = `${labelName} (${object.id ?? id})`;
        const iconDescriptor = getTargetIconDescriptor(labelName, {
            variant: isUAV ? "hostile" : "friendly",
        });
*/

        const entity = this._upsertTrackEntity(
        id,
        worldPosition,
        label,
        sampleTime,
        iconDescriptor,
        labelName // for size and label toggle
      );
      if (!entity) return;

      // preserve firstSeenMs across updates
        const prevMeta = this.trackMetadata.get(id);
        const firstSeenMs = prevMeta?.firstSeenMs ?? Date.now();

        seenIds.add(id);
        this.trackMetadata.set(id, {
            entityId: entity.id,
            label,
            iconKey: iconDescriptor.key,
            classification: object.label ?? 0, // number or string
            lastUpdateMs: Date.now(),
        firstSeenMs,
        });

      // Add a small history dot at this position (selected track red, others grey), respecting depth so billboards are on top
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

    // --- TTL sweep for stale tracks (haven't updated within trackTtlMs) ---
    const nowMs = Date.now();
    if (Number.isFinite(this.options.trackTtlMs) && this.options.trackTtlMs > 0) {
      const stale = [];
      this.trackMetadata.forEach((meta, trackId) => {
        if (!meta?.lastUpdateMs) return;
        if (nowMs - meta.lastUpdateMs > this.options.trackTtlMs) stale.push(trackId);
      });
      stale.forEach((trackId) => this._removeTrack(trackId));
    }

    // Fade history dots a bit each tick
    this._updateHistoryFading();

    // Border color logic after pruning
    if (this.tracks.size === 0) {
      setMapBorder("#00ff00"); // green when no tracks
    } else {
      const elapsed = nowMs - this.lastNewTrackTime;
      if (elapsed > 2000) setMapBorder("orange");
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
    return posCartesian; // already world/ECEF
  }

  _upsertPlatformEntity(position /*, trackerId */) {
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

    // Update ground position and ensure rings now
    const time = this.viewer?.clock?.currentTime;
    const p = typeof this.platformEntity.position.getValue === "function"
      ? this.platformEntity.position.getValue(time)
      : this.platformEntity.position;
    this._updatePlatformGroundFromPosition(p);
    this._ensurePlatformRangeRings();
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
          show: labelShouldShow, // ← respects clutter toggle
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
        entity.label.show = labelShouldShow; // ← update on changes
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
        false
      );
    }
    const isSelected = !!entity._isSelected;
    const baseColor = isSelected ? Color.RED.withAlpha(0.8) : Color.GRAY.withAlpha(0.8);

    if (!entity.polyline) {
      entity.polyline = {
        positions: entity._trackPolylineCallback,
        width: 3,
        clampToGround: false,                 // 3D space
        material: baseColor,                  // normal
        depthFailMaterial: baseColor,         // when occluded
      };
      return;
    }
    entity.polyline.positions = entity._trackPolylineCallback;
    entity.polyline.width = 3;
    entity.polyline.material = baseColor;
    entity.polyline.depthFailMaterial = baseColor;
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

      entityId: meta?.entityId ?? `track-${trackId}`,
      label: meta?.label ?? `Track ${trackId}`,
      iconKey: meta?.iconKey ?? null,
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
      } catch (_) {}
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

  // ---------- Icon sizing helper ----------
  _getBillboardDimsFor(className) {
    const base = this.options.trackBillboardSize;
    const isClutter = String(className).toLowerCase() === "clutter";
    const scale = isClutter ? this.options.clutterScale : 1.0;
    const size = Math.max(10, Math.round(base * scale)); // keep reasonable
    return { width: size, height: size, pixelOffsetY: -(size + 4) };
  }

  // ---------- History (dots) helpers ----------
  _recordHistory(trackId, worldPosition, isVisible = true) {
        if (!this.options.historyEnabled) return;
        if (!worldPosition) return;

        const { position: adjustedPos } = this._projectTrackPosition(worldPosition);
        const pos = adjustedPos ?? worldPosition;

        let entry = this._historyByTrack.get(trackId);
        if (!entry) {
            entry = { points: [], lastPos: null };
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
      disableDepthTestDistance: 0.0, // respect depth
        });
        p._createdMs = Date.now();
    p._baseColor = baseColor;

        entry.points.push(p);

    // Trim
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
      try { this._historyCollection.remove(pt); } catch (_) {}
    }
    this._historyByTrack.delete(trackId);
  }

  // ---------- Platform range rings (follow platform; clamp to ground) ----------

  _updatePlatformGroundFromPosition(platformPosition) {
    const scene = this.viewer?.scene;
    const globe = scene?.globe;
    const ellipsoid = globe?.ellipsoid;
    if (!ellipsoid || !platformPosition) {
      this._platformGround = null;
      return;
    }
    const carto = ellipsoid.cartesianToCartographic(platformPosition);
    if (!carto) {
      this._platformGround = null;
      return;
    }
    // place on ellipsoid; clamping is handled by HeightReference
    this._platformGround = Cartesian3.fromRadians(carto.longitude, carto.latitude, 0);
  }

  _ensurePlatformRangeRings() {
    if (!this.options.rangeRingsEnabled) return;

    const want = Math.max(0, this.options.rangeRingCount | 0);
    const spacing = this.options.rangeRingSpacingMeters;
    const outlineWidth = this.options.rangeRingOutlineWidth;
    const color = this.options.rangeRingColor;

    for (let i = 0; i < want; i++) {
      const radius = (i + 1) * spacing;
      if (!this._platformRangeRings[i]) {
        // Use a dynamic position that follows the platform each tick
        const posCallback = new CallbackProperty(() => {
          const pe = this.platformEntity;
          if (pe?.position) {
            const time = this.viewer?.clock?.currentTime;
            const p = typeof pe.position.getValue === "function"
              ? pe.position.getValue(time)
              : pe.position;
            this._updatePlatformGroundFromPosition(p);
          }
          // Nudge 1 meter above ellipsoid so outline is always visible even with Terrain.NONE
          if (this._platformGround) {
            const g = this._platformGround;
            return new Cartesian3(g.x, g.y, g.z);
          }
          return this.platformEntity?.position ?? undefined;
        }, false);

        const ring = this.entities.add({
          position: posCallback,
          ellipse: {
            semiMajorAxis: radius,
            semiMinorAxis: radius,
            height: 1,                    // draw slightly above ellipsoid
            material: Color.TRANSPARENT,
            outline: true,
            outlineColor: color,
            outlineWidth,
            granularity: Math.PI/180 / 4
          },
        });
        this._platformRangeRings[i] = ring;
      } else {
        const ring = this._platformRangeRings[i];
        ring.ellipse.semiMajorAxis = radius;
        ring.ellipse.semiMinorAxis = radius;
        ring.ellipse.outlineColor = color;
        ring.ellipse.outlineWidth = outlineWidth;
        ring.ellipse.height = 1;
        ring.show = true;
      }
    }

    // remove extras if count decreased
    for (let j = want; j < this._platformRangeRings.length; j++) {
      try { this.entities.remove(this._platformRangeRings[j]); } catch (_) {}
  }
    this._platformRangeRings.length = want;
  }

  _removePlatformRangeRings() {
    for (const r of this._platformRangeRings) {
      try { this.entities.remove(r); } catch (_) {}
    }
    this._platformRangeRings.length = 0;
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
      const age = Math.max(0, now - (pt._createdMs ?? now));
      const t = this.options.historyFadeMs > 0 ? Math.min(1, age / this.options.historyFadeMs) : 0;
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
}
