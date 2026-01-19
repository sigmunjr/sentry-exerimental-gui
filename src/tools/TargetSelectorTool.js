import BaseTool from "./BaseTool.js";
import {
  Cartographic,
  Math as CesiumMath,
  ScreenSpaceEventHandler,
  ScreenSpaceEventType,
  CallbackProperty,
  Color,
  defined
} from "cesium";

function toDegrees(cartographic) {
  return [
    CesiumMath.toDegrees(cartographic.latitude),
    CesiumMath.toDegrees(cartographic.longitude),
  ];
}

export default class TargetSelectorTool extends BaseTool {
  constructor(core) {
    super("Target Selector Manager", core);
    this.state = {
        mode: null,          // "target" | "hostile" | "nonhostile" | null
        protectArea: null,   // Array of points or null
        areaVertices: [],    // WIP vertices
        activeWorldVertices: [], // WIP world pos for drawing
        isDrawingArea: false,
        isReconfiguring: false,
        params: null,        // { name: { value, lower, upper, step } }
        manuallySelectedTrack: null
    };
    
    // Attempt load from state manager
    this.state.protectArea = this.core.stateManager.get("targetSelector.protectArea") || null;
    this.state.params = this.core.stateManager.get("targetSelector.params") || null;
    this.windowMode = this.core.stateManager.get("targetSelector.windowMode") || "minimized"; // Default to minimized
    
    this.areaHandler = null;
    this.activeShape = null;
    this.inputContextValues = {}; 
  }

  async activate(container) {
    await super.activate(container);
    const html = await this.loadHtml(new URL("../button_overlay/tools/target_selector_manager.html", import.meta.url).href);
    container.innerHTML = html;

    this.ui = {
        modeBtns: container.querySelectorAll("[data-select-mode]"),
        statusLight: container.querySelector("[data-target-selection-status-light]"),
        statusLabel: container.querySelector("[data-target-selection-status-label]"),
        resetSortBtns: container.querySelectorAll("[data-reset-sort]"),
        manualTrack: container.querySelector("[data-manually-chosen-track]"),
        
        // Area
        addAreaBtn: container.querySelector("[data-add-area]"),
        cancelAreaBtn: container.querySelector("[data-area-cancel]"),
        removeAreaBtn: container.querySelector("[data-remove-area]"),
        resetAreaBtn: container.querySelector("[data-reset-area]"),

        // Config
        configBtn: container.querySelector("[data-config-params]"),
        closeConfigBtn: container.querySelector("[data-config-close]"),
        saveConfigBtn: container.querySelector("[data-save-selection]"),
        resetConfigBtn: container.querySelector("[data-reset-selection]"),
        paramsContainer: container.querySelector("[data-parameter-container]"),
        
        status: container.querySelector("[data-selector-status]"),
        
        // Minimized
        restoreBtn: container.querySelector(".minimized-restore-btn"),
        dragHandle: container.querySelector(".minimized-move-btn"),
        panelNormal: container.querySelector(".panel-normal"),
        panelMinimized: container.querySelector(".panel-minimized")
    };


    this._bindUi();
    this._enableInputContext();
    this._updateUi();

    // Force restore mode (since we might have reset logic or not)
    const savedMode = this.windowMode;
    this.windowMode = null; // force update
    this.setMode(savedMode);
  }

  deactivate() {
    this._disableInputContext();
    this._cancelDrawing();
    this._unbindUi();
    // Do NOT reset windowMode so we remember it for next time
    super.deactivate();
  }

  // --- Logic ---
  
