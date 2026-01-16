import {
  ArcGisMapServerImageryProvider,
  BingMapsImageryProvider,
  GoogleEarthEnterpriseImageryProvider,
  GoogleEarthEnterpriseMapsProvider,
  GoogleEarthEnterpriseMetadata,
  GridImageryProvider,
  IonImageryProvider,
  MapboxImageryProvider,
  MapboxStyleImageryProvider,
  OpenStreetMapImageryProvider,
  SingleTileImageryProvider,
  TileCoordinatesImageryProvider,
  TileMapServiceImageryProvider,
  UrlTemplateImageryProvider,
  WebMapServiceImageryProvider,
  WebMapTileServiceImageryProvider,
} from "cesium";

import BaseTool from "./BaseTool.js";

const PROVIDERS = {
  ArcGisMapServerImageryProvider: {
    label: "ArcGIS MapServer",
    hint: "ArcGIS REST MapServer endpoint. Token optional.",
    classRef: ArcGisMapServerImageryProvider,
    tokenField: "token",
    requiresUrl: true,
  },
  BingMapsImageryProvider: {
    label: "Bing Maps",
    hint: "Requires a Bing Maps key. Default URL is https://dev.virtualearth.net.",
    classRef: BingMapsImageryProvider,
    tokenField: "key",
    requiresUrl: false,
    defaultUrl: "https://dev.virtualearth.net",
  },
  OpenStreetMapImageryProvider: {
    label: "OpenStreetMap",
    hint: "Defaults to https://tile.openstreetmap.org/ if URL is empty.",
    classRef: OpenStreetMapImageryProvider,
    requiresUrl: false,
    defaultUrl: "https://tile.openstreetmap.org/",
  },
  TileMapServiceImageryProvider: {
    label: "Tile Map Service",
    hint: "TMS root URL (usually ends with /).",
    classRef: TileMapServiceImageryProvider,
    requiresUrl: true,
  },
  GoogleEarthEnterpriseImageryProvider: {
    label: "Google Earth Enterprise (3D)",
    hint: "Uses metadata from the provided URL.",
    classRef: GoogleEarthEnterpriseImageryProvider,
    requiresUrl: true,
  },
  GoogleEarthEnterpriseMapsProvider: {
    label: "Google Earth Enterprise (2D)",
    hint: "Requires a channel in extra options JSON.",
    classRef: GoogleEarthEnterpriseMapsProvider,
    requiresUrl: true,
  },
  GridImageryProvider: {
    label: "Grid",
    hint: "Draws a debug grid. URL is ignored.",
    classRef: GridImageryProvider,
    requiresUrl: false,
  },
  IonImageryProvider: {
    label: "Cesium ion",
    hint: "Enter the ion asset ID in the URL field.",
    classRef: IonImageryProvider,
    tokenField: "accessToken",
    requiresUrl: true,
  },
  MapboxImageryProvider: {
    label: "Mapbox (Legacy)",
    hint: "Requires access token and a mapId/url in extra options.",
    classRef: MapboxImageryProvider,
    tokenField: "accessToken",
    requiresUrl: false,
  },
  MapboxStyleImageryProvider: {
    label: "Mapbox Style",
    hint: "Requires access token and style info in extra options or URL.",
    classRef: MapboxStyleImageryProvider,
    tokenField: "accessToken",
    requiresUrl: false,
  },
  SingleTileImageryProvider: {
    label: "Single Tile",
    hint: "URL to a single image tile.",
    classRef: SingleTileImageryProvider,
    requiresUrl: true,
  },
  TileCoordinatesImageryProvider: {
    label: "Tile Coordinates",
    hint: "Draws tile coordinate labels. URL is ignored.",
    classRef: TileCoordinatesImageryProvider,
    requiresUrl: false,
  },
  UrlTemplateImageryProvider: {
    label: "URL Template",
    hint: "Template URL with {z}/{x}/{y}.",
    classRef: UrlTemplateImageryProvider,
    requiresUrl: true,
  },
  WebMapServiceImageryProvider: {
    label: "Web Map Service (WMS)",
    hint: "Requires layers in extra options JSON.",
    classRef: WebMapServiceImageryProvider,
    requiresUrl: true,
  },
  WebMapTileServiceImageryProvider: {
    label: "Web Map Tile Service (WMTS)",
    hint: "Requires layer/style/format/tileMatrixSetID in extra options JSON.",
    classRef: WebMapTileServiceImageryProvider,
    requiresUrl: true,
  },
};

const PROVIDER_ORDER = [
  "ArcGisMapServerImageryProvider",
  "BingMapsImageryProvider",
  "OpenStreetMapImageryProvider",
  "TileMapServiceImageryProvider",
  "GoogleEarthEnterpriseImageryProvider",
  "GoogleEarthEnterpriseMapsProvider",
  "GridImageryProvider",
  "IonImageryProvider",
  "MapboxImageryProvider",
  "MapboxStyleImageryProvider",
  "SingleTileImageryProvider",
  "TileCoordinatesImageryProvider",
  "UrlTemplateImageryProvider",
  "WebMapServiceImageryProvider",
  "WebMapTileServiceImageryProvider",
];

