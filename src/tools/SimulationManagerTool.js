import BaseTool from "./BaseTool.js";
import {
  Cartographic,
  Math as CesiumMath,
  ScreenSpaceEventHandler,
  ScreenSpaceEventType,
} from "cesium";

function toDegrees(cartographic) {
  return {
    latitude: CesiumMath.toDegrees(cartographic.latitude),
    longitude: CesiumMath.toDegrees(cartographic.longitude),
    height: cartographic.height,
  };
}

export default class SimulationManagerTool extends BaseTool {
  constructor(core) {
    super("Simulation Manager", core);
    this.state = {
        scenarios: [],
        simulatorConnected: false,
        selectedScenario: "",
        isPaused: false,
        isListening: false,
        status: "Idle"
    };
    this.handler = null;
    
    // Attempt to load initial state from persistent store or similar if moved to StateManager
    // For now we start fresh or rely on connection init messages.
    // Legacy used 'globalThis.persistentAppParams.simulatorInfo', we can try to migrate that if needed.
    // But since connection usually sends 'SimulatorInit' shortly after connect, we might be fine.
    
    const info = this.core.stateManager.get("simulator.info");
    if (info) {
        this.state.scenarios = info.scenarios || [];
        this.state.simulatorConnected = true;
    }
  }

  async activate(container) {
    await super.activate(container);
    const html = await this.loadHtml(new URL("../button_overlay/tools/simulation_manager.html", import.meta.url).href);
    container.innerHTML = html;

    // Cache elements
    this.ui = {
        toggleBtn: container.querySelector("[data-sim-toggle]"),
        cancelBtn: container.querySelector("[data-sim-cancel]"),
        startBtn: container.querySelector("[data-sim-start]"),
        pauseBtn: container.querySelector("[data-sim-pause]"),
        stopBtn: container.querySelector("[data-sim-stop]"),
        scenarioHeader: container.querySelector("[data-dynamic-header]"),
        scenarioSelector: container.querySelector("[data-scenario-selector]"),
        scenarioStatus: container.querySelector("[data-scenario-status]"),
        status: container.querySelector("[data-sim-status]")
    };

    this._bindUi();
    this._bindEvents();
    
    // Initial Render
    this._renderScenarios();
    this._updateUiState();
  }

  deactivate() {
    this._unbindUi();
    this._unbindEvents();
    this._cancelListening();
    super.deactivate();
  }

  // --- Logic ---

  _bindUi() {
      this.ui.toggleBtn.addEventListener("click", () => this._startListening());
      this.ui.cancelBtn.addEventListener("click", () => this._cancelListening());
      this.ui.startBtn.addEventListener("click", () => this._startSimulation());
      this.ui.pauseBtn.addEventListener("click", () => this._togglePause());
      this.ui.stopBtn.addEventListener("click", () => this._stopSimulation());
  }

  _unbindUi() {
      // Event listeners on DOM elements assume they get GC'd when container is cleared, 
      // but explicit removal is safer if we keep references. 
      // Cloning nodes or `innerHTML=""` usually suffices for tools.
  }

  _bindEvents() {
      // The simulator init message comes via connection -> renderer -> appEvent
      // We could also listen to connection manager directly. 
      // Renderer currently dispatches "simulator-init".
      this.core.appEvents.addEventListener("simulator-init", this._onSimulatorInit);
      this.core.appEvents.addEventListener("reset-simulator", this._onResetSimulator); // Is this still fired?
  }

  _unbindEvents() {
      this.core.appEvents.removeEventListener("simulator-init", this._onSimulatorInit);
      this.core.appEvents.removeEventListener("reset-simulator", this._onResetSimulator);
  }

  _onSimulatorInit = (e) => {
      this.state.simulatorConnected = true;
      this.state.scenarios = Array.isArray(e.detail?.scenarios) ? e.detail.scenarios : [];
      this.state.selectedScenario = "";
      this.core.stateManager.set("simulator.info", { scenarios: this.state.scenarios }); // Persist
      this._updateStatus("Simulator connected");
      this._renderScenarios();
      this._updateUiState();
  }

  _onResetSimulator = () => {
      this.state.simulatorConnected = false;
      this.state.scenarios = [];
      this.state.selectedScenario = "";
      this._updateStatus("Idle");
      this._renderScenarios();
      this._updateUiState();
  }

  // --- Interaction ---

  _startListening() {
      if (this.state.isListening) return;
      if (!this.core.viewer) {
          this._updateStatus("Viewer not available");
          return;
      }
      
      this.handler = new ScreenSpaceEventHandler(this.core.viewer.scene.canvas);
      this.handler.setInputAction((e) => this._handleMapClick(e), ScreenSpaceEventType.LEFT_CLICK);
      
      this.state.isListening = true;
      this._updateStatus("Click terrain to set start position");
      this._updateUiState();
  }

