import {
  Cartesian3,
  Color,
  ColorGeometryInstanceAttribute,
  Ellipsoid,
  FrustumGeometry,
  GeometryInstance,
  IntersectionTests,
  Matrix3,
  Matrix4,
  PerInstanceColorAppearance,
  PerspectiveFrustum,
  Primitive,
  Quaternion,
  Ray,
} from "cesium";

// Cesium stores transforms as translation + quaternion + uniform scale, so we keep helpers here.
const UNIT_SCALE = new Cartesian3(1, 1, 1);
const DEFAULT_FRAME_SIZE = [1920, 1080];

function toCartesian3(input) {
  if (!Array.isArray(input) || input.length < 3) {
    return null;
  }
  return Cartesian3.fromArray(input);
}

function toQuaternion(input) {
  if (!Array.isArray(input) || input.length < 4) {
    return null;
  }
  return new Quaternion(input[0], input[1], input[2], input[3]);
}

/**
   * without caring about the current Cesium scene mode.
   */
export default class CameraFrustumRendering {
  constructor(core, options = {}) {
    if (!core || !core.viewer) {
      throw new Error("CameraFrustumRendering requires AppCore");
    }
    this.core = core;
    this.viewer = core.viewer;
    this.scene = this.viewer.scene;
    this.primitives = this.scene.primitives;
    this.entities = this.viewer.entities;

    this.options = {
      near: 0.5,
      far: 500.0,
      color: Color.CYAN.withAlpha(0.25),
      fovTolerance: 1e-3,
      aspectTolerance: 1e-3,
      ...options,
    };

    this.platformTransform = null;
    this.primitive = null;
    this.groundEntity = null;
    this.currentFov = null;
    this.currentAspect = null;
    this.mode = "3D";
    this._lastState = null;

    this._scratchMatrix = new Matrix4();
    this._platformScratch = new Matrix4();
    this._scratchRotation = new Matrix3();
    this._scratchPosition = new Cartesian3();
    this._scratchVector = new Cartesian3();
    this._scratchVector2 = new Cartesian3();
  }

  init() {
     this.core.connectionManager.subscribe("CameraPoseParcel", (msg) => {
       this.handleCameraPose(msg, {
         platformTransform: this.core.trackRenderer?.platformTransform
       });
    });
  }

  /**
   * Stores the latest platform transform so platform-relative camera poses can be lifted into world space.
   */
  setPlatformTransform(transform) {
    if (!transform) {
      this.platformTransform = null;
      return;
    }
    Matrix4.clone(transform, this._platformScratch);
    this.platformTransform = this._platformScratch;
  }

  /**
   * Consumes a camera pose message and redraws either the frustum primitive or the 2D footprint.
   */
  handleCameraPose(message, context = {}) {
    if (!message) {
      return null;
    }

    const translation = toCartesian3(message.translation);
    const rotation = toQuaternion(message.rotation);
    if (!translation || !rotation) {
      return null;
    }

    // Poses can come in the platform frame or directly in world coordinates.
    const frame = message.frame || "platform";
    const localMatrix = Matrix4.fromTranslationQuaternionRotationScale(
      translation,
      rotation,
      UNIT_SCALE,
      this._scratchMatrix
    );

    const platformTransform = context.platformTransform || this.platformTransform;
    let worldMatrix;
    if (frame === "platform") {
      if (!platformTransform) {
        return null;
      }
      worldMatrix = Matrix4.multiply(platformTransform, localMatrix, new Matrix4());
    } else {
      worldMatrix = Matrix4.clone(localMatrix, new Matrix4());
    }

    const frameSize = Array.isArray(message.frame_size) && message.frame_size.length >= 2 ? message.frame_size : DEFAULT_FRAME_SIZE;
    const width = Math.max(1e-6, frameSize[0]);
    const height = Math.max(1e-6, frameSize[1]);
    const aspectRatio = width / height;

    const fov = typeof message.fov === "number" ? message.fov : this.currentFov;
    if (typeof fov !== "number") {
      return null;
    }

    const frustum = new PerspectiveFrustum({
      fov,
      aspectRatio,
      near: this.options.near,
      far: this.options.far,
    });

    const metadata = {
      fov,
      aspectRatio,
      frame,
      timestamp: message.timestamp,
    };

    const state = {
      frustum,
      modelMatrix: Matrix4.clone(worldMatrix, new Matrix4()),
      metadata,
    };

    // Remember the most recent pose so we can redraw when switching modes.
    this._lastState = state;

    if (this.mode === "2D") {
      this._remove3DPrimitive();
      this._updateGroundFootprint(state);
    } else {
      this._removeGroundEntity();
      this._updateFrustumPrimitive(frustum, worldMatrix, metadata);
    }

    this.currentFov = metadata.fov;
    this.currentAspect = metadata.aspectRatio;

    return {
      frame,
      fov,
      aspectRatio,
      worldMatrix,
      timestamp: message.timestamp,
    };
  }