  _bindUi() {
      // Modes
      this.ui.modeBtns.forEach(btn => {
          btn.onclick = () => this._toggleMode(btn.dataset.selectMode);
      });
      
      // Sort
      this.ui.resetSortBtns.forEach(btn => {
         btn.onclick = () => this._resetSort();
      });
      
      // Area
      this.ui.addAreaBtn.onclick = () => this._startDrawing();
      this.ui.cancelAreaBtn.onclick = () => this._cancelDrawing();
      this.ui.removeAreaBtn.onclick = () => this._removeProtectArea();
      this.ui.resetAreaBtn.onclick = () => this._resetProtectArea();
      
      // Config
      this.ui.configBtn.onclick = () => this._startReconfiguring();
      this.ui.closeConfigBtn.onclick = () => this._stopReconfiguring();
      this.ui.saveConfigBtn.onclick = () => this._saveConfiguration();
      this.ui.resetConfigBtn.onclick = () => this._resetConfiguration();
      
      // Events
      this.core.appEvents.addEventListener("target-selector-params", this._onParamsReceived);
      this.core.appEvents.addEventListener("target-selector-area", this._onAreaReceived);
      this.core.appEvents.addEventListener("reset-target-selector", this._onReset);
      
      // Minimized
      if (this.ui.restoreBtn) this.ui.restoreBtn.onclick = () => this.setMode("normal");
  }

  _unbindUi() {
      this.core.appEvents.removeEventListener("target-selector-params", this._onParamsReceived);
      this.core.appEvents.removeEventListener("target-selector-area", this._onAreaReceived);
      this.core.appEvents.removeEventListener("reset-target-selector", this._onReset);
  }
  
  _setMode(mode) {
      this.state.mode = mode;
      
      this.core.appEvents.dispatchEvent(new CustomEvent("target-selection-mode-changed", {
          detail: { modeType: "target-selection", mode }
      }));
      
      this._updateUi();
  }

  _toggleMode(mode) {
      this._setMode(this.state.mode === mode ? null : mode);
  }

  setMode(mode) {
    if (this.windowMode === mode) return;
    this.windowMode = mode;
    
    const minimized = (mode === "minimized");
    
    // Toggle Panels
    if (this.ui.panelNormal) this.ui.panelNormal.style.display = minimized ? "none" : "";
    if (this.ui.panelMinimized) this.ui.panelMinimized.style.display = minimized ? "" : "none";
    
    // Update Window
    if (this.core.toolbarManager) {
        this.core.toolbarManager.setWindowMode(this.id, mode);
        
        // Update drag handle
        if (minimized && this.ui.dragHandle) {
            this.core.toolbarManager.enableDragging(this.id, this.ui.dragHandle);
        } else {
             // Normal mode: ToolbarManager handles header dragging by default.
             // We don't need to re-bind because we didn't remove the header.
        }
    }
    
    // Persist
    this.core.stateManager.set("targetSelector.windowMode", mode);
  }
  
  // --- Input Context ---
  
  _enableInputContext() {
      if (this.core.inputMapping) {
          const context = "target_selection_panel.active";
          this.core.inputMapping.setContext(context, true);
          
          this.inputContextValues = {
              "target_selection_panel.action.select_mode.target": () => this._toggleMode("target"),
              "target_selection_panel.action.select_mode.hostile": () => this._toggleMode("hostile"),
              "target_selection_panel.action.select_mode.nonhostile": () => this._toggleMode("nonhostile")
          };
          
          Object.entries(this.inputContextValues).forEach(([action, handler]) => {
             this.core.inputMapping.registerAction(action, handler); 
          });
      }
  }

  _disableInputContext() {
      if (this.core.inputMapping) {
          this.core.inputMapping.setContext("target_selection_panel.active", false);
          // Ideally unregister actions, but duplicate registration might be handled or ignored.
      }
  }

  // --- Area Drawing ---

  _startDrawing() {
      if (this.state.isDrawingArea) return;
      this.state.isDrawingArea = true;
      this.state.areaVertices = [];
      this.state.activeWorldVertices = [];
      
      this.areaHandler = new ScreenSpaceEventHandler(this.core.viewer.scene.canvas);
      this.areaHandler.setInputAction((e) => this._onClick(e), ScreenSpaceEventType.LEFT_CLICK);
      this.areaHandler.setInputAction((e) => this._onMove(e), ScreenSpaceEventType.MOUSE_MOVE);
      this.areaHandler.setInputAction(() => this._onComplete(), ScreenSpaceEventType.RIGHT_CLICK);
      
      this._updateUi();
  }

