import {Terrain, Viewer, ImageryLayer} from "cesium";
import "cesium/Build/Cesium/Widgets/widgets.css";
import "./style.css";

// Add this import near the top with other imports
import filterIcon from "./assets/toolbar_icons/filter.svg?raw"; // Or use an appropriate icon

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
import debugFramesIcon from "./assets/toolbar_icons/debug.svg?raw";
import targetSelectorIcon from "./assets/toolbar_icons/desktop-svgrepo-com.svg?raw";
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
    vm.name.toLowerCase().includes("stadia") &&
    vm.name.toLowerCase().includes("smooth") &&
    vm.name.toLowerCase().includes("dark")
);

const layer = await ImageryLayer.fromProviderAsync(vm.creationCommand());
viewer.imageryLayers.removeAll();
viewer.imageryLayers.add(layer);

globalThis.cesiumViewer = viewer;

const toolbar = new Toolbar();
toolbar.register("Target List", targetListIcon, "../button_overlay/tools/target_list.html", "../button_overlay/tools/target_list.js");
const systemMonitorToolId = toolbar.register("System Monitor", systemMonitorIcon, "../button_overlay/tools/system_monitor.html", "../button_overlay/tools/system_monitor.js");
toolbar.register("Connections", connectionsIcon, "../button_overlay/tools/connections.html", "../button_overlay/tools/connections.js");
toolbar.register("Simulation Manager", simulationIcon, "../button_overlay/tools/simulation_manager.html", "../button_overlay/tools/simulation_manager.js");
toolbar.register("Target Selector Manager", targetSelectorIcon, "../button_overlay/tools/target_selector_manager.html", "../button_overlay/tools/target_selector_manager.js");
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

toolbar
    .activate(systemMonitorToolId)
    .catch((error) => console.error("Failed to open System Monitor", error));

const inputMapping = new InputMapping(defaultActionMap);
inputMapping.registerAction("log-track-selection", ({payload}) => {
  if (payload) {
    // eslint-disable-next-line no-console
    console.info("Selected entity", payload?.id ?? payload?.name ?? payload);

    if ((payload?.id ?? "").substring(0, 6) === "track-")
    {
      const track_id = payload.id.substring(6);

      if (activeWebsocket)
      {
        activeWebsocket.send(JSON.stringify({type: "SelectTrack", id: track_id}));
      }
    }
  }
  else
  {
    activeWebsocket.send(JSON.stringify({type: "SelectTrack", id: "no-track"}));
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


const persistentParams = {
  simulatorInfo: null,
  protectArea: null,
  initialProtectArea: null, // Used to reset protect area to the initial received
  targetSelectorParams: null,
  initialTargetSelectorParams: null,
}; // TODO: Find some cleaner way of storing persistent parameters ? - how is it done for Connections.js?
globalThis.persistentAppParams = persistentParams;

const wsUrl = import.meta.env.VITE_WS_URL || "ws://localhost:8765";
globalThis.defaultWebsocketUrl = wsUrl;

let activeWebsocket = null;
let activeWebsocketCleanup = null;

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
    const summary = trackRenderer.handleTrackerState(message);
    appEvents.dispatchEvent(new CustomEvent("tracker-state", {detail: summary}));
  }, "TrackerState"));

  unsubscribers.push(connection.subscribe((message) => {
    cameraRenderer.handleCameraPose(message, {
      platformTransform: trackRenderer.platformTransform,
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
  globalThis.activeWebsocketUrl = targetUrl;

  try {
    connection.connect(targetUrl);
  } catch (error) {
    console.error("Failed to connect websocket", error);
  }

  return connection;
}
setupWebsocketConnection(wsUrl);

export {viewer, trackRendering as trackRenderer, appEvents, setupWebsocketConnection, mapController};
