import {Terrain, Viewer, ImageryLayer} from "cesium";
import "cesium/Build/Cesium/Widgets/widgets.css";
import "./style.css";

import filterIcon from "./assets/toolbar_icons/filter.svg?raw";
import interceptionIcon from "./assets/toolbar_icons/heart-rate.svg?raw";
import Toolbar from "./button_overlay/button_overlay_main.js";
import TrackRendering from "./cesium_layer/TrackRendering.js";
import CameraFrustumRendering from "./cesium_layer/CameraFrustumRendering.js";
import DebugFrameRendering from "./cesium_layer/DebugFrameRendering.js";
import MapController from "./cesium_layer/MapController.js";
import InputMapping, {fromCesiumEvent} from "./input_mapping/InputMapping.js";
import defaultActionMap from "./input_mapping/default_action_map.js";
import WebsocketConnection from "./server_communication/WebsocketConnection.js";
import targetListIcon from "./assets/toolbar_icons/tracks.svg?raw";
import systemMonitorIcon from "./assets/toolbar_icons/system_monitor.svg?raw";
import connectionsIcon from "./assets/toolbar_icons/connections.svg?raw";
import simulationIcon from "./assets/toolbar_icons/test_simulation.svg?raw";
import debugFramesIcon from "./assets/toolbar_icons/debug_frames.svg?raw";
import targetSelectorIcon from "./assets/toolbar_icons/desktop-svgrepo-com.svg?raw";
import missionSetIcon from "./assets/toolbar_icons/mission_set.svg?raw";
import bagIcon from "./assets/toolbar_icons/bag.svg?raw";
import platformIcon from "./assets/toolbar_icons/platform.svg?raw";
import SimulatorRendering from "./cesium_layer/SimulatorRendering.js";
import TargetSelectorRendering from "./cesium_layer/TargetSelectorRendering.js";

/**
 * Application entry point. This module builds the Cesium viewer, attaches the overlay UI,
 * and registers websocket handlers that feed live data into the scene.
 */
// Create the Cesium Viewer. This is the core map widget that renders the globe and entities.
const viewer = new Viewer("cesiumContainer", {
  terrain: Terrain.NONE,
  baseLayerPicker: true,
  //terrain: Terrain.fromWorldTerrain(),
  geocoder: false,
  homeButton: false,
  sceneModePicker: false,
  imageryProvider: new IonImageryProvider({assetId: 3}),
  vrButton: false,
  timeline: false,
  animation: false,
  contextOptions: {
    requestWebgl2: true,
  },
  msaaSamples: 1
});
viewer.resolutionScale = window.devicePixelRatio;
// viewer.resolutionScale = 1;
const vm = viewer.baseLayerPicker.viewModel.imageryProviderViewModels.find(vm =>
  vm.name.toLowerCase().includes("arcgis") &&
  vm.name.toLowerCase().includes("world") &&
  vm.name.toLowerCase().includes("imagery")
);

const layer = await ImageryLayer.fromProviderAsync(vm.creationCommand());
viewer.imageryLayers.removeAll();
viewer.imageryLayers.add(layer);

globalThis.cesiumViewer = viewer;

const toolbar = new Toolbar();
const missionSetToolId = toolbar.register("Mission Sets", missionSetIcon, "../button_overlay/tools/mission_set_panel.html", "../button_overlay/tools/mission_set_panel.js");
const targetListToolId = toolbar.register("Target List", targetListIcon, "../button_overlay/tools/target_list.html", "../button_overlay/tools/target_list.js");
toolbar.register("System Monitor", systemMonitorIcon, "../button_overlay/tools/system_monitor.html", "../button_overlay/tools/system_monitor.js");
toolbar.register("Connections", connectionsIcon, "../button_overlay/tools/connections.html", "../button_overlay/tools/connections.js");
toolbar.register("Simulation Manager", simulationIcon, "../button_overlay/tools/simulation_manager.html", "../button_overlay/tools/simulation_manager.js");
toolbar.register("Map Layers", mapLayersIcon, "../button_overlay/tools/map_layers.html", "../button_overlay/tools/map_layers.js");
toolbar.register("Target Selector Manager",
  targetSelectorIcon,
  "../button_overlay/tools/target_selector_manager.html",
  "../button_overlay/tools/target_selector_manager.js",
  {minimized: true, default_pos: "bottom: 144px; left: 80px;"},
);
toolbar.register("Interception",
  interceptionIcon,
  "../button_overlay/tools/interception_panel.html",
  "../button_overlay/tools/interception_panel.js",
  {minimized: true, default_pos: "bottom: 16px; left: 80px;"},
);
toolbar.register("Bag Manager",
  bagIcon,
  "../button_overlay/tools/bag_manager.html",
  "../button_overlay/tools/bag_manager.js",
  {minimized: true, default_pos: "bottom: 80px; left: 80px;"},
);