  _cancelDrawing() {
      if (!this.state.isDrawingArea) return;
      this.state.isDrawingArea = false;
      if (this.areaHandler) {
          this.areaHandler.destroy();
          this.areaHandler = null;
      }
      if (this.activeShape) {
          this.core.viewer.entities.remove(this.activeShape);
          this.activeShape = null;
      }
      this._updateUi();
  }
  
  _onClick(e) {
     const scene = this.core.viewer.scene;
     let cart = null;
     let pos = null;
     
     if (scene.pickPositionSupported) {
          pos = scene.pickPosition(e.position);
     }
     if (!pos) {
          const ray = this.core.viewer.camera.getPickRay(e.position);
          pos = scene.globe.pick(ray, scene);
     }
     
     if (pos) {
         cart = Cartographic.fromCartesian(pos);
         this.state.areaVertices.push(toDegrees(cart));
         
         const vertices = this.state.activeWorldVertices;
         if (vertices.length === 0) {
             vertices.push(pos);
             vertices.push(pos); // current mouse
             
             // Create Shape
             this.activeShape = this.core.viewer.entities.add({
                polyline: {
                    positions: new CallbackProperty(() => this.state.activeWorldVertices, false),
                    clampToGround: true,
                    width: 3,
                    material: Color.YELLOW
                }
             });
         } else {
             vertices.splice(vertices.length - 1, 0, pos);
         }
     }
  }
  
  _onMove(e) {
      const vertices = this.state.activeWorldVertices;
      if (vertices.length < 2) return;
      
      const scene = this.core.viewer.scene;
      let pos = scene.pickPositionSupported ? scene.pickPosition(e.endPosition) : null;
      if (!pos) {
           const ray = this.core.viewer.camera.getPickRay(e.endPosition);
           pos = scene.globe.pick(ray, scene);
      }
      
      if (pos) {
          vertices[vertices.length - 1] = pos;
      }
  }
  
  _onComplete() {
      if (this.state.areaVertices.length >= 3) {
          this._sendProtectArea(this.state.areaVertices);
      }
      this._cancelDrawing();
  }

  _sendProtectArea(vertices) {
      if (this.core.connectionManager.send({
          type: "ProtectArea",
          vertices: vertices
      })) {
          this.state.protectArea = vertices;
          this.core.stateManager.set("targetSelector.protectArea", vertices);
          this.core.appEvents.dispatchEvent(new CustomEvent("update-protect-area", {detail: vertices}));
          this._updateUi();
      }
  }
  
  _removeProtectArea() {
      if (this.core.connectionManager.send({type:"RemoveProtectArea"})) {
          this.state.protectArea = null;
          this.core.stateManager.set("targetSelector.protectArea", null);
          this.core.appEvents.dispatchEvent(new CustomEvent("update-protect-area", {detail: null}));
          this._updateUi();
      }
  }

  _resetProtectArea() {
     // Revert to initial? 
     // For now just clear or reload from param default?
     // Legacy logic: globalThis.persistentAppParams.initialProtectArea
     this._removeProtectArea(); 
  }

  _resetSort() {
     if (this.core.connectionManager.send({type: "RestartAutomaticSort"})) {
         this.state.manuallySelectedTrack = null;
         this.core.stateManager.set("targetSelector.manualTrack", null);
         this._updateUi();
     }
  }

  // --- Configuration ---
  
  _startReconfiguring() {
      this.state.isReconfiguring = true;
      this._renderConfig();
      this._updateUi();
  }
  
  _stopReconfiguring() {
      this.state.isReconfiguring = false;
      this.ui.paramsContainer.innerHTML = "";
      this._updateUi();
  }
  
  _saveConfiguration() {
      // Gather values from UI
      const newValues = {};
      const inputs = this.ui.paramsContainer.querySelectorAll("input[type=range]");
      inputs.forEach(input => {
          newValues[input.name] = parseFloat(input.value);
      });
      
      if (this.core.connectionManager.send({
          type: "UpdateTargetSelectorParams",
          params: newValues
      })) {
          // Update local state structure with new values
          if (this.state.params) {
              Object.keys(newValues).forEach(k => {
                  if (this.state.params[k]) this.state.params[k].value = newValues[k];
              });
              this.core.stateManager.set("targetSelector.params", this.state.params);
          }
      }
  }
  
