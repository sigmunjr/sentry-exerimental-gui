import {
  Cartesian3,
  PolygonHierarchy,
  Color,
} from "cesium";

export default class TargetSelectorRendering {
  constructor(viewer, events, options = {}) {
    if (!viewer || !viewer.entities) {
      throw new Error("TrackRendering requires a Cesium Viewer instance");
    }

    this.viewer = viewer;
    this.entities = viewer.entities;
    this.events = events;
    this.currentArea = null;
    this.events.addEventListener("update-protect-area", (e) =>
        this.handleDrawPolygon(e.detail)
    );

  }

  handleDrawPolygon(vertices) {
    // Clear previous protect area
    if (this.currentArea) {
      this.viewer.entities.remove(this.currentArea);
      this.currentArea = null;
    }
    // If vertices empty - return
    if (!vertices || vertices.length < 3) {
      return null
    }
    // Convert to cartesian
    const positions = vertices.map((v) =>
        Cartesian3.fromDegrees(v[1], v[0])
    );

    this.currentArea = this.viewer.entities.add({
      polygon: {
        hierarchy: new PolygonHierarchy(positions),
        material: Color.GREEN.withAlpha(0.5),
        outline: true,
        outlineColor: Color.BLACK,
      },
    });
  }

  handleTargetSelectorConfig(message) {
    // Array of configurable parameters, each one with lower/upper bound - or set to default
    if (!message) {
      return null
    }
    // Missing checks that message is valid
    return message.parameters;
  }

  handleProtectArea(message) {
    if (!message) {
      return null;
    }
    // Draw area
    this.handleDrawPolygon(message.vertices);
    // Missing check that message is valid
    return message.vertices;
  }
}