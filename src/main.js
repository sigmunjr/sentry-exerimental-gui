import {
  Cartesian2,
  Cartesian3,
  Cartographic,
  Credit,
  Ellipsoid,
  IonImageryProvider,
  Math as CesiumMath,
  SceneMode,
  Terrain,
  Viewer,
  WebMapTileServiceImageryProvider,
  WebMercatorProjection,
  Rectangle,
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

/**
 * Application entry point. This module builds the Cesium viewer, attaches the overlay UI,
 * and registers websocket handlers that feed live data into the scene.
 */
// Create the Cesium Viewer. This is the core map widget that renders the globe and entities.
const viewer = new Viewer("cesiumContainer", {
  terrain: Terrain.NONE,
  imageryProvider: new IonImageryProvider({assetId: 2}),
  vrButton: false,
  timeline: false,
  animation: false,
});
globalThis.cesiumViewer = viewer;

// Keep the selection indicator aligned with the selected entity. Cesium leaves it at the
// camera focus by default which can be confusing for new operators.
viewer.selectedEntityChanged.addEventListener((entity) => {
  if (!entity) return;
  const time = viewer.clock.currentTime;
  let pos = entity.position && entity.position.getValue(time);
  if (entity.polyline) {
    let pos2 = entity.polyline.positions.getValue(time)[1];
    viewer.selectionIndicator.viewModel.position = pos2;
  } else if (pos) {
    // Move the glowing pin to the billboard anchor
    viewer.selectionIndicator.viewModel.position = pos;
  }
});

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

const defaultProjection = viewer.scene.mapProjection;
const MIN_CAMERA_HEIGHT = 10.0;
const MORPH_DURATION_SECONDS = 0.8;

let is2DMode = false;
let isTransitioning = false;
let stored3DView = null;
let stored2DView = null;

// Lightweight UI button that lets operators flip between 3D and 2D without opening the toolbar.
const sceneModeButton = document.createElement("button");
sceneModeButton.id = "sceneModeToggle";
sceneModeButton.type = "button";
document.body.appendChild(sceneModeButton);

function updateSceneModeButton() {
  if (is2DMode) {
    sceneModeButton.textContent = "3D";
    sceneModeButton.title = "Switch to 3D";
  } else {
    sceneModeButton.textContent = "2D";
    sceneModeButton.title = "Switch to 2D";
  }
}

updateSceneModeButton();

sceneModeButton.addEventListener("click", () => {
  if (isTransitioning) {
    return;
  }
  isTransitioning = true;
  const next = is2DMode ? switchTo3D() : switchTo2D();
  Promise.resolve(next)
    .catch((error) => {
      console.error("Failed to toggle scene mode", error);
    })
    .finally(() => {
      isTransitioning = false;
    });
});

const wsUrl = import.meta.env.VITE_WS_URL || "ws://localhost:8765";
globalThis.defaultWebsocketUrl = wsUrl;

let activeWebsocket = null;
let activeWebsocketCleanup = null;

function dispatchConnectionStatus(connected, url) {
  appEvents.dispatchEvent(
    new CustomEvent("connection-status", {detail: {connected, url}})
  );
}

/**
 * Opens a websocket and routes incoming data to renderers and UI listeners.
 * Calling this again swaps out the previous connection so only one socket stays live.
 */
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

/**
 * Finds a reasonable focus point for camera transitions by ray-casting through the screen centre.
 * Falls back to the camera position projected on the ellipsoid when nothing is hit.
 */
function getCameraFocus(scene, camera) {
  const ellipsoid = scene?.globe?.ellipsoid || Ellipsoid.WGS84;
  const canvas = scene?.canvas;
  if (!canvas) {
    return Cartesian3.clone(camera.position, new Cartesian3());
  }

  // Start by shooting a ray through the middle of the canvas. When the ray hits the globe we
  // use that point as our focus. This keeps the camera transitions centered on the operator's view.
  const windowPosition = new Cartesian2(
    canvas.clientWidth * 0.5,
    canvas.clientHeight * 0.5
  );

  const pickRay = camera.getPickRay(windowPosition);
  if (pickRay && scene.globe) {
    const pick = scene.globe.pick(pickRay, scene);
    if (pick) {
      return pick;
    }
  }

  if (scene.pickPositionSupported) {
    const pickFromDepth = scene.pickPosition(windowPosition);
    if (pickFromDepth) {
      return pickFromDepth;
    }
  }

  const projected = ellipsoid.scaleToGeodeticSurface(
    camera.position,
    new Cartesian3()
  );
  return projected || Cartesian3.clone(camera.position, new Cartesian3());
}

/**
 * Captures the camera orientation, range, and a fallback focus so we can restore this view later.
 */
function captureCurrentView() {
  const focus = getCameraFocus(viewer.scene, viewer.camera);
  const ellipsoid = viewer.scene?.globe?.ellipsoid || Ellipsoid.WGS84;
  const focusCartographic =
    ellipsoid.cartesianToCartographic(focus) ||
    Cartographic.clone(viewer.camera.positionCartographic, new Cartographic());

  const range = Cartesian3.distance(viewer.camera.position, focus);
  const safeRange = Number.isFinite(range) && range > 0 ? range : viewer.camera.positionCartographic.height;

  return {
    focus,
    focusCartographic,
    range: Math.max(safeRange, MIN_CAMERA_HEIGHT),
    heading: viewer.camera.heading,
    pitch: viewer.camera.pitch,
    roll: viewer.camera.roll,
    positionCartesian: Cartesian3.clone(viewer.camera.position),
  };
}

/**
 * Positions the camera above the current focus before switching layouts so the 2D morph feels smooth.
 */
function flyToTopDown(focusCartographic, range, heading) {
  // Move straight above the current focus point while keeping the same heading so the
  // switch to 2D feels like a natural pivot rather than a teleport.
  const altitude = (focusCartographic?.height || 0) + Math.max(range, MIN_CAMERA_HEIGHT);
  const destination = Cartesian3.fromRadians(
    focusCartographic.longitude,
    focusCartographic.latitude,
    altitude
  );

  return new Promise((resolve) => {
    viewer.camera.flyTo({
      destination,
      orientation: {
        heading,
        pitch: -CesiumMath.PI_OVER_TWO,
        roll: 0.0,
      },
      duration: 1.0,
      complete: resolve,
      cancel: resolve,
    });
  });
}

/**
 * Wraps Cesium's asynchronous morphing callbacks in a promise so callers can await scene changes.
 */
function morphScene(startMorph, duration = MORPH_DURATION_SECONDS) {
  // Cesium scene morphing is asynchronous. Wrap it in a promise so our callers can await
  // the moment the engine finishes shuffling terrain and imagery tiles.
  return new Promise((resolve) => {
    let settled = false;
    const remove = viewer.scene.morphComplete.addEventListener(() => {
      if (settled) {
        return;
      }
      settled = true;
      remove();
      resolve();
    });

    try {
      startMorph(duration);
    } catch (error) {
      console.error("Failed to start morph", error);
      remove();
      settled = true;
      resolve();
      return;
    }

    if (duration === 0) {
      Promise.resolve().then(() => {
        if (!settled) {
          remove();
          settled = true;
          resolve();
        }
      });
    } else {
      setTimeout(() => {
        if (!settled) {
          remove();
          settled = true;
          resolve();
        }
      }, Math.ceil((duration + 0.1) * 1000));
    }
  });
}

/**
 * Stores the current 3D view, morphs the scene into 2D, and keeps the field of view centred on the operator.
 */
async function switchTo2D() {
  const snapshot = captureCurrentView();
  stored3DView = snapshot;

  await flyToTopDown(snapshot.focusCartographic, snapshot.range, snapshot.heading);

  const topDownSnapshot = captureCurrentView();
  const ellipsoid = viewer.scene.globe?.ellipsoid || Ellipsoid.WGS84;
  let viewRectangle = viewer.camera.computeViewRectangle(
    ellipsoid,
    new Rectangle()
  );

  cameraRenderer.setSceneMode("2D");
  await morphScene((duration) => viewer.scene.morphTo2D(duration));

  if (viewer.scene.mode !== SceneMode.SCENE2D) {
    viewer.scene.morphTo2D(0);
  }

  viewer.mapProjection = new WebMercatorProjection();
  cameraRenderer.setSceneMode("2D");

  if (!viewRectangle) {
    const clamp = CesiumMath.clamp;
    const carto = topDownSnapshot.focusCartographic;
    const angularDelta = Math.max(
      CesiumMath.toRadians(0.5),
      snapshot.range / (ellipsoid.maximumRadius * 5)
    );
    const west = clamp(
      carto.longitude - angularDelta,
      -CesiumMath.PI,
      CesiumMath.PI
    );
    const east = clamp(
      carto.longitude + angularDelta,
      -CesiumMath.PI,
      CesiumMath.PI
    );
    const south = clamp(
      carto.latitude - angularDelta,
      -CesiumMath.PI_OVER_TWO,
      CesiumMath.PI_OVER_TWO
    );
    const north = clamp(
      carto.latitude + angularDelta,
      -CesiumMath.PI_OVER_TWO,
      CesiumMath.PI_OVER_TWO
    );
    viewRectangle = Rectangle.fromRadians(west, south, east, north);
  }

  viewer.camera.setView({
    destination: viewRectangle,
  });

  stored2DView = {
    rectangle: viewRectangle,
  };

  is2DMode = true;
  updateSceneModeButton();
}

/**
 * Restores the stored 3D camera snapshot after morphing back from 2D mode.
 */
async function switchTo3D() {
  viewer.mapProjection = defaultProjection;

  await morphScene((duration) => viewer.scene.morphTo3D(duration));

  if (viewer.scene.mode !== SceneMode.SCENE3D) {
    viewer.scene.morphTo3D(0);
  }

  const target = stored3DView || captureCurrentView();

  viewer.camera.setView({
    destination: target.positionCartesian,
    orientation: {
      heading: target.heading,
      pitch: target.pitch,
      roll: target.roll,
    },
  });

  cameraRenderer.setSceneMode("3D");

  is2DMode = false;
  updateSceneModeButton();
}

setupWebsocketConnection(wsUrl);

export {viewer, trackRenderer, appEvents, setupWebsocketConnection};