  _resetConfiguration() {
       // Request reset or just clear local?
       // Legacy had resetTargetSelectorParams which reloaded initial.
       // We can just ask server for params again or store initial separately.
       // For now, let's assuming connection will send params again if we reconnect or request.
  }

  _renderConfig() {
      if (!this.state.params) return;
      this.ui.paramsContainer.innerHTML = "";
      
      Object.entries(this.state.params).forEach(([name, config]) => {
          const row = document.createElement("div");
          const label = document.createElement("label");
          label.textContent = `${name}: `;
          
          const range = document.createElement("input");
          range.type = "range";
          range.name = name;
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
          
          range.oninput = () => num.value = range.value;
          num.oninput = () => range.value = num.value;
          
          row.append(label, range, num);
          this.ui.paramsContainer.appendChild(row);
      });
  }

  // --- Event Handlers ---
  _onParamsReceived = (e) => {
      this.state.params = e.parameters || e.detail?.parameters; // Handle both event formats
      this.core.stateManager.set("targetSelector.params", this.state.params);
      this._updateUi();
      if (this.state.isReconfiguring) this._renderConfig();
  }
  
  _onAreaReceived = (e) => {
      // e.detail might be the area vertices
      this.state.protectArea = e.detail;
      this.core.stateManager.set("targetSelector.protectArea", this.state.protectArea);
      this._updateUi();
  }

  _onReset = () => {
      this.state.protectArea = null;
      this.state.params = null;
      this.state.manuallySelectedTrack = null;
      this._updateUi();
  }

  // --- UI Updates ---
  
  _updateUi() {
      // Toggle buttons
      this.ui.modeBtns.forEach(btn => {
          if (btn.dataset.selectMode === this.state.mode) btn.classList.add("is-active");
          else btn.classList.remove("is-active");
      });
      
      // Light
      const light = this.ui.statusLight;
      const label = this.ui.statusLabel;
      if (light) {
          light.className = "target-selection-status-light";
          if (this.state.mode) light.classList.add(`is-${this.state.mode}`);
          else light.classList.add("is-off");
      }
      if (label) {
          if (this.state.mode === "target") label.textContent = "Lock on";
          else if (this.state.mode === "hostile") label.textContent = "Mark Hostile";
          else if (this.state.mode === "nonhostile") label.textContent = "Mark Non-Hostile";
          else label.textContent = "Off";
      }

      // Manual track
      if (this.ui.manualTrack) {
          this.ui.manualTrack.textContent = this.state.manuallySelectedTrack 
              ? `Manually selected ${this.state.manuallySelectedTrack}`
              : "Automatically sorting tracks";
      }

      // Area
      const drawing = this.state.isDrawingArea;
      if (this.ui.addAreaBtn) {
          this.ui.addAreaBtn.disabled = drawing;
          this.ui.addAreaBtn.textContent = drawing ? "Listening..." : "Start area picker";
          // Only show add button if we have params (connection active)
          this.ui.addAreaBtn.hidden = !this.state.params; 
      }
      if (this.ui.cancelAreaBtn) this.ui.cancelAreaBtn.hidden = !drawing;
      if (this.ui.removeAreaBtn) this.ui.removeAreaBtn.hidden = !this.state.protectArea;
      if (this.ui.resetAreaBtn) this.ui.resetAreaBtn.hidden = !this.state.protectArea;

      // Config
      const reconf = this.state.isReconfiguring;
      if (this.ui.configBtn) {
          this.ui.configBtn.disabled = reconf;
          this.ui.configBtn.hidden = !this.state.params;
      }
      if (this.ui.closeConfigBtn) this.ui.closeConfigBtn.hidden = !reconf;
      if (this.ui.saveConfigBtn) this.ui.saveConfigBtn.hidden = !reconf;
      if (this.ui.resetConfigBtn) this.ui.resetConfigBtn.hidden = !reconf;
      
      if (this.ui.status) {
          this.ui.status.textContent = this.state.params ? "Ready" : "Waiting for connection/params...";
      }
  }
}