  /**
   * Removes any primitives or entities created by this renderer.
   */
  destroy() {
    if (this.primitive) {
      this.primitives.remove(this.primitive);
      this.primitive = null;
    }
    if (this.groundEntity) {
      this.entities.remove(this.groundEntity);
      this.groundEntity = null;
    }
  }

  /**
   * Updates the renderer to match the Cesium scene mode.
   * In 2D we render a ground polygon, in 3D we render the full frustum primitive.
   */
  setSceneMode(mode) {
    if (mode !== "2D" && mode !== "3D") {
      return;
    }
    if (this.mode === mode) {
      return;
    }

    this.mode = mode;

    if (mode === "2D") {
      this._remove3DPrimitive();
      if (this._lastState) {
        this._updateGroundFootprint(this._lastState);
      }
    } else {
      this._removeGroundEntity();
      if (this._lastState) {
        const {frustum, modelMatrix, metadata} = this._lastState;
        this._updateFrustumPrimitive(frustum, modelMatrix, metadata);
      }
    }
  }

  _remove3DPrimitive() {
    if (this.primitive) {
      this.primitives.remove(this.primitive);
      this.primitive = null;
      this.currentFov = null;
      this.currentAspect = null;
    }
  }

  _removeGroundEntity() {
    if (this.groundEntity) {
      this.entities.remove(this.groundEntity);
      this.groundEntity = null;
    }
  }

  /**
   * Rebuilds or reuses the 3D frustum primitive when operating in the full 3D scene mode.
   */
  _updateFrustumPrimitive(frustum, modelMatrix, metadata) {
    const shouldReuse =
      this.primitive &&
      this.currentFov !== null &&
      Math.abs(this.currentFov - metadata.fov) <= this.options.fovTolerance &&
      Math.abs(this.currentAspect - metadata.aspectRatio) <= this.options.aspectTolerance;

    if (shouldReuse) {
      this.primitive.modelMatrix = modelMatrix;
      this.currentFov = metadata.fov;
      this.currentAspect = metadata.aspectRatio;
      return;
    }

    const geometry = new FrustumGeometry({
      frustum,
      origin: Cartesian3.ZERO,
      orientation: Quaternion.IDENTITY,
      vertexFormat: PerInstanceColorAppearance.VERTEX_FORMAT,
    });

    const geometryInstance = new GeometryInstance({
      geometry,
      attributes: {
        color: ColorGeometryInstanceAttribute.fromColor(this.options.color),
      },
    });

    const primitive = new Primitive({
      geometryInstances: geometryInstance,
      appearance: new PerInstanceColorAppearance({
        flat: true,
        translucent: true,
        closed: true,
      }),
      asynchronous: false, // Is this slow? We need to wait for it to be ready to remove old
      modelMatrix,
      allowPicking: false,
    });

    const added = this.primitives.add(primitive);
    this.primitives.remove(this.primitive);
    this.primitive = added;
    this.currentFov = metadata.fov;
    this.currentAspect = metadata.aspectRatio;
  }