const DEFAULT_LAYERS = [
  {
    id: "ion-world",
    label: "Cesium ion World Imagery",
    type: "IonImageryProvider",
    url: "3",
    token: "",
    options: {},
    locked: true,
  },
  {
    id: "arcgis-world-imagery",
    label: "ArcGIS World Imagery",
    type: "ArcGisMapServerImageryProvider",
    url: "https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer",
    token: "",
    options: {},
    locked: true,
  },
  {
    id: "openstreetmap",
    label: "OpenStreetMap",
    type: "OpenStreetMapImageryProvider",
    url: "https://tile.openstreetmap.org/",
    token: "",
    options: {},
    locked: true,
  },
  {
    id: "debug-grid",
    label: "Debug Grid",
    type: "GridImageryProvider",
    url: "",
    token: "",
    options: {},
    locked: true,
  },
];

export default class MapLayersTool extends BaseTool {
  constructor(core) {
    super("Map Layers", core);
    this.state = {
      layers: [],
      activeId: null,
      activeLayer: null, // The cesium imagery layer object
      loadingId: null,
    };
  }

  init() {
    // Determine initial layers
    const stored = this.core.stateManager.get("map.layers") || this._loadLegacyStoredLayers();
    this.state.layers = this._buildInitialLayers(stored);
    
    // Check for active layer
    const activeId = this.core.stateManager.get("map.activeLayerId") || this._loadLegacyActiveId();

    if (activeId) {
      const layer = this.state.layers.find(l => l.id === activeId);
      if (layer) {
        // We need to wait for viewer? AppCore.run awaits setupCesium() before setupToolbars(), 
        // so calling init() inside setupToolbars means viewer is ready.
        if (this.core.viewer) {
          this.activateLayer(layer).catch(e => console.warn("Failed to restore map layer", e));
        }
      }
    }
  }

  async activate(container) {
    await super.activate(container);
    
    const html = await this.loadHtml(new URL("../button_overlay/tools/map_layers.html", import.meta.url).href);
    container.innerHTML = html;

    this.listEl = container.querySelector("[data-map-list]");
    this.formEl = container.querySelector("[data-map-form]");
    this.typeEl = container.querySelector("[data-map-type]");
    this.urlEl = container.querySelector("[data-map-url]");
    this.tokenEl = container.querySelector("[data-map-token]");
    this.labelEl = container.querySelector("#map-layer-label");
    this.optionsEl = container.querySelector("[data-map-options]");
    this.helperEl = container.querySelector("[data-map-helper]");
    this.statusEl = container.querySelector("[data-map-status]");

    if (!this.listEl) {
      console.error("Map Layers template missing elements");
      return;
    }

    this._bindEvents();
    this._renderProviderOptions();
    this._updateHelperText();
    this._renderList();
  }

  deactivate() {
    super.deactivate();
    this.listEl = null; 
    // ... clear refs
  }

  // --- Logic ---

  async activateLayer(layer) {
    if (this.state.loadingId) return;
    this.state.loadingId = layer.id;
    this._setStatus("Loading imagery layer...");
    this._renderList();

    try {
      const provider = await this._createImageryProvider(layer);
      const layers = this.core.viewer.imageryLayers;

      if (this.state.activeLayer) {
        if (layers.contains(this.state.activeLayer)) {
            layers.remove(this.state.activeLayer, true);
        }
      } else if (layers.length > 0) {
        // Fallback: if we didn't track activeLayer but there is one (e.g. from main.js defaults)
        layers.removeAll(); 
      }

      this.state.activeLayer = layers.addImageryProvider(provider, 0);
      this.state.activeId = layer.id;
      
      this.core.stateManager.set("map.activeLayerId", layer.id);
      this._setStatus(`Active layer: ${layer.label}`);

    } catch (error) {
      console.error("Failed to activate imagery layer", error);
      this._setStatus(error?.message || "Failed to activate imagery layer", true);
    } finally {
      this.state.loadingId = null;
      this._renderList();
    }
  }

  _setStatus(msg, isError = false) {
    if (!this.statusEl) return;
    this.statusEl.textContent = msg || "";
    this.statusEl.classList.toggle("error", isError);
  }

