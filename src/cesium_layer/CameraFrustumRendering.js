import {
  Cartesian3,
  Color,
  ColorGeometryInstanceAttribute,
  FrustumGeometry,
  GeometryInstance,
  Matrix4,
  PerInstanceColorAppearance,
  PerspectiveFrustum,
  Primitive,
  Quaternion,
} from "cesium";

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

export default class CameraFrustumRendering {
  constructor(viewer, options = {}) {
    if (!viewer || !viewer.scene) {
      throw new Error("CameraFrustumRendering requires a Cesium Viewer with a scene");
    }

    this.viewer = viewer;
    this.scene = viewer.scene;
    this.primitives = this.scene.primitives;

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
    this.currentFov = null;
    this.currentAspect = null;

    this._scratchMatrix = new Matrix4();
    this._platformScratch = new Matrix4();
  }

  setPlatformTransform(transform) {
    if (!transform) {
      this.platformTransform = null;
      return;
    }
    Matrix4.clone(transform, this._platformScratch);
    this.platformTransform = this._platformScratch;
  }

  handleCameraPose(message, context = {}) {
    if (!message) {
      return null;
    }

    const translation = toCartesian3(message.translation);
    const rotation = toQuaternion(message.rotation);
    if (!translation || !rotation) {
      return null;
    }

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

    this._updateFrustumPrimitive(frustum, worldMatrix, {
      fov,
      aspectRatio,
      frame,
      timestamp: message.timestamp,
    });

    return {
      frame,
      fov,
      aspectRatio,
      worldMatrix,
      timestamp: message.timestamp,
    };
  }

  destroy() {
    if (this.primitive) {
      this.primitives.remove(this.primitive);
      this.primitive = null;
    }
  }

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
   } 
}
