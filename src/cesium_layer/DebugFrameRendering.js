import {
  Cartesian2,
  Cartesian3,
  Color,
  DebugModelMatrixPrimitive,
  HorizontalOrigin,
  LabelStyle,
  Matrix4,
  Quaternion,
  VerticalOrigin,
} from "cesium";

const UNIT_SCALE = new Cartesian3(1, 1, 1);

/**
 * Handles DebugPose websocket messages by creating Cesium debug primitives and labels.
 * Provides state queries and visibility toggles so UI components can manage the frames.
 */
export default class DebugFrameRendering {
  constructor(core, {length = 5} = {}) {
    if (!core || !core.viewer) {
      throw new Error("DebugFrameRendering requires AppCore");
    }

    this.core = core;
    this.viewer = core.viewer;
    this.scene = this.viewer.scene;
    this.entities = this.viewer.entities;
    this.events = core.appEvents;

    this.options = {length};

    this.connection = null;
    this.enabled = false;
    this.isListening = false;
    this.unsubscribe = null;

    this.frames = new Map();
  }

  init() {
    this.connection = this.core.connectionManager;
    // Auto-attach if desired, or wait for explicit attach?
    // Since AppCore calls init(), let's just enable listening if we want.
    // However, the original logic had `attachConnection`. 
    // And `setEnabled`.
    // Let's attach immediately.
    this._startListening();
  }


  setEnabled(enabled) {
    const next = Boolean(enabled);
    if (this.enabled === next) {
      return;
    }

    this.enabled = next;

    if (!this.enabled) {
      this._stopListening();
    } else if (this.connection) {
      this._startListening();
    }

    this.frames.forEach((entry) => {
      this._applyVisibility(entry);
    });

    this._notifyChange();
  }

  setFrameVisibility(id, visible) {
    const entry = this.frames.get(id);
    if (!entry) {
      return;
    }

    const nextVisible = Boolean(visible);
    if (entry.visible === nextVisible) {
      return;
    }

    entry.visible = nextVisible;
    this._applyVisibility(entry);
    this._notifyChange();
  }

  getState() {
    const frames = Array.from(this.frames.values())
      .map((entry) => ({id: entry.id, visible: entry.visible}))
      .sort((a, b) => a.id.localeCompare(b.id));

    return {
      enabled: this.enabled,
      listening: this.isListening,
      frames,
    };
  }

  destroy() {
    this._stopListening();
    this.frames.forEach((entry) => {
      this._removeFrame(entry);
    });
    this.frames.clear();
    this._notifyChange();
  }

  _startListening() {
    if (!this.connection || this.unsubscribe) {
      this.isListening = Boolean(this.connection);
      return;
    }

    const callback = (message) => {
      try {
        this._handleDebugPose(message);
      } catch (error) {
        console.error("Failed to handle debug frame", error);
      }
    };

    this.unsubscribe = this.connection.subscribe("DebugPose", callback);
    this.isListening = true;
    this._notifyChange();
  }

  _stopListening() {
    if (typeof this.unsubscribe === "function") {
      try {
        this.unsubscribe();
      } catch (error) {
        console.error("Failed to unsubscribe from DebugPose", error);
      }
    }
    this.unsubscribe = null;
    this.isListening = false;
  }

  _handleDebugPose(message) {
    if (!message || !message.id) {
      return;
    }

    const translationArray = Array.isArray(message.translation)
      ? message.translation
      : null;
    const rotationArray = Array.isArray(message.rotation)
      ? message.rotation
      : null;

    if (!translationArray || translationArray.length < 3 || !rotationArray || rotationArray.length < 4) {
      return;
    }

    const translation = Cartesian3.fromArray(translationArray, 0, new Cartesian3());
    const rotation = new Quaternion(...rotationArray);
    const transform = Matrix4.fromTranslationQuaternionRotationScale(
      translation,
      rotation,
      UNIT_SCALE
    );

    let entry = this.frames.get(message.id);
    if (!entry) {
      entry = this._createFrame(message.id, transform, translation);
      this.frames.set(message.id, entry);
    } else {
      entry.primitive.modelMatrix = transform;
      entry.label.position = translation;
    }

    entry.translation = translation;
    entry.rotation = rotation;
    this._applyVisibility(entry);
    this._notifyChange();
  }

  _createFrame(id, modelMatrix, position) {
    const primitive = new DebugModelMatrixPrimitive({
      modelMatrix,
      length: this.options.length,
    });
    const labelId = this._labelId(id);
    const existingLabel = this.entities.getById(labelId);
    if (existingLabel) {
      this.entities.remove(existingLabel);
    }
    const label = this.entities.add({
      id: labelId,
      position,
      label: {
        text: id,
        font: "16px Helvetica",
        fillColor: Color.WHITE,
        outlineColor: Color.BLACK,
        outlineWidth: 2,
        style: LabelStyle.FILL_AND_OUTLINE,
        verticalOrigin: VerticalOrigin.CENTER,
        horizontalOrigin: HorizontalOrigin.LEFT,
        pixelOffset: new Cartesian2(12, 0),
      },
    });

    this.scene.primitives.add(primitive);

    return {
      id,
      primitive,
      label,
      visible: true,
    };
  }

  _applyVisibility(entry) {
    const shouldShow = this.enabled && entry.visible;
    entry.primitive.show = shouldShow;
    if (entry.label) {
      entry.label.show = shouldShow;
    }
  }

  _removeFrame(entry) {
    if (entry.primitive && !entry.primitive.isDestroyed?.()) {
      this.scene.primitives.remove(entry.primitive);
    }
    if (entry.label) {
      this.entities.remove(entry.label);
    }
  }

  _labelId(id) {
    return `debug-frame-label:${id}`;
  }

  _notifyChange() {
    if (!this.events) {
      return;
    }
    const detail = this.getState();
    this.events.dispatchEvent(new CustomEvent("debug-frames", {detail}));
  }
}