toolbar.register(
  "Debug Frames",
  debugFramesIcon,
  "../button_overlay/tools/debug_frames.html",
  "../button_overlay/tools/debug_frames.js"
);

// Change this line to use the correct filename
toolbar.register(
  "Track Filters",
  filterIcon,
  "../button_overlay/tools/track_class_filter_panel.html",
  "../button_overlay/tools/track_filter_manager.js"  // Changed from track_filter.js
);

toolbar.register(
  "Platform Manager",
  platformIcon,
  "../button_overlay/tools/platform_manager.html",
  "../button_overlay/tools/platform_manager.js"
);

const targetListWindow = document.querySelector('.tool-window[data-tool-id="target-list"]');
if (targetListWindow) {
  targetListWindow.style.top = "16px";
  targetListWindow.style.left = "80px";
}

// send selected trackID
const inputMapping = new InputMapping(defaultActionMap);
globalThis.inputMapping = inputMapping;
inputMapping.registerAction("log-track-selection", ({payload}) => {
  if (payload) {
    // eslint-disable-next-line no-console
    console.info("Selected entity", payload?.id ?? payload?.name ?? payload);
    if ((payload?.id ?? "").substring(0, 6) === "track-" && activeWebsocket) {
      const track_id = payload.id.substring(6);

      let message = null;
      const modeType = globalThis.selectionState.modeType;
      const mode = globalThis.selectionState.mode;
      if (!modeType || !mode) {
        return;
      }

      if (modeType === "interception") {
        if (mode === "interceptor") {
          message = {type: "InterceptId", id: track_id};
          console.log("Sending intercept id");
        } else if (mode === "target") {
          message = {type: "TargetId", id: track_id};
          console.log("Sending target id");
        }
      } else if (modeType === "target-selection") {
        if (mode === "target") {
          message = {type: "SelectTrack", id: track_id};
          console.log("Sending overwrite id");
        } else if (mode === "nonhostile") {
          message = {type: "NonHostileTrack", id: track_id};
          console.log("Sending non-hostile id");
        } else if (mode === "hostile") {
          message = {type: "HostileTrack", id: track_id};
          console.log("Sending hostile id");
        }
      }

      if (message) {
        try {
          activeWebsocket.send(message);
        } catch (error) {
          console.warn("Failed to send selected track message", error);
        }
      }
    }
  }
});

inputMapping.overrideMapping("cesium-entity-selected", "log-track-selection");
inputMapping.registerEvent(fromCesiumEvent(viewer.selectedEntityChanged), "cesium-entity-selected", (entity) => entity);

const appEvents = new EventTarget();
globalThis.appEvents = appEvents;

// After creating trackRendering, make it globally available
const trackRendering = new TrackRendering(viewer);
globalThis.trackRenderer = trackRendering;  // Expose as trackRenderer globally

const cameraRenderer = new CameraFrustumRendering(viewer);
globalThis.cameraRenderer = cameraRenderer;
const simulatorRenderer = new SimulatorRendering();
globalThis.simulatorRenderer = simulatorRenderer;
const targetSelectorRenderer = new TargetSelectorRendering(viewer, appEvents);
globalThis.targetSelectorRenderer = targetSelectorRenderer;
const mapController = new MapController(viewer, {cameraRenderer});
const debugFrameRenderer = new DebugFrameRendering(viewer, {events: appEvents});
globalThis.debugFrameRenderer = debugFrameRenderer;
globalThis.mapController = mapController;

globalThis.selectionState = {
  modeType: null,
  mode: null
};

const persistentParams = {
  simulatorInfo: null,
  protectArea: null,
  initialProtectArea: null, // Used to reset protect area to the initial received
  targetSelectorParams: null,
  initialTargetSelectorParams: null,
  manuallySelectedTrack: null, // Used to overwrite target selector input
}; // TODO: Find some cleaner way of storing persistent parameters ? - how is it done for Connections.js?
globalThis.persistentAppParams = persistentParams;

