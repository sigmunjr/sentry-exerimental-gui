import {
  Cartesian3,
  Credit,
  IonImageryProvider,
  Math as CesiumMath,
  Terrain,
  Viewer,
  WebMapTileServiceImageryProvider,
} from "cesium";
import "cesium/Build/Cesium/Widgets/widgets.css";
import "./style.css";

import Toolbar from "./button_overlay/button_overlay_main.js";
import TrackRendering from "./cesium_layer/TrackRendering.js";
import CameraFrustumRendering from "./cesium_layer/CameraFrustumRendering.js";
import InputMapping, {fromCesiumEvent} from "./input_mapping/InputMapping.js";
import defaultActionMap from "./input_mapping/default_action_map.js";
import WebsocketConnection from "./server_communication/WebsocketConnection.js";
import targetListIcon from "./assets/toolbar_icons/tracks.svg?raw";
import systemMonitorIcon from "./assets/toolbar_icons/system_monitor.svg?raw";
import connectionsIcon from "./assets/toolbar_icons/connections.svg?raw";
import simulationIcon from "./assets/toolbar_icons/test_simulation.svg?raw";

const viewer = new Viewer("cesiumContainer", {
  terrain: Terrain.NONE,
  imageryProvider: new IonImageryProvider({assetId: 2}),
  vrButton: false,
  timeline: false,
  animation: false,
});
globalThis.cesiumViewer = viewer;

const layers = viewer.imageryLayers;
if (layers.length > 0) {
  layers.remove(layers.get(0), true);
}

const nib = new WebMapTileServiceImageryProvider({
  url: "https://opencache.statkart.no/gatekeeper/gk/gk.open_nib_web_mercator_wmts_v2",
  layer: "Nibcache_web_mercator_v2",
  style: "default",
  format: "image/jpgpng",
  tileMatrixSetID: "default028mm",
  maximumLevel: 19,
  credit: new Credit("© Geovekst / Norge i bilder / Kartverket"),
});
layers.addImageryProvider(nib);

viewer.camera.setView({
  destination: Cartesian3.fromDegrees(11.048924, 59.975318, 1_000),
  orientation: {
    heading: CesiumMath.toRadians(0.0),
    pitch: CesiumMath.toRadians(-80.0),
  },
});

const toolbar = new Toolbar();
toolbar.register(
  "Target List",
  targetListIcon,
  "../button_overlay/tools/target_list.html",
  "../button_overlay/tools/target_list.js"
);
const systemMonitorToolId = toolbar.register(
  "System Monitor",
  systemMonitorIcon,
  "../button_overlay/tools/system_monitor.html",
  "../button_overlay/tools/system_monitor.js"
);
toolbar.register(
  "Connections",
  connectionsIcon,
  "../button_overlay/tools/connections.html",
  "../button_overlay/tools/connections.js"
);
toolbar.register(
  "Simulation Manager",
  simulationIcon,
  "../button_overlay/tools/simulation_manager.html",
  "../button_overlay/tools/simulation_manager.js"
);

toolbar
  .activate(systemMonitorToolId)
  .catch((error) => console.error("Failed to open System Monitor", error));

const inputMapping = new InputMapping(defaultActionMap);
inputMapping.registerAction("log-track-selection", ({payload}) => {
  if (payload) {
    // eslint-disable-next-line no-console
    console.info("Selected entity", payload?.id ?? payload?.name ?? payload);
  }
});
inputMapping.overrideMapping("cesium-entity-selected", "log-track-selection");
inputMapping.registerEvent(
  fromCesiumEvent(viewer.selectedEntityChanged),
  "cesium-entity-selected",
  (entity) => entity
);

const trackRenderer = new TrackRendering(viewer);
globalThis.trackRenderer = trackRenderer;
const cameraRenderer = new CameraFrustumRendering(viewer);
globalThis.cameraRenderer = cameraRenderer;
const appEvents = new EventTarget();
globalThis.appEvents = appEvents;

const wsUrl = import.meta.env.VITE_WS_URL || "ws://localhost:8765";
globalThis.defaultWebsocketUrl = wsUrl;

let activeWebsocket = null;
let activeWebsocketCleanup = null;

function dispatchConnectionStatus(connected, url) {
  appEvents.dispatchEvent(
    new CustomEvent("connection-status", {detail: {connected, url}})
  );
}

function setupWebsocketConnection(url = wsUrl) {
  const targetUrl = url || wsUrl;

  if (activeWebsocket) {
    activeWebsocketCleanup?.();
    dispatchConnectionStatus(false, activeWebsocket.url);
    activeWebsocket.close();
  }

  const connection = WebsocketConnection(targetUrl, true, {
    logger: console,
  });

  const unsubscribers = [];

  unsubscribers.push(
    connection.subscribe(() => {
      globalThis.activeWebsocketUrl = connection.url;
      dispatchConnectionStatus(true, connection.url);
    }, "connect")
  );

  unsubscribers.push(
    connection.subscribe(() => {
      dispatchConnectionStatus(false, connection.url);
    }, "disconnect")
  );

  unsubscribers.push(
    connection.subscribe((message) => {
      const summary = trackRenderer.handleTrackerState(message);
      appEvents.dispatchEvent(
        new CustomEvent("tracker-state", {detail: summary})
      );
    }, "TrackerState")
  );

  unsubscribers.push(
    connection.subscribe((message) => {
      const info = trackRenderer.handlePlatformInfo(message);
      if (info) {
        cameraRenderer.setPlatformTransform(trackRenderer.platformTransform);
        appEvents.dispatchEvent(
          new CustomEvent("platform-info", {detail: info})
        );
      }
    }, "PlatformInfo")
  );

  unsubscribers.push(
    connection.subscribe((message) => {
      cameraRenderer.handleCameraPose(message, {
        platformTransform: trackRenderer.platformTransform,
      });
    }, "CameraPoseParcel")
  );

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

export {viewer, trackRenderer, appEvents, setupWebsocketConnection};
