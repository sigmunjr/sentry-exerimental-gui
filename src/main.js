import {Terrain, Viewer, ImageryLayer, IonImageryProvider} from "cesium";
import "cesium/Build/Cesium/Widgets/widgets.css";
import "./style.css";

// Managers
import StateManager from "./managers/StateManager.js";
import ConnectionManager from "./managers/ConnectionManager.js";
import ToolbarManager from "./managers/ToolbarManager.js";
import InputMapping, {fromCesiumEvent} from "./input_mapping/InputMapping.js";

// Tools
import ConnectionsTool from "./tools/ConnectionsTool.js";
import MapLayersTool from "./tools/MapLayersTool.js";
import TargetListTool from "./tools/TargetListTool.js";
import SystemMonitorTool from "./tools/SystemMonitorTool.js";
import SimulationManagerTool from "./tools/SimulationManagerTool.js";
import TargetSelectorTool from "./tools/TargetSelectorTool.js";
import InterceptionTool from "./tools/InterceptionTool.js";
import DebugFramesTool from "./tools/DebugFramesTool.js";
import BagManagerTool from "./tools/BagManagerTool.js";
import TrackFilterTool from "./tools/TrackFilterTool.js";
import PlatformManagerTool from "./tools/PlatformManagerTool.js";
import VideoStreamTool from "./tools/VideoStreamTool.js";

// Renderers & Logic
import TrackRendering from "./cesium_layer/TrackRendering.js";
import CameraFrustumRendering from "./cesium_layer/CameraFrustumRendering.js";
import DebugFrameRendering from "./cesium_layer/DebugFrameRendering.js";
import MapController from "./cesium_layer/MapController.js";
import SimulatorRendering from "./cesium_layer/SimulatorRendering.js";
import TargetSelectorRendering from "./cesium_layer/TargetSelectorRendering.js";
import defaultActionMap from "./input_mapping/default_action_map.js";

// Assets (Icons)
import filterIcon from "./assets/toolbar_icons/filter.svg?raw";
import interceptionIcon from "./assets/toolbar_icons/heart-rate.svg?raw";
import targetListIcon from "./assets/toolbar_icons/tracks.svg?raw";
import systemMonitorIcon from "./assets/toolbar_icons/system_monitor.svg?raw";
import connectionsIcon from "./assets/toolbar_icons/connections.svg?raw";
import simulationIcon from "./assets/toolbar_icons/test_simulation.svg?raw";
import debugFramesIcon from "./assets/toolbar_icons/debug_frames.svg?raw";
import targetSelectorIcon from "./assets/toolbar_icons/desktop-svgrepo-com.svg?raw";
import missionSetIcon from "./assets/toolbar_icons/mission_set.svg?raw";
import bagIcon from "./assets/toolbar_icons/bag.svg?raw";
import platformIcon from "./assets/toolbar_icons/platform.svg?raw";
import mapLayersIcon from "./assets/toolbar_icons/maps.svg?raw";
import monitorIcon from "./assets/toolbar_icons/monitor.svg?raw";

class AppCore {
  constructor() {
    this.viewer = null;
    this.stateManager = new StateManager();
    this.connectionManager = new ConnectionManager(this.stateManager);
    this.toolbarManager = new ToolbarManager(this);
    this.inputMapping = new InputMapping(defaultActionMap);
    
    // Renderers
    this.trackRenderer = null;
    this.mapController = null;
  }

  async run() {
    this.setupState();
    await this.setupCesium();
    this.setupRendering();
    this.setupConnections(); // Hooks up listeners between Rendering and Connection
    this.setupToolbars();
    
    // Legacy globals support (until all tools are refactored)
    this.exposeGlobals();
  }

  setupState() {
    this.stateManager.init({
      "connection.activeUrl": "ws://localhost:8765",
      "app.initialized": true
    });
    // Global Event Bus (Legacy)
    this.appEvents = new EventTarget();
  }

  async setupCesium() {
    this.viewer = new Viewer("cesiumContainer", {
      terrain: Terrain.NONE,
      baseLayerPicker: false,
      geocoder: false,
      homeButton: false,
      sceneModePicker: false,
      imageryProvider: new IonImageryProvider({assetId: 3}),
      vrButton: false,
      timeline: false,
      animation: false,
      contextOptions: { requestWebgl2: true },
      msaaSamples: 1
    });
    console.log("Cesium initialized");
    this.viewer.resolutionScale = window.devicePixelRatio;

    // Fix Base Layer
    try {
      const vm = this.viewer.baseLayerPicker.viewModel.imageryProviderViewModels.find(vm =>
        vm.name.toLowerCase().includes("arcgis") &&
        vm.name.toLowerCase().includes("world") &&
        vm.name.toLowerCase().includes("imagery")
      );
      if (vm) {
        const layer = await ImageryLayer.fromProviderAsync(vm.creationCommand());
        this.viewer.imageryLayers.removeAll();
        this.viewer.imageryLayers.add(layer);
      }
    } catch (e) {
      console.warn("Failed to set base layer", e);
    }
  }