  /**
   * Builds a ground-aligned polygon by intersecting the frustum edges with the globe.
   * The footprint is shown as a filled sector so operators still see the field of view in 2D.
   */
  _updateGroundFootprint(state) {
    if (!state) {
      this._removeGroundEntity();
      return;
    }

    const {frustum, modelMatrix} = state;
    if (!frustum || !modelMatrix) {
      this._removeGroundEntity();
      return;
    }

    const ellipsoid = this.scene.globe?.ellipsoid || Ellipsoid.WGS84;

    const cameraPosition = Matrix4.getTranslation(modelMatrix, this._scratchPosition);
    const rotationMatrix = Matrix4.getMatrix3(modelMatrix, this._scratchRotation);

    if (!cameraPosition || !rotationMatrix) {
      this._removeGroundEntity();
      return;
    }

    // Derive tangents for the four frustum planes using the vertical FOV and aspect ratio.
    const halfVertical = Math.tan(frustum.fov * 0.5);
    const halfHorizontal = halfVertical * frustum.aspectRatio;

    // Sample a small grid of rays inside the frustum to approximate the footprint outline.
    const samples = [];
    const horizontalSteps = [-1.0, -0.6, -0.3, 0.0, 0.3, 0.6, 1.0];
    const verticalSteps = [-1.0, -0.3, 0.0];

    for (const v of verticalSteps) {
      for (const h of horizontalSteps) {
        const directionLocal = new Cartesian3(
          h * halfHorizontal,
          v * halfVertical,
          1.0
        );
        Cartesian3.normalize(directionLocal, directionLocal);
        const directionWorld = Matrix3.multiplyByVector(
          rotationMatrix,
          directionLocal,
          new Cartesian3()
        );
        Cartesian3.normalize(directionWorld, directionWorld);

        const ray = new Ray(cameraPosition, directionWorld);
        // Ask Cesium where the ray hits the globe. In 2D mode primitives cannot supply model matrices,
        // so we fall back to an entity-based polygon using these intersections instead.
        const hit = IntersectionTests.rayEllipsoid(ray, ellipsoid);
        if (!hit) {
          continue;
        }

        const distance = hit.start > 0 ? hit.start : hit.stop;
        if (typeof distance !== "number" || distance <= 0) {
          continue;
        }

        const intersection = Cartesian3.add(
          ray.origin,
          Cartesian3.multiplyByScalar(ray.direction, distance, new Cartesian3()),
          new Cartesian3()
        );
        samples.push(intersection);
      }
    }

    if (samples.length === 0) {
      this._removeGroundEntity();
      return;
    }

    let groundPoint = ellipsoid.scaleToGeodeticSurface(
      cameraPosition,
      new Cartesian3()
    );

    if (!groundPoint && samples.length > 0) {
      groundPoint = samples[0];
    }

    if (!groundPoint) {
      this._removeGroundEntity();
      return;
    }

    const right = Matrix3.multiplyByVector(
      rotationMatrix,
      Cartesian3.UNIT_X,
      new Cartesian3()
    );
    Cartesian3.normalize(right, right);

    // Remove duplicate points so the polygon stays stable when messages arrive quickly.
    const filtered = [];
    const epsilon = 1.0;
    for (const point of samples) {
      let isDuplicate = false;
      for (const existing of filtered) {
        if (Cartesian3.distance(point, existing) < epsilon) {
          isDuplicate = true;
          break;
        }
      }
      if (!isDuplicate) {
        filtered.push(point);
      }
    }

    filtered.sort((a, b) => {
      const vectorA = Cartesian3.subtract(a, groundPoint, this._scratchVector);
      const vectorB = Cartesian3.subtract(b, groundPoint, this._scratchVector2);
      const dotA = Cartesian3.dot(vectorA, right);
      const dotB = Cartesian3.dot(vectorB, right);
      return dotA - dotB;
    });

    const hierarchy = [groundPoint];
    for (const point of filtered) {
      hierarchy.push(point);
    }

    if (hierarchy.length < 3) {
      this._removeGroundEntity();
      return;
    }

    if (!this.groundEntity) {
      this.groundEntity = this.entities.add({
        polygon: {
          hierarchy,
          material: this.options.color,
          outline: true,
          outlineColor: this.options.color.withAlpha(0.6),
        },
        show: true,
      });
    } else {
      this.groundEntity.show = true;
      this.groundEntity.polygon.hierarchy = hierarchy;
      this.groundEntity.polygon.material = this.options.color;
      this.groundEntity.polygon.outlineColor = this.options.color.withAlpha(0.6);
    }
  }
}