const wsUrl = import.meta.env.VITE_WS_URL || "ws://localhost:8765";
globalThis.defaultWebsocketUrl = wsUrl;
await toolbar.activate(targetListToolId);

function loadStoredConnectionUrls() {
  try {
    const raw = window.localStorage.getItem("sentry.extraConnections");
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((entry) => (typeof entry?.url === "string" ? entry.url : null))
      .filter((url) => typeof url === "string" && url.length > 0);
  } catch (error) {
    console.warn("Failed to load stored connections", error);
    return [];
  }
}

function getCachedConnectionUrls() {
  const urls = [wsUrl, ...loadStoredConnectionUrls()];
  const unique = new Set();
  urls.forEach((url) => {
    if (typeof url === "string" && url.length > 0) {
      unique.add(url);
    }
  });
  return Array.from(unique);
}

let activeWebsocket = null;
let activeWebsocketCleanup = null;
const websocketRegistry = new Set();

function dispatchConnectionStatus(connected, url) {
  appEvents.dispatchEvent(new CustomEvent("connection-status", {detail: {connected, url}}));
}

function dispatchSimulatorReset() {
  globalThis.persistentAppParams.simulatorInfo = null;
  appEvents.dispatchEvent(new CustomEvent("reset-simulator", {}));
}

function dispatchTargetSelectorReset() {
  globalThis.persistentAppParams.protectArea = null;
  globalThis.persistentAppParams.initialProtectArea = null;
  globalThis.targetSelectorParams = null;
  globalThis.persistentAppParams.initialTargetSelectorParams = null;
  appEvents.dispatchEvent(new CustomEvent("update-protect-area", {detail: null}));
  appEvents.dispatchEvent(new CustomEvent("reset-target-selector", {}));
}

/**
 * Opens a websocket and routes incoming data to renderers and UI listeners.
 * Calling this again swaps out the previous connection so only one socket stays live.
 */
