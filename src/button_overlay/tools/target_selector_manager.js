import {
  Cartographic,
  Math as CesiumMath,
  ScreenSpaceEventHandler,
  ScreenSpaceEventType,
  CallbackProperty,
  Color,
  defined
} from "cesium";

function getViewer() {
  return globalThis.cesiumViewer;
}

function getAppEvents() {
  return globalThis.appEvents;
}

function loadManuallySelectedTrack() {
  if (!globalThis.persistentAppParams.manuallySelectedTrack) {
    return null;
  }
  return globalThis.persistentAppParams.manuallySelectedTrack;
}

function loadProtectArea() {
  return globalThis.persistentAppParams.protectArea;
}

function resetProtectArea() {
  globalThis.persistentAppParams.protectArea = globalThis.persistentAppParams.initialProtectArea;
  return globalThis.persistentAppParams.initialProtectArea;
}

function loadTargetSelectorParams() {
  return globalThis.persistentAppParams.targetSelectorParams;
}

function resetTargetSelectorParams() {
  globalThis.persistentAppParams.targetSelectorParams = globalThis.persistentAppParams.initialTargetSelectorParams;
  return globalThis.persistentAppParams.initialTargetSelectorParams;
}

function getWebsocket() {
  return globalThis.websocketConnection;
}

function getTargetSelectionState() {
  if (!globalThis.selectionState) {
    globalThis.selectionState = {modeType: "target-selection", mode: null};
  }
  return globalThis.selectionState;
}

function setSelectionMode(nextMode) {
  const state = getTargetSelectionState();
  const mode = nextMode || null;
  state.modeType = "target-selection";
  state.mode = mode;

  const events = getAppEvents();
  if (events?.dispatchEvent) {
    events.dispatchEvent(
      new CustomEvent("target-selection-mode-changed", {
        detail: {
          modeType: "target-selection",
          mode: mode
        },
      }),
    );
  }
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
    return [null, null];
  }
  return [Cartographic.fromCartesian(cartesian), cartesian];
}

function toDegrees(cartographic) {
  return [
    CesiumMath.toDegrees(cartographic.latitude),
    CesiumMath.toDegrees(cartographic.longitude),
  ];
}

