import {
    Cartesian2,
    Cartesian3,
    CallbackProperty,
    Color,
    Matrix4,
    Quaternion,
    JulianDate,
    VerticalOrigin,
} from "cesium";
import {
    getPlatformIconDescriptor,
    getTargetIconDescriptor,
} from "../target_icons/iconRegistry.js";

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
        this.options = {
            pointSize: 12,
            trackColor: Color.PINK,
            trackOutlineColor: Color.BLACK,
            labelFont: "14px sans-serif",
            labelOffset: new Cartesian2(0, -20),
            platformColor: Color.YELLOW,
            ...options,
        };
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

        console.log("message", message);
        if (Array.isArray(message.tracker_pos)) {
            const platformPosition = Cartesian3.fromArray(message.tracker_pos);
            this._upsertPlatformEntity(platformPosition, message.tracker_id || "platform");
            this.platformFrame = frame;
        }

        message.objects.forEach((object) => {
            const id = object.id ?? object.track_id;
            const positionArray = object.pos ?? object.position;

            // Skip if no id or invalid position
            if (!id || !positionArray) return;

            // Skip positions that are all zeros
            const isZeroPosition =
                (positionArray instanceof Cartesian3 &&
                    positionArray.x === 0 && positionArray.y === 0 && positionArray.z === 0) ||
                (Array.isArray(positionArray) &&
                    positionArray[0] === 0 && positionArray[1] === 0 && positionArray[2] === 0);

            if (isZeroPosition) {
                console.warn(`[TrackRendering] Skipping track with zero position:`, id, positionArray);
                return;
            }

            // Convert to world position (already in ECEF)
            const worldPosition = this._toWorldPosition(positionArray, frame);
            if (!worldPosition) return;

            //const label = typeof object.label === "number" ? `Class ${object.label}` : (object.label ?? `Track ${id}`);
            //const iconDescriptor = getTargetIconDescriptor(label);

            // --- Map numeric labels to icon names ---
            const labelToIconLabel = {
                7: "uav",
                3: "vehicle",
                6: "person",
                4: "clutter",
                0: "clutter",
            };

            // If `object.label` is numeric, convert to string name
            let labelName = "clutter";
            if (typeof object.label === "number") {
                labelName = labelToIconLabel[object.label] ?? "clutter";
            } else if (typeof object.label === "string") {
                labelName = object.label;
            }

            const label = `${labelName} (${object.id ?? id})`;
            const iconDescriptor = getTargetIconDescriptor(labelName, {variant: "hostile"});

            const entity = this._upsertTrackEntity(id, worldPosition, label, sampleTime, iconDescriptor);
            if (!entity) return;

            seenIds.add(id);
            this.trackMetadata.set(id, {
                entityId: entity.id,
                label,
                iconKey: iconDescriptor.key,
            });
        });


        // --- prune missing tracks ---
        const toRemove = [];
        this.tracks.forEach((entity, trackId) => {
            if (!seenIds.has(trackId)) {
                toRemove.push(trackId);
            }
        });
        toRemove.forEach((trackId) => this._removeTrack(trackId));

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
        // If it's already a Cartesian3, use it directly
        const posCartesian = position instanceof Cartesian3 ? position : Cartesian3.fromArray(position);

        if (frame === "tracker") {
            if (!this.platformTransform) return null;
            return Matrix4.multiplyByPoint(this.platformTransform, posCartesian, new Cartesian3());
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
                    text: "Platform", //trackerId || "platform",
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
    _upsertTrackEntity(trackId, worldPosition, label, sampleTime, iconDescriptor) {
        const entityId = `track-${trackId}`;
        let entity = this.tracks.get(trackId);
        const icon = iconDescriptor ?? getTargetIconDescriptor(label);
        const {position: projectedPosition, ground: groundPosition} = this._projectTrackPosition(worldPosition);
        const sampledPosition = Cartesian3.clone(projectedPosition ?? worldPosition);
        if (!entity) {
            entity = this.entities.add({
                id: entityId,
                name: `Track ${trackId}`,
                position: sampledPosition,
                billboard: {
                    image: icon.url,
                    width: 40,
                    height: 40,
                    scale: 1,
                    verticalOrigin: VerticalOrigin.BOTTOM,
                    disableDepthTestDistance: Number.POSITIVE_INFINITY,
                },
                label: {
                    text: trackId,
                    font: this.options.labelFont,
                    fillColor: Color.WHITE,
                    outlineWidth: 2,
                    outlineColor: Color.BLACK,
                    showBackground: true,
                    backgroundColor: Color.BLACK.withAlpha(0.6),
                    pixelOffset: new Cartesian2(0, -44),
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
                entity.label.text = trackId;
            }
            if (entity.billboard && icon.url && entity.billboard.image !== icon.url) {
                entity.billboard.image = icon.url;
            }
        }
        this._ensureTrackPolyline(trackId, entity);
        this._updateTrackGroundPosition(trackId, groundPosition, entity);
        return entity;
    }

    _ensureTrackPolyline(trackId, entity) {
        if (!entity) {
            return;
        }
        if (!entity._trackPolylineCallback) {

            entity._trackPolylineCallback = new CallbackProperty((time, result) => (
                this._getTrackPolylinePositions(trackId, entity, time, result)
            ), false);
        }
        if (!entity.polyline) {
            entity.polyline = {
                positions: entity._trackPolylineCallback,
                width: 4,
                material: this.options.trackColor.withAlpha(0.6),
            };
            return;
        }
        entity.polyline.positions = entity._trackPolylineCallback;
        entity.polyline.width = entity.polyline.width ?? 2;
        entity.polyline.material = this.options.trackColor.withAlpha(0.6);
    }

    _getTrackPolylinePositions(trackId, entity, time, result) {
        const groundPosition = this.trackGroundPositions.get(trackId);
        if (!groundPosition) {
            return result;
        }
        const sampleTime = time ?? this.viewer?.clock?.currentTime ?? JulianDate.now();
        const entityPosition = this._getEntityPosition(entity, sampleTime, this._polylinePositionScratch);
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

        const initialAltitude = Number.isFinite(cartographic.height) ? cartographic.height : undefined;
        const surfaceHeightSample = typeof globe?.getHeight === "function" ? globe.getHeight(cartographic) : undefined;
        const surfaceHeight = Number.isFinite(surfaceHeightSample) ? surfaceHeightSample : 0;
        const groundPosition = Cartesian3.fromRadians(cartographic.longitude, cartographic.latitude, surfaceHeight);

        const altitude = initialAltitude !== undefined ? initialAltitude : surfaceHeight;
        const adjustedHeight = altitude < surfaceHeight ? surfaceHeight + 20 : altitude;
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
        Array.from(this.tracks.keys()).forEach((trackId) => this._removeTrack(trackId));
        if (this.platformEntity) {
            this.entities.remove(this.platformEntity);
            this.platformEntity = null;
        }
        this.platformTransform = null;
        this.trackMetadata.clear();
        this.trackGroundPositions.clear();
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
}