function setupWebsocketConnection(url = wsUrl) {
  const targetUrl = url || wsUrl;

  if (activeWebsocket) {
    debugFrameRenderer.attachConnection(null);
    activeWebsocketCleanup?.();
    dispatchSimulatorReset(activeWebsocketCleanup.url);
    dispatchTargetSelectorReset(activeWebsocketCleanup.url);
    dispatchConnectionStatus(false, activeWebsocket.url);
    activeWebsocket.close();
    websocketRegistry.delete(activeWebsocket);
  }

  const connection = WebsocketConnection(targetUrl, true, {
    logger: console,
  });

  const unsubscribers = [];

  unsubscribers.push(connection.subscribe(() => {
    globalThis.activeWebsocketUrl = connection.url;
    dispatchConnectionStatus(true, connection.url);
  }, "connect"));

  unsubscribers.push(connection.subscribe(() => {
    dispatchSimulatorReset(connection.url);
    dispatchTargetSelectorReset(connection.url);
    dispatchConnectionStatus(false, connection.url);
  }, "disconnect"));

  unsubscribers.push(connection.subscribe((message) => {
    const summary = trackRendering.handleTrackerState(message);
    appEvents.dispatchEvent(new CustomEvent("tracker-state", {detail: summary}));
  }, "TrackerState"));

  unsubscribers.push(connection.subscribe((message) => {
    trackRendering.handleECEFTrack(message);
  }, "ECEFTrack"));

  unsubscribers.push(connection.subscribe((message) => {
    const interceptionStates = trackRendering.handleTargetId(message);
    appEvents.dispatchEvent(new CustomEvent("interception-state", {detail: interceptionStates}));
  }, "TargetId"));

  unsubscribers.push(connection.subscribe((message) => {
    const interceptionStates = trackRendering.handleClearTarget();
    appEvents.dispatchEvent(new CustomEvent("interception-state", {detail: interceptionStates}));
  }, "ClearTargetId"));

  unsubscribers.push(connection.subscribe((message) => {
    const interceptionStates = trackRendering.handleInterceptorId(message);
    appEvents.dispatchEvent(new CustomEvent("interception-state", {detail: interceptionStates}));
  }, "InterceptorId"));

  unsubscribers.push(connection.subscribe((message) => {
    trackRendering.handleClearInterceptor();
  }, "ClearInterceptorId"));

  unsubscribers.push(connection.subscribe((message) => {
    cameraRenderer.handleCameraPose(message, {
      platformTransform: trackRendering.platformTransform
    });
  }, "CameraPoseParcel"));

  unsubscribers.push(connection.subscribe((message) => {
      console.log("Received sim init msg");
      const simulatorInfo = simulatorRenderer.handleSimulatorInitMessage(message);
      if (simulatorInfo) {
        console.log("Dispatching sim init event");
        console.log(simulatorInfo)
        globalThis.persistentAppParams.simulatorInfo = simulatorInfo;
        appEvents.dispatchEvent(new CustomEvent("simulator-init", {detail: simulatorInfo}));
      }
    }, "SimulatorInit"
  ))

  unsubscribers.push(connection.subscribe((message) => {
    console.log("Received target selector params msg")
    const targetSelectorParams = targetSelectorRenderer.handleTargetSelectorConfig(message);
    if (targetSelectorParams) {
      globalThis.persistentAppParams.targetSelectorParams = targetSelectorParams;
      globalThis.persistentAppParams.initialTargetSelectorParams = targetSelectorParams;
      appEvents.dispatchEvent(new CustomEvent("target-selector-params", {detail: targetSelectorParams}));
    }
  }, "TargetSelectorParams"))

  unsubscribers.push(connection.subscribe((message) => {
    console.log("Received protect area msg")
    const protectArea = targetSelectorRenderer.handleProtectArea(message)
    if (protectArea) {
      globalThis.persistentAppParams.protectArea = protectArea;
      globalThis.persistentAppParams.initialProtectArea = protectArea;
      appEvents.dispatchEvent(new CustomEvent("target-selector-area", {detail: protectArea}));
    }
  }, "ProtectArea"))

  debugFrameRenderer.attachConnection(connection);

  activeWebsocket = connection;
  activeWebsocketCleanup = () => {
    unsubscribers.forEach((unsubscribe) => {
      try {
        unsubscribe();
      } catch (error) {
        console.error("Failed to unsubscribe websocket handler", error);
      }
    });
  };

  globalThis.websocketConnection = connection;
  globalThis.setActiveWebsocketConnection = setupWebsocketConnection;
  globalThis.getActiveWebsocketConnection = () => activeWebsocket;
  websocketRegistry.add(connection);
  globalThis.activeWebsocketUrl = targetUrl;

  try {
    connection.connect(targetUrl);
  } catch (error) {
    console.error("Failed to connect websocket", error);
  }

  return connection;
}

setupWebsocketConnection(wsUrl);

globalThis.getAllWebsocketConnections = () => Array.from(websocketRegistry);

globalThis.activateAllWebsocketConnections = async () => {
  const urls = [globalThis.defaultWebsocketUrl || wsUrl, ...loadStoredConnectionUrls()];
  const uniqueUrls = Array.from(new Set(urls.filter((url) => typeof url === "string" && url.length > 0)));
  if (!uniqueUrls.length) return;

  const originalUrl = activeWebsocket?.url;

  const activateUrl = async (url) => {
    if (!url) return;
    try {
      const connection = setupWebsocketConnection(url);
      await new Promise((resolve) => {
        let finished = false;
        const cleanup = () => {
          if (finished) return;
          finished = true;
          try {
            connectUnsub();
          } catch {
          }
          try {
            disconnectUnsub();
          } catch {
          }
          resolve();
        };

        const onConnect = () => {
          setTimeout(cleanup, 200);
        };

        const connectUnsub = connection.subscribe(onConnect, "connect");
        const disconnectUnsub = connection.subscribe(cleanup, "disconnect");

        if (connection.socket?.readyState === WebSocket.OPEN) {
          onConnect();
        }
      });
    } catch (error) {
      console.warn("Failed to activate connection", url, error);
    }
  };

  for (const url of uniqueUrls) {
    await activateUrl(url);
  }

  if (originalUrl && originalUrl !== activeWebsocket?.url) {
    try {
      setupWebsocketConnection(originalUrl);
    } catch (error) {
      console.warn("Failed to restore original websocket connection", error);
    }
  }
};

export {viewer, trackRendering as trackRenderer, appEvents, setupWebsocketConnection, mapController};
