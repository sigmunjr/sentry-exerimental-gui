import {Cartographic, Math as CesiumMath, ScreenSpaceEventHandler, ScreenSpaceEventType,} from "cesium";

function getViewer() {
  return globalThis.cesiumViewer;
}

function getAppEvents() {
  return globalThis.appEvents;
}

function loadScenarios() {
  if (!globalThis.persistentAppParams.simulatorInfo) {
    return [[], false];
  }
  return [globalThis.persistentAppParams.simulatorInfo.scenarios, true];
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
  const startBtn = container.querySelector("[data-sim-start]");
  const pauseBtn = container.querySelector("[data-sim-pause]");
  let isPaused = false;
  const stopBtn = container.querySelector("[data-sim-stop]");

  const scenarioSelectorHeader = container.querySelector("[data-dynamic-header]");
  scenarioSelectorHeader.classList.add("hidden");
  const scenarioSelectorEl = container.querySelector("[data-scenario-selector]");
  const scenarioStatusEl = container.querySelector("[data-scenario-status]")
  const statusEl = container.querySelector("[data-sim-status]");
  let selectedScenario = "";

  let [scenarios, simulatorConnected]  = loadScenarios();
  const events = getAppEvents();
  const viewer = getViewer();

  updateScenarioSelector();

  if (!toggleBtn || !cancelBtn || !startBtn || !pauseBtn || !stopBtn || !statusEl || !scenarioSelectorEl) {
    throw new Error("Simulation manager missing required elements");
  }

  if (!events) {
    return () => {
    };
  }

  if (!viewer) {
    statusEl.textContent = "Viewer unavailable.";
    toggleBtn.disabled = true;
    return () => {
    };
  }

  let handler = null;
  let listening = false;

  if (!simulatorConnected){
    // This should be done in reset function also
    toggleBtn.hidden = true;
    scenarioStatusEl.textContent = "No simulator connected";
  }

  function updateScenarioSelector() {
    if (Array.isArray(scenarios) && scenarios.length > 0) {
      scenarioStatusEl.textContent = "No scenario selected";
      scenarioSelectorHeader.classList.remove("hidden");
      startBtn.hidden = true;
      createScenarioSelector(scenarios);
    } else {
      scenarioSelectorHeader.classList.add("hidden");
      scenarioStatusEl.textContent = "No scenarios available";
      startBtn.hidden = true;
    }
  }

  function createScenarioSelector(scenarios) {
    scenarioSelectorEl.innerHTML = "";
    scenarioSelectorEl.textContent = "";
    scenarios.forEach((scenario) => {
      const btn = document.createElement("button");
      btn.textContent = scenario;
      btn.classList.add("dynamic-btn");
      btn.addEventListener("click", () => {
        selectScenario(scenario);
      });
      scenarioSelectorEl.appendChild(btn);
    });
  }

  function resetScenarioSelector(){
    scenarioSelectorEl.innerHTML = "";
    scenarioSelectorEl.textContent = "";
    scenarioSelectorHeader.classList.add("hidden");
    startBtn.hidden = true;
  }

  function selectScenario(scenario) {
    // Send scenario to simulator
    const websocket = getWebsocket();
    if (!websocket) {
      setStatus("No websocket connection available.");
      return;
    }

    const payload = {
      type: "SimulationScenario",
      scenario: scenario,
      timestamp: Date.now(),
    };

    try {
      websocket.send(payload);
      setStatus(`Sent SimulationScenario ${payload.scenario}`);
      scenarioStatusEl.textContent = "Ready to simulate: " + scenario;
      selectedScenario = scenario;
      startBtn.hidden = false;
    } catch (error) {
      console.error("Failed to send simulation command", error);
      setStatus("Failed to send command. Check websocket status.");
    }
  }

  function setStatus(message) {
    statusEl.textContent = message;
  }

  function setListening(active, {preserveStatus = false} = {}) {
    listening = active;
    toggleBtn.disabled = active;
    toggleBtn.textContent = active ? "Listening..." : "Update start position";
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

  function sendUpdateStartPosition(cartographic) {
    const websocket = getWebsocket();
    if (!websocket) {
      setStatus("No websocket connection available.");
      return;
    }

    const payload = {
      type: "UpdateStartPosition",
      position: toDegrees(cartographic),
      timestamp: Date.now(),
    };

    try {
      websocket.send(payload);
      setStatus(
          `Sent UpdateStartPosition at ${payload.position.latitude.toFixed(5)}, ${payload.position.longitude.toFixed(5)} (h=${payload.position.height.toFixed(1)}m)`
      );
    } catch (error) {
      console.error("Failed to send simulation command", error);
      setStatus("Failed to send command. Check websocket status.");
    }
  }

  function sendSimulationStart() {
    const websocket = getWebsocket();
    if (!websocket) {
      setStatus("No websocket connection available.");
      return;
    }

    const payload = {
      type: "StartSimulation",
      timestamp: Date.now(),
    };

    try {
      websocket.send(payload);
      setStatus(
          `Sent StartSimulation`
      );
    } catch (error) {
      console.error("Failed to send simulation command", error);
      setStatus("Failed to send command. Check websocket status.");
    }
  }

  function sendSimulationStop(){
    const websocket = getWebsocket();
    if (!websocket) {
      setStatus("No websocket connection available.");
      return;
    }

    const payload = {
      type: "StopSimulation",
      timestamp: Date.now(),
    };

    try {
      websocket.send(payload);
      setStatus(
          `Sent StopSimulation`
      );
    } catch (error) {
      console.error("Failed to send simulation command", error);
      setStatus("Failed to send command. Check websocket status.");
    }
  }

  function sendSimulationPause(pauseMessage){
    const websocket = getWebsocket();
    if (!websocket) {
      setStatus("No websocket connection available.");
      return;
    }

    const payload = {
      type: pauseMessage ? "PauseSimulation" : "UnpauseSimulation",
      timestamp: Date.now(),
    };

    try {
      websocket.send(payload);
      if (pauseMessage){
        setStatus('Sent PauseSimulation');
      }
      else{
        setStatus('Sent UnpauseSimulation')
      }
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

    sendUpdateStartPosition(cartographic);
    setListening(false, {preserveStatus: true});
  }

  function handleSimulatorInit(event) {
    simulatorConnected = true;
    toggleBtn.hidden = false;
    scenarioStatusEl.textContent = "No scenario selected";
    selectedScenario = "";
    scenarios = Array.isArray(event.detail?.scenarios) ? event.detail.scenarios : [];
    updateScenarioSelector();
  }

  function handleSimulatorReset(event) {
    scenarios = [];
    selectedScenario = "";
    simulatorConnected = false;
    toggleBtn.hidden = true;
    scenarioStatusEl.textContent = "No simulator connected";
    resetScenarioSelector();
    setStatus("Idle");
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

  function startSimulation() {
    pauseBtn.hidden = false;
    pauseBtn.textContent = "Pause";
    stopBtn.hidden = false;
    startBtn.textContent = "Restart simulation";
    scenarioStatusEl.textContent = "Simulating scenario " + selectedScenario;
    sendSimulationStart();
    // The buttons should actually only be updated after a "Simulation Started" message is received.
  }

  function togglePauseSimulation() {
    if (isPaused) {
      pauseBtn.textContent = "Pause";
      isPaused = false;
      sendSimulationPause(false);
    }
    else {
      pauseBtn.textContent = "Unpause";
      isPaused = true;
      sendSimulationPause(true);
    }
  }
  function stopSimulation() {
    pauseBtn.hidden = true;
    stopBtn.hidden = true;
    startBtn.textContent = "Start simulation";
    scenarioStatusEl.textContent = "Ready to simulate scenario " + selectedScenario;
    sendSimulationStop();
  }

  createScenarioSelector(scenarios);
  events.addEventListener("simulator-init", handleSimulatorInit);
  events.addEventListener("reset-simulator", handleSimulatorReset);
  toggleBtn.addEventListener("click", startListening);
  cancelBtn.addEventListener("click", cancelListening);
  startBtn.addEventListener("click", startSimulation);
  pauseBtn.addEventListener("click", togglePauseSimulation);
  stopBtn.addEventListener("click", stopSimulation);

  return () => {
    if (events?.removeEventListener) {
      events.removeEventListener("tracker-state", handleSimulatorInit);
    }
    toggleBtn.removeEventListener("click", startListening);
    cancelBtn.removeEventListener("click", cancelListening);
    if (handler) {
      handler.destroy();
      handler = null;
    }
  };
}

// TODO: add a SimulatorInitMessage handler. See for instance TrackRendering::handlePlatformInfo