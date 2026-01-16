import {
  Cartesian3,
  PolygonHierarchy,
  Color,
} from "cesium";

export default class TargetSelectorRendering {
  constructor(core, options = {}) {
    if (!core || !core.viewer) {
      throw new Error("TargetSelectorRendering requires AppCore");
    }

    this.core = core;
    this.viewer = core.viewer;
    this.entities = this.viewer.entities;
    this.events = core.appEvents;
    this.currentArea = null;
  }

  init() {
    this.events.addEventListener("update-protect-area", (e) =>
        this.handleDrawPolygon(e.detail)
    );
    
    // Wire up connections if needed. 
    // Currently handleTargetSelectorConfig and handleProtectArea act as handlers but who calls them?
    // In strict OO, we should subscribe here.
    const conn = this.core.connectionManager;
    conn.subscribe("TargetSelectorConfig", (msg) => this.handleTargetSelectorConfig(msg));
    conn.subscribe("ProtectArea", (msg) => this.handleProtectArea(msg));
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