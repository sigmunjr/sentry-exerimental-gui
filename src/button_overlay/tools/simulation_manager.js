import {
  Cartographic,
  Math as CesiumMath,
  ScreenSpaceEventHandler,
  ScreenSpaceEventType,
} from "cesium";

function getViewer() {
  return globalThis.cesiumViewer;
}

function getWebsocket() {
  return globalThis.websocketConnection;
}

function pickCartographic(viewer, position) {
  if (!viewer || !viewer.scene || !viewer.camera) {
    return null;
  }
  const scene = viewer.scene;
  let cartesian = null;
  if (scene.pickPositionSupported) {
    cartesian = scene.pickPosition(position);
  }
  if (!cartesian) {
    const ray = viewer.camera.getPickRay(position);
    cartesian = ray ? scene.globe.pick(ray, scene) : null;
  }
  if (!cartesian) {
    return null;
  }
  return Cartographic.fromCartesian(cartesian);
}

function toDegrees(cartographic) {
  return {
    latitude: CesiumMath.toDegrees(cartographic.latitude),
    longitude: CesiumMath.toDegrees(cartographic.longitude),
    height: cartographic.height,
  };
}

export default function initSimulationManager(container) {
  const toggleBtn = container.querySelector("[data-sim-toggle]");
  const cancelBtn = container.querySelector("[data-sim-cancel]");
  const statusEl = container.querySelector("[data-sim-status]");
  const viewer = getViewer();

  if (!toggleBtn || !cancelBtn || !statusEl) {
    throw new Error("Simulation manager missing required elements");
  }

  if (!viewer) {
    statusEl.textContent = "Viewer unavailable.";
    toggleBtn.disabled = true;
    return () => {};
  }

  let handler = null;
  let listening = false;

  function setStatus(message) {
    statusEl.textContent = message;
  }

  function setListening(active, {preserveStatus = false} = {}) {
    listening = active;
    toggleBtn.disabled = active;
    toggleBtn.textContent = active ? "Listening…" : "Start terrain picker";
    cancelBtn.hidden = !active;
    if (!active) {
      if (handler) {
        handler.destroy();
        handler = null;
      }
      if (!preserveStatus) {
        setStatus("Idle");
      }
    }
  }

  function sendSimulationStart(cartographic) {
    const websocket = getWebsocket();
    if (!websocket) {
      setStatus("No websocket connection available.");
      return;
    }

    const payload = {
      type: "SimulationStart",
      position: toDegrees(cartographic),
      timestamp: Date.now(),
    };

    try {
      websocket.send(payload);
      setStatus(
        `Sent SimulationStart at ${payload.position.latitude.toFixed(5)}, ${payload.position.longitude.toFixed(5)} (h=${payload.position.height.toFixed(1)}m)`
      );
    } catch (error) {
      console.error("Failed to send simulation command", error);
      setStatus("Failed to send command. Check websocket status.");
    }
  }

  function handleClick(event) {
    const cartographic = pickCartographic(viewer, event.position);
    if (!cartographic) {
      setStatus("Click did not intersect terrain.");
      return;
    }

    sendSimulationStart(cartographic);
    setListening(false, {preserveStatus: true});
  }

  function startListening() {
    if (listening) {
      return;
    }
    handler = new ScreenSpaceEventHandler(viewer.scene.canvas);
    handler.setInputAction(handleClick, ScreenSpaceEventType.LEFT_CLICK);
    setStatus("Click the terrain to place the platform start.");
    setListening(true);
  }

  function cancelListening() {
    setListening(false);
  }

  toggleBtn.addEventListener("click", startListening);
  cancelBtn.addEventListener("click", cancelListening);

  return () => {
    toggleBtn.removeEventListener("click", startListening);
    cancelBtn.removeEventListener("click", cancelListening);
    if (handler) {
      handler.destroy();
      handler = null;
    }
  };
}