  _renderList() {
    if (!this.listEl) return;
    this.listEl.innerHTML = "";
    
    this.state.layers.forEach(layer => {
      const row = document.createElement("div");
      row.className = "map-layer-row";
      row.dataset.layerId = layer.id;
      if (layer.id === this.state.activeId) row.classList.add("active");

      // Info
      const info = document.createElement("div");
      info.className = "map-layer-info";
      info.innerHTML = `<div class="map-layer-title">${layer.label || layer.id}</div>
                        <div class="map-layer-subtext">${PROVIDERS[layer.type]?.label || layer.type}</div>`;
      
      // Meta
      const meta = document.createElement("div");
      meta.className = "map-layer-meta";
      if (layer.locked) meta.innerHTML += `<span class="map-layer-badge">Built-in</span>`;
      if (layer.id === this.state.activeId) meta.innerHTML += `<span class="map-layer-badge primary">Active</span>`;
      if (layer.id === this.state.loadingId) meta.innerHTML += `<span class="map-layer-badge">Loading</span>`;

      // Actions
      const actions = document.createElement("div");
      actions.className = "map-layer-actions";
      
      if (layer.id !== this.state.activeId) {
          const btn = document.createElement("button");
          btn.className = "map-layer-btn";
          btn.textContent = "Activate";
          btn.dataset.action = "activate";
          if (this.state.loadingId) btn.disabled = true;
          actions.appendChild(btn);
      }

      if (!layer.locked && layer.id !== this.state.activeId) {
          const btn = document.createElement("button");
          btn.className = "map-layer-btn subtle";
          btn.textContent = "Remove";
          btn.dataset.action = "remove";
          if (this.state.loadingId) btn.disabled = true;
          actions.appendChild(btn);
      }

      row.appendChild(info);
      row.appendChild(meta);
      row.appendChild(actions);
      this.listEl.appendChild(row);
    });
  }

  _bindEvents() {
    this.listEl.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-action]");
        if(!btn) return;
        const row = btn.closest(".map-layer-row");
        const layerId = row?.dataset.layerId;
        const layer = this.state.layers.find(l => l.id === layerId);
        
        if (btn.dataset.action === "activate" && layer) {
            this.activateLayer(layer);
        }
        if (btn.dataset.action === "remove" && layer) {
            this.state.layers = this.state.layers.filter(l => l.id !== layerId);
            this.core.stateManager.set("map.layers", this.state.layers);
            this._renderList();
        }
    });

    this.formEl.addEventListener("submit", (e) => this._handleFormSubmit(e));
    this.typeEl.addEventListener("change", () => this._updateHelperText());
  }

  _renderProviderOptions() {
    this.typeEl.innerHTML = "";
    PROVIDER_ORDER.forEach(type => {
        const info = PROVIDERS[type];
        const opt = document.createElement("option");
        opt.value = type;
        opt.textContent = info.label || type;
        this.typeEl.appendChild(opt);
    });
  }

  _updateHelperText() {
    const info = PROVIDERS[this.typeEl.value];
    this.helperEl.textContent = info?.hint || "";
    this.urlEl.required = !!info?.requiresUrl;
  }

  _handleFormSubmit(e) {
    e.preventDefault();
    const type = this.typeEl.value;
    const info = PROVIDERS[type];
    
    // Validation (simplified)
    if (info.requiresUrl && !this.urlEl.value.trim()) return;

    let options = {};
    try {
        if(this.optionsEl.value.trim()) options = JSON.parse(this.optionsEl.value);
    } catch {
        alert("Invalid JSON options");
        return;
    }

    const newLayer = {
        id: `user-${Date.now()}`,
        label: this.labelEl.value.trim() || info.label,
        type,
        url: this.urlEl.value.trim(),
        token: this.tokenEl.value.trim(),
        options,
        locked: false
    };

    this.state.layers.push(newLayer);
    this.core.stateManager.set("map.layers", this.state.layers);
    
    this.labelEl.value = "";
    this.urlEl.value = "";
    this.tokenEl.value = "";
    this.optionsEl.value = "";
    
    this._setStatus("Map saved.");
    this._renderList();
  }

  // --- Setup Helpers ---

  _buildInitialLayers(stored) {
    const usedIds = new Set(DEFAULT_LAYERS.map(l => l.id));
    const normalized = (stored || []).map((l, i) => {
        let id = l.id;
        if (!id || usedIds.has(id)) id = `stored-${i}`;
        usedIds.add(id);
        return { ...l, id, locked: false };
    });
    return [...DEFAULT_LAYERS, ...normalized];
  }

  async _createImageryProvider(layer) {
    const info = PROVIDERS[layer.type];
    if (!info) throw new Error(`Unknown provider ${layer.type}`);

    const options = { ...layer.options };
    const url = layer.url || info.defaultUrl || "";
    
    // Token Application
    if (layer.token) {
        const field = info.tokenField || "token";
        if (options[field] == null) options[field] = layer.token;
    }

    // Specific logic
    if (layer.type === "IonImageryProvider") {
        return IonImageryProvider.fromAssetId(parseInt(url, 10), options);
    }
    if (typeof info.classRef.fromUrl === "function") {
        return info.classRef.fromUrl(url, options);
    }
    if (url && options.url == null) options.url = url;
    
    return new info.classRef(options);
  }

  _loadLegacyStoredLayers() {
      // Fallback to reading old localStorage key if stateManager is empty
      try {
          const raw = localStorage.getItem("sentry.imageryLayers");
          return raw ? JSON.parse(raw) : [];
      } catch { return []; }
  }
  
  _loadLegacyActiveId() {
      return localStorage.getItem("sentry.activeImageryLayer");
  }
}