export default function initTargetSelectorManager(container) {
  const modeLabelEl = container.querySelector(
    "[data-target-selection-status-label]",
  );
  const modeLightEl = container.querySelector(
    "[data-target-selection-status-light]",
  );
  const buttons = Array.from(
    container.querySelectorAll("[data-select-mode]"),
  )
  if (!buttons.length) {
    return () => {
    };
  }
  const resetSortBtns = Array.from(
    container.querySelectorAll("[data-reset-sort]"),
  );
  if (!resetSortBtns.length) {
    return () => {
    };
  }

  const inputMapping = globalThis.inputMapping;
  const CONTEXT_NAME = "target_selection_panel.active";
  if (inputMapping) {
    inputMapping.setContext(CONTEXT_NAME, true);
  }

  const manualTrackEl = container.querySelector("[data-manually-chosen-track]");
  let manuallySelectedTrack = loadManuallySelectedTrack()
  if (manuallySelectedTrack) {
    manualTrackEl.textContent = "Manually selected " + manuallySelectedTrack;
    // resetSortBtn.disabled = false;
  }
  // } else {
  //   resetSortBtn.disabled = true;
  // }

  // Some input mapping stuff

  // Protect area:
  const addAreaBtn = container.querySelector("[data-add-area]");
  const cancelAreaBtn = container.querySelector("[data-area-cancel]");
  const removeAreaBtn = container.querySelector("[data-remove-area]");
  const resetAreaBtn = container.querySelector("[data-reset-area]");
  let areaVertices = null;
  let activeWorldVertices = null;
  let activeShape = null; // Shape for showing what is being drawn

  let optionalProtectArea = loadProtectArea();
  if (optionalProtectArea) {
    removeAreaBtn.hidden = false;
  }

  // Target selector params
  const reconfigureBtn = container.querySelector("[data-config-params]");
  const cancelReconfigureBtn = container.querySelector("[data-config-close]");
  const saveSelectionBtn = container.querySelector("[data-save-selection]");
  const resetParameterSelectionBtn = container.querySelector("[data-reset-selection]");
  const parametersEl = container.querySelector("[data-parameter-container]");

  const statusEl = container.querySelector("[data-selector-status]");
  const events = getAppEvents();
  const viewer = getViewer();
  let savedParametersStruct = loadTargetSelectorParams();
  // If not connected, loadTargetSelectorParams is null, then set status message to "Check websocket status"
  // Hide start area picker

  if (savedParametersStruct) {
    reconfigureBtn.hidden = false;
  } else {
    addAreaBtn.hidden = true;
    setStatus("Check connection status");
  }

  let parameterSelection = null;

  if (!manualTrackEl || !addAreaBtn || !cancelAreaBtn || !removeAreaBtn || !resetAreaBtn ||
    !reconfigureBtn || !cancelReconfigureBtn || !saveSelectionBtn ||
    !parametersEl || !statusEl) {
    throw new Error("Simulation manager missing required elements");
  }

  // selectTrackBtn.disabled = true;
  // clearTrackBtn.disabled = true;
  // flagTrackBtn.disabled = true;

  if (!viewer) {
    statusEl.textContent = "Viewer unavailable.";
    return () => {
    };
  }

  let areaHandler = null;
  let areaListening = false;
  let reconfiguring = false;

  function setStatus(message) {
    statusEl.textContent = message;
  }

  function applyModeToUi(mode) {
    buttons.forEach((btn) => {
      const btnMode = btn.dataset.selectMode;
      if (!btnMode) return;
      if (mode && btnMode === mode) {
        btn.classList.add("is-active");
      } else {
        btn.classList.remove("is-active");
      }
    });

    if (modeLightEl) {
      modeLightEl.classList.remove(
        "is-target",
        "is-nonhostile",
        "is-hostile",
        "is-off"
      );
      if (mode === "target") {
        modeLightEl.classList.add("is-target");
      } else if (mode === "nonhostile") {
        modeLightEl.classList.add("is-nonhostile");
      } else if (mode === "hostile") {
        modeLightEl.classList.add("is-hostile");
      } else {
        modeLightEl.classList.add("is-off");
      }
    }

    if (modeLabelEl) {
      if (mode === "target") {
        modeLabelEl.textContent = "Select Target";
      } else if (mode === "nonhostile") {
        modeLabelEl.textContent = "Mark as non-hostile";
      } else if (mode === "hostile") {
        modeLabelEl.textContent = "Mark as hostile";
      } else {
        modeLabelEl.textContent = "Off";
      }
    }
  }

  const unregisterActions = [];
  if (inputMapping) {
    unregisterActions.push(
      inputMapping.registerAction("target_selection_panel.action.select_mode.target", () => {
        const state = getTargetSelectionState();
        let currentMode = null;
        if (state.modeType === "target-selection") {
          currentMode = state.mode || null;
        }
        const nextMode = currentMode === "target" ? null : "target";
        setSelectionMode(nextMode);
        applyModeToUi(nextMode);
      })
    );

    unregisterActions.push(
      inputMapping.registerAction("target_selection_panel.action.select_mode.hostile", () => {
        const state = getTargetSelectionState();
        let currentMode = null;
        if (state.modeType === "target-selection") {
          currentMode = state.mode || null;
        }
        const nextMode = currentMode === "hostile" ? null : "hostile";
        setSelectionMode(nextMode);
        applyModeToUi(nextMode);
      })
    );

    unregisterActions.push(
      inputMapping.registerAction("target_selection_panel.action.select_mode.nonhostile", () => {
        const state = getTargetSelectionState();
        let currentMode = null;
        if (state.modeType === "target-selection") {
          currentMode = state.mode || null;
        }
        const nextMode = currentMode === "nonhostile" ? null : "nonhostile";
        setSelectionMode(nextMode);
        applyModeToUi(nextMode);
      })
    );
  }

  function createConfigurationMenu(parameterStruct) {
    parametersEl.innerHTML = "";
    parameterSelection = {};
    for (const name in parameterStruct) {
      const config = parameterStruct[name];
      parameterSelection[name] = config.value;
      const row = document.createElement("div");
      const label = document.createElement("label");
      label.textContent = `${name}: `;
      row.appendChild(label);

      const range = document.createElement("input");
      range.type = "range";
      range.min = config.lower;
      range.max = config.upper;
      range.step = config.step;
      range.value = config.value;
      range.style.width = "120px";

      const num = document.createElement("input");
      num.type = "number";
      num.min = config.lower;
      num.max = config.upper;
      num.step = config.step;
      num.value = config.value;
      num.style.width = "60px";
      num.style.marginLeft = "5px";

      // Sync range <-> number
      range.oninput = () => {
        num.value = range.value;
        parameterSelection[name] = parseFloat(range.value);
      };
      num.oninput = () => {
        range.value = num.value;
        parameterSelection[name] = parseFloat(num.value);
      };

      row.appendChild(range);
      row.appendChild(num);
      parametersEl.appendChild(row);
    }
  }

  function setAreaListening(active) {
    areaListening = active;
    addAreaBtn.disabled = active;
    addAreaBtn.textContent = active ? "Listening…" : "Start protect area picker";
    cancelAreaBtn.hidden = !active;
    if (!active) {
      if (areaHandler) {
        areaHandler.destroy();
        activeShape = null;
        areaHandler = null;
      }
    }
  }

  function setReconfigureListening(active) {
    reconfiguring = active;
    reconfigureBtn.disabled = active;
    reconfigureBtn.textContent = active ? "Reconfiguring…" : "Configure selection parameters";
    cancelReconfigureBtn.hidden = !active;
    saveSelectionBtn.hidden = !active
    if (active) {
      createConfigurationMenu(savedParametersStruct);
    } else {
      parametersEl.innerHTML = "";
    }
  }

  function handleToggleClick(event) {
    // console.log("Handling toggle click");
    const button = event.currentTarget;
    if (!button) return;
    const btnMode = button.dataset.selectMode;
    if (!btnMode) return;
    // console.log("Got button mode");
    const state = getTargetSelectionState();
    let currentMode = null;
    if (state.modeType === "target-selection") {
      currentMode = state.mode || null;
    }
    const nextMode = currentMode === btnMode ? null : btnMode;
    setSelectionMode(nextMode);
    applyModeToUi(nextMode);
  }

  function handleResetSort(/*event*/) {
    // Could potentially exit selection mode when reset sort is pressed
    const websocket = getWebsocket();
    if (!websocket) {
      console.log("handleResetSort: No websocket connection available");
      return;
    }
    const payload = {
      type: "RestartAutomaticSort",
    }
    try {
      websocket.send(payload);
      console.log("handleResetSort: sent reset sort");
      manuallySelectedTrack = null;
      globalThis.persistentAppParams.manuallySelectedTrack = null;
      manualTrackEl.textContent = "Automatically sorting tracks";
    } catch (error) {
      console.error("Failed to restart automatic sorting", error);
    }

    }

  function handleModeChange(/*event*/) {
    applyModeToUi(null);
  }
  // Function for sending the protect area - should be triggered after pressing add area button followed by a right
  // mouse press. Before actually sending to simulator, have some check that there are at least three non-collinear
  // points. Then find convex hull and send that to simulator/sentry

  function handleAreaLeftClick(event) {
    const [cartographic, worldPos] = pickCartographic(viewer, event.position);
    if (!cartographic) {
      setStatus("Click did not intersect terrain.");
      return;
    }
    areaVertices.push(toDegrees(cartographic));
    if (activeWorldVertices.length === 0) {
      activeWorldVertices.push(worldPos);
      activeWorldVertices.push(worldPos); // Placeholder for current mouse position
      const dynamicPositions = new CallbackProperty(() => {
        return activeWorldVertices;
      }, false);

      activeShape = viewer.entities.add({
        polyline: {
          positions: dynamicPositions,
          clampToGround: true,
          width: 3,
          material: Color.YELLOW,
        },
      });

    } else {
      activeWorldVertices.splice(activeWorldVertices.length - 1, 0, worldPos);
    }
  }

  function handleMouseMove(event) {
    if (activeWorldVertices.length < 2) return;
    if (viewer.scene.pickPositionSupported) {
      const newPosition = viewer.scene.pickPosition(event.endPosition);
      if (defined(newPosition)) {
        activeWorldVertices[activeWorldVertices.length - 1] = newPosition;
      }
    }

  }

  function handleAreaRightClick() {
    sendProtectArea();
    viewer.entities.remove(activeShape);
    areaVertices = null;
    activeWorldVertices = null;
    setAreaListening(false);
  }

  function removeArea() {
    const websocket = getWebsocket();
    if (!websocket) {
      setStatus("No websocket connection available.");
      return;
    }
    const payload = {
      type: "RemoveProtectArea",
    };
    try {
      websocket.send(payload);
      setStatus(`Sent RemoveProtectArea`);
      events.dispatchEvent(new CustomEvent("update-protect-area", {detail: null}))
      optionalProtectArea = null;
      removeAreaBtn.hidden = true;
      resetAreaBtn.hidden = false;
    } catch (error) {
      console.error("Failed to send simulation command", error);
      setStatus("Failed to send command. Check websocket status.");
    }
  }

  function resetArea() {
    resetAreaBtn.hidden = true;
    resetProtectArea();
    optionalProtectArea = loadProtectArea();
    if (optionalProtectArea && optionalProtectArea.length >= 3) {
      removeAreaBtn.hidden = false;
    }
    events.dispatchEvent(new CustomEvent("update-protect-area", {detail: optionalProtectArea}))
  }

  function sendProtectArea() {
    const websocket = getWebsocket();
    if (!websocket) {
      setStatus("No websocket connection available.");
      return;
    }
    if (areaVertices && Array.isArray(areaVertices) && areaVertices.length < 3) {
      setStatus("Failed to send protect area - at least three non-collinear vertices needed");
      return;
    }
    // TODO: Add check/convert to convex hull in correct order
    const payload = {
      type: "ProtectArea",
      vertices: areaVertices,
    }
    try {
      websocket.send(payload);
      globalThis.persistentAppParams.protectArea = areaVertices;
      events.dispatchEvent(new CustomEvent("update-protect-area", {detail: areaVertices}))
      setStatus('Sent Protect area');
      removeAreaBtn.hidden = false;
      resetAreaBtn.hidden = false;
    } catch (error) {
      console.error("Failed to send simulation command", error);
      setStatus("Failed to send command. Check websocket status.");
    }
  }

  function sendParameterSelection() {
    const websocket = getWebsocket();
    if (!websocket) {
      setStatus("No websocket connection available.");
      return;
    }
    if (!parameterSelection) {
      setStatus("No parameters selected");
    }
    const payload = {
      type: "UpdateTargetSelectorParams",
      params: parameterSelection,
    }
    try {
      websocket.send(payload);
      setStatus('Sent target selector parameters area');
      globalThis.persistentAppParams.targetSelectorParams = parameterStructWithBounds(parameterSelection);
      savedParametersStruct = parameterStructWithBounds(parameterSelection);
      removeAreaBtn.hidden = false;
      resetAreaBtn.hidden = false;
    } catch (error) {
      console.error("Failed to send simulation command", error);
      setStatus("Failed to send command. Check websocket status.");
    }
  }

  function parameterStructWithBounds(parameterStruct) {
    let parametersWithBounds = {};
    for (const name in parameterStruct) {
      parametersWithBounds[name] = {
        lower: savedParametersStruct[name].lower,
        upper: savedParametersStruct[name].upper,
        step: savedParametersStruct[name].step,
        value: parameterStruct[name],
      };
    }
    return parametersWithBounds;
  }

  function handleSelectorParams(event) {
    reconfigureBtn.hidden = false;
    setStatus("Received parameters");
    savedParametersStruct = event.parameters;
    if (reconfiguring) {
      createConfigurationMenu(savedParametersStruct);
    }
  }

  function handleProtectArea(event) {
    // Add functionality for drawing the protect area
    setStatus("Received area");
    removeAreaBtn.hidden = false;
  }

  function resetTargetSelector(event) {
    addAreaBtn.hidden = true;
    cancelAreaBtn.hidden = true;
    removeAreaBtn.hidden = true;
    reconfigureBtn.hidden = true;
    parametersEl.innerHTML = "";
    parameterSelection = {};
    reconfiguring = false;
    saveSelectionBtn.hidden = true;
    optionalProtectArea = null;
    resetParameterSelectionBtn.hidden = true;
    setStatus("Check connection status");
  }

  function startAreaListening() {
    if (areaListening) {
      return;
    }
    areaVertices = []
    activeWorldVertices = []
    areaHandler = new ScreenSpaceEventHandler(viewer.scene.canvas);
    areaHandler.setInputAction(handleAreaLeftClick, ScreenSpaceEventType.LEFT_CLICK);
    areaHandler.setInputAction(handleMouseMove, ScreenSpaceEventType.MOUSE_MOVE);
    areaHandler.setInputAction(handleAreaRightClick, ScreenSpaceEventType.RIGHT_CLICK);
    setAreaListening(true);
  }

  function cancelAreaListening() {
    setAreaListening(false);
  }

  function startReconfiguring() {
    if (reconfiguring) {
      return;
    }
    setReconfigureListening(true);
  }

  function cancelReconfiguring() {
    setReconfigureListening(false);
    resetParameterSelectionBtn.hidden = false;
  }

  function saveConfiguration() {
    sendParameterSelection();
    resetParameterSelectionBtn.hidden = false;
  }

  function resetConfiguration() {
    console.log("Attempting resetting");
    savedParametersStruct = resetTargetSelectorParams();
    if (reconfiguring) {
      createConfigurationMenu(savedParametersStruct);
    }
    resetParameterSelectionBtn.hidden = true;
  }

  events.addEventListener("interception-mode-changed", handleModeChange)
  buttons.forEach((btn) => {
    btn.addEventListener("click", handleToggleClick);
  })

  resetSortBtns.forEach(btn => {
    btn.addEventListener("click", handleResetSort);
  });
  // Handle incoming messages
  events.addEventListener("target-selector-params", handleSelectorParams);
  events.addEventListener("target-selector-area", handleProtectArea);
  events.addEventListener("reset-target-selector", resetTargetSelector);

  // Handle button presses
  addAreaBtn.addEventListener("click", startAreaListening);
  cancelAreaBtn.addEventListener("click", cancelAreaListening);
  removeAreaBtn.addEventListener("click", removeArea);
  resetAreaBtn.addEventListener("click", resetArea);

  // ReconfigureBtn should be hidden until the first time a configuration is available
  reconfigureBtn.addEventListener("click", startReconfiguring);
  cancelReconfigureBtn.addEventListener("click", cancelReconfiguring);
  saveSelectionBtn.addEventListener("click", saveConfiguration);
  resetParameterSelectionBtn.addEventListener("click", resetConfiguration);

  return () => {
    if (inputMapping) {
      inputMapping.setContext(CONTEXT_NAME, false);
      unregisterActions.forEach(unsub => unsub());
    }

    addAreaBtn.removeEventListener("click", startAreaListening);
    cancelAreaBtn.removeEventListener("click", cancelAreaListening);
    removeAreaBtn.removeEventListener("click", removeArea);
    resetAreaBtn.removeEventListener("click", resetArea)
    reconfigureBtn.removeEventListener("click", startReconfiguring);
    cancelReconfigureBtn.removeEventListener("click", cancelReconfiguring);
    saveSelectionBtn.removeEventListener("click", saveConfiguration);
    resetParameterSelectionBtn.removeEventListener("click", resetConfiguration);

    if (areaHandler) {
      areaHandler.destroy();
      areaHandler = null;
    }
    buttons.forEach((btn) => {
      btn.removeEventListener("click", handleToggleClick);
    });
  };

}

// TODO: For the protect area, have a ensurevalidconvexhull method on both sides
// TODO: Set prioritized target manually