  _cancelListening() {
      if (this.handler) {
          this.handler.destroy();
          this.handler = null;
      }
      this.state.isListening = false;
      this._updateStatus("Idle");
      this._updateUiState();
  }
  
  _handleMapClick(e) {
      if (!this.core.viewer) return;
      const scene = this.core.viewer.scene;
      let cart = null;
      
      if (scene.pickPositionSupported) {
          const c = scene.pickPosition(e.position);
          if (c) cart = Cartographic.fromCartesian(c);
      }
      if (!cart) {
          const ray = this.core.viewer.camera.getPickRay(e.position);
          const c = scene.globe.pick(ray, scene);
          if (c) cart = Cartographic.fromCartesian(c);
      }
      
      if (cart) {
          this._sendUpdateStartPosition(cart);
          // Don't cancel immediately? Original did. 
          this._cancelListening(); 
          this._updateStatus("Updated start position");
      } else {
          this._updateStatus("Click missed terrain");
      }
  }

  // --- Commands ---

  _sendUpdateStartPosition(cart) {
      const payload = {
          type: "UpdateStartPosition",
          position: toDegrees(cart),
          timestamp: Date.now()
      };
      this._send(payload);
  }
  
  _selectScenario(name) {
      const payload = {
          type: "SimulationScenario",
          scenario: name,
          timestamp: Date.now()
      };
      if (this._send(payload)) {
          this.state.selectedScenario = name;
          this._updateStatus(`Selected: ${name}`);
          this.ui.scenarioStatus.textContent = `Ready to simulate: ${name}`;
          this._updateUiState();
      }
  }

  _startSimulation() {
      if (this._send({ type: "StartSimulation", timestamp: Date.now() })) {
          this._updateStatus("Sent StartSimulation");
          this.ui.scenarioStatus.textContent = `Simulating: ${this.state.selectedScenario}`;
          this.ui.pauseBtn.disabled = false;
          this.ui.stopBtn.disabled = false;
      }
  }

  _stopSimulation() {
      if (this._send({ type: "StopSimulation", timestamp: Date.now() })) {
           this._updateStatus("Sent StopSimulation");
           this.ui.scenarioStatus.textContent = `Ready: ${this.state.selectedScenario}`;
           this.ui.pauseBtn.disabled = true;
           this.ui.stopBtn.disabled = true;
           this.state.isPaused = false;
           this.ui.pauseBtn.textContent = "Pause";
      }
  }
  
  _togglePause() {
      this.state.isPaused = !this.state.isPaused;
      const type = this.state.isPaused ? "PauseSimulation" : "UnpauseSimulation";
      if (this._send({ type, timestamp: Date.now() })) {
          this.ui.pauseBtn.textContent = this.state.isPaused ? "Unpause" : "Pause";
          this._updateStatus(`Sent ${type}`);
      } else {
          // Revert state if fail
          this.state.isPaused = !this.state.isPaused;
      }
  }

  _send(payload) {
      if (this.core.connectionManager.connected) {
          this.core.connectionManager.send(payload);
          return true;
      } else {
          this._updateStatus("No connection");
          return false;
      }
  }

  // --- UI Updates ---

  _updateStatus(msg) {
      if (this.ui.status) this.ui.status.textContent = msg;
  }

  _updateUiState() {
      if (!this.ui.toggleBtn) return;
      
      const connected = this.state.simulatorConnected;
      const listening = this.state.isListening;
      
      this.ui.toggleBtn.hidden = !connected;
      this.ui.toggleBtn.disabled = listening;
      this.ui.toggleBtn.textContent = listening ? "Listening..." : "Update start position";
      
      this.ui.cancelBtn.hidden = !listening;
      
      // Start is enabled if connected and scenario selected
      this.ui.startBtn.disabled = !connected || !this.state.selectedScenario;
      
      this.ui.scenarioStatus.textContent = !connected 
         ? "No simulator connected" 
         : (this.state.selectedScenario 
            ? `Ready to simulate: ${this.state.selectedScenario}` 
            : "No scenario selected");
            
      if (this.state.scenarios.length === 0) {
           this.ui.scenarioHeader.classList.add("hidden");
      } else {
           this.ui.scenarioHeader.classList.remove("hidden");
      }
  }

  _renderScenarios() {
      if (!this.ui.scenarioSelector) return;
      this.ui.scenarioSelector.innerHTML = "";
      this.state.scenarios.forEach(name => {
          const btn = document.createElement("button");
          btn.textContent = name;
          btn.classList.add("dynamic-btn");
          btn.onclick = () => this._selectScenario(name);
          this.ui.scenarioSelector.appendChild(btn);
      });
  }
}