  setupRendering() {
    // 1. Track Renderer
    this.trackRenderer = new TrackRendering(this, { missionSet: "default" });
    this.trackRenderer.init();

    // 2. Camera Renderer
    this.cameraRenderer = new CameraFrustumRendering(this);
    this.cameraRenderer.init();

    // 3. Simulator Renderer (Visuals for simulator state)
    this.simulatorRenderer = new SimulatorRendering(this);
    this.simulatorRenderer.init();

    // 4. Target Selector
    this.targetSelectorRenderer = new TargetSelectorRendering(this);
    this.targetSelectorRenderer.init();

    // 5. Debug Frames
    this.debugFrameRenderer = new DebugFrameRendering(this, { length: 5 });
    this.debugFrameRenderer.init();

    // 6. Map Controller (Kept as is for now, or could be refactored)
    this.mapController = new MapController(this.viewer, { cameraRenderer: this.cameraRenderer });

    // Input Mapping integration
    this.inputMapping.registerAction("log-track-selection", ({payload}) => {
       if (payload) console.info("Selected entity", payload?.id ?? payload?.name ?? payload);
    });
    
    this.inputMapping.overrideMapping("cesium-entity-selected", "log-track-selection");
    this.inputMapping.registerEvent(fromCesiumEvent(this.viewer.selectedEntityChanged), "cesium-entity-selected", (entity) => entity);
  }

  setupConnections() {
    // Subscriptions are now handled by individual renderers via their init() methods.
    // Renderers access this.connectionManager directly.
   
    // Auto-connect
    const initialUrl = this.stateManager.get("connection.activeUrl");
    if(initialUrl) this.connectionManager.connect(initialUrl);
  }

  setupToolbars() {
    const tm = this.toolbarManager;

    // 1. New Class-Based Tools
    tm.register(new ConnectionsTool(this), connectionsIcon);
    tm.register(new MapLayersTool(this), mapLayersIcon);
    tm.register(new TargetListTool(this), targetListIcon);
    tm.register(new SystemMonitorTool(this), systemMonitorIcon);
    tm.register(new SimulationManagerTool(this), simulationIcon);
    tm.register(new VideoStreamTool(this), monitorIcon, {
        title: "Video Stream",
        default_pos: "top: 96px; left: 400px;"
    });
    tm.register(new TargetSelectorTool(this), targetSelectorIcon, { 
        minimized: true, 
        default_pos: "bottom: 144px; left: 80px;" 
    });
    tm.register(new InterceptionTool(this), interceptionIcon, { 
        minimized: true, 
        default_pos: "bottom: 16px; left: 80px;" 
    });

    tm.register(new BagManagerTool(this), bagIcon, { 
        minimized: true, 
        default_pos: "bottom: 80px; left: 80px;" 
    });
    tm.register(new DebugFramesTool(this), debugFramesIcon);
    tm.register(new TrackFilterTool(this), filterIcon);
    tm.register(new PlatformManagerTool(this), platformIcon);
    
    // Initialize tools (runs init() on all registered tools)
    tm.init();

    // Activate default
    try {
        tm.activate("Target List");
    } catch (e) {
        console.warn("Could not activate default tool", e);
    }
  }

  exposeGlobals() {
    globalThis.cesiumViewer = this.viewer;
    globalThis.trackRenderer = this.trackRenderer;
    globalThis.appEvents = this.appEvents;
    globalThis.inputMapping = this.inputMapping;
    globalThis.mapController = this.mapController;
    globalThis.activeWebsocket = this.connectionManager; 
    
    // Stub for setActiveWebsocketConnection used by connections.js (but we refactored connections.js!)
    // but maybe other tools use it?
    globalThis.setActiveWebsocketConnection = (url) => this.connectionManager.connect(url);
    globalThis.getActiveWebsocketConnection = () => this.connectionManager._activeConnection;
  }
}

// Start
const app = new AppCore();
app.run().catch(err => console.error("Fatal Error:", err));

export { app };
