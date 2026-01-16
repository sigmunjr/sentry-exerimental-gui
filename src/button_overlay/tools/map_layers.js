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

const STORAGE_KEY = "sentry.imageryLayers";
const ACTIVE_LAYER_KEY = "sentry.activeImageryLayer";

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

function getViewer() {
  return globalThis.cesiumViewer;
}

function loadStoredLayers() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item, index) => ({
        id: typeof item?.id === "string" ? item.id : `stored-${index}`,
        label: typeof item?.label === "string" ? item.label : null,
        type: typeof item?.type === "string" ? item.type : null,
        url: typeof item?.url === "string" ? item.url : "",
        token: typeof item?.token === "string" ? item.token : "",
        options: item?.options && typeof item.options === "object" ? item.options : {},
        locked: false,
      }))
      .filter((item) => item.type && PROVIDERS[item.type]);
  } catch (error) {
    console.warn("Failed to load stored imagery layers", error);
    return [];
  }
}

function persistLayers(layers) {
  try {
    const payload = layers
      .filter((layer) => !layer.locked)
      .map(({id, label, type, url, token, options}) => ({
        id,
        label,
        type,
        url,
        token,
        options,
      }));
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch (error) {
    console.warn("Failed to persist imagery layers", error);
  }
}

function loadActiveLayerId() {
  try {
    const raw = window.localStorage.getItem(ACTIVE_LAYER_KEY);
    return typeof raw === "string" && raw.length ? raw : null;
  } catch (error) {
    return null;
  }
}

function persistActiveLayerId(layerId) {
  try {
    if (layerId) {
      window.localStorage.setItem(ACTIVE_LAYER_KEY, layerId);
    } else {
      window.localStorage.removeItem(ACTIVE_LAYER_KEY);
    }
  } catch (error) {
    console.warn("Failed to persist active imagery layer", error);
  }
}

function buildInitialLayers() {
  const stored = loadStoredLayers();
  const usedIds = new Set(DEFAULT_LAYERS.map((layer) => layer.id));
  const normalisedStored = stored.map((layer, index) => {
    let id = layer.id;
    if (!id || usedIds.has(id)) {
      id = `stored-${index}`;
    }
    usedIds.add(id);
    return {
      ...layer,
      id,
      label: layer.label || layer.url || `${layer.type} (${index + 1})`,
      locked: false,
    };
  });
  return [...DEFAULT_LAYERS, ...normalisedStored];
}

function applyToken(options, type, token) {
  if (!token) return;
  const tokenField = PROVIDERS[type]?.tokenField || "token";
  if (options[tokenField] == null) {
    options[tokenField] = token;
  }
}

function resolveProviderUrl(layer, providerInfo) {
  const url = layer.url ? layer.url.trim() : "";
  if (url) return url;
  return providerInfo?.defaultUrl || "";
}

async function createImageryProvider(layer) {
  const providerInfo = PROVIDERS[layer.type];
  if (!providerInfo) {
    throw new Error(`Unknown imagery provider: ${layer.type}`);
  }

  const options = layer.options && typeof layer.options === "object" ? {...layer.options} : {};
  const resolvedUrl = resolveProviderUrl(layer, providerInfo);
  applyToken(options, layer.type, layer.token);

  if (layer.type === "IonImageryProvider") {
    const assetId = Number.parseInt(resolvedUrl, 10);
    if (!Number.isFinite(assetId)) {
      throw new Error("Ion imagery requires a numeric asset ID in the URL field.");
    }
    return IonImageryProvider.fromAssetId(assetId, options);
  }

  if (layer.type === "GoogleEarthEnterpriseImageryProvider") {
    if (!resolvedUrl) {
      throw new Error("Google Earth Enterprise imagery requires a metadata URL.");
    }
    const metadata = await GoogleEarthEnterpriseMetadata.fromUrl(resolvedUrl);
    return GoogleEarthEnterpriseImageryProvider.fromMetadata(metadata, options);
  }

  if (typeof providerInfo.classRef.fromUrl === "function") {
    if (!resolvedUrl) {
      throw new Error("A URL is required for this imagery provider.");
    }
    return providerInfo.classRef.fromUrl(resolvedUrl, options);
  }

  if (resolvedUrl && options.url == null) {
    options.url = resolvedUrl;
  }

  return new providerInfo.classRef(options);
}

export default function initMapLayersPanel(container) {
  const listEl = container.querySelector("[data-map-list]");
  const formEl = container.querySelector("[data-map-form]");
  const typeEl = container.querySelector("[data-map-type]");
  const urlEl = container.querySelector("[data-map-url]");
  const tokenEl = container.querySelector("[data-map-token]");
  const labelEl = container.querySelector("#map-layer-label");
  const optionsEl = container.querySelector("[data-map-options]");
  const helperEl = container.querySelector("[data-map-helper]");
  const statusEl = container.querySelector("[data-map-status]");

  if (!listEl || !formEl || !typeEl || !urlEl || !tokenEl || !labelEl || !optionsEl || !helperEl || !statusEl) {
    throw new Error("Map layers panel missing required elements");
  }

  const viewer = getViewer();
  if (!viewer) {
    throw new Error("Cesium viewer not available");
  }

  const state = {
    layers: buildInitialLayers(),
    activeId: null,
    activeLayer: viewer.imageryLayers?.length ? viewer.imageryLayers.get(0) : null,
    loadingId: null,
  };
  const storedActiveId = loadActiveLayerId();

  function setStatus(message, isError = false) {
    statusEl.textContent = message || "";
    statusEl.classList.toggle("error", isError);
  }

  function renderProviderOptions() {
    typeEl.innerHTML = "";
    const fragment = document.createDocumentFragment();
    PROVIDER_ORDER.forEach((type) => {
      const info = PROVIDERS[type];
      if (!info) return;
      const option = document.createElement("option");
      option.value = type;
      option.textContent = info.label || type;
      fragment.appendChild(option);
    });
    typeEl.appendChild(fragment);
  }

  function updateHelperText() {
    const providerInfo = PROVIDERS[typeEl.value];
    helperEl.textContent = providerInfo?.hint || "";
    if (providerInfo?.requiresUrl) {
      urlEl.required = true;
    } else {
      urlEl.required = false;
    }
  }

  function render() {
    listEl.innerHTML = "";
    const fragment = document.createDocumentFragment();

    state.layers.forEach((layer) => {
      const row = document.createElement("div");
      row.className = "map-layer-row";
      row.dataset.layerId = layer.id;

      if (layer.id === state.activeId) {
        row.classList.add("active");
      }

      const info = document.createElement("div");
      info.className = "map-layer-info";

      const title = document.createElement("div");
      title.className = "map-layer-title";
      title.textContent = layer.label || layer.url || layer.id;

      const subtext = document.createElement("div");
      subtext.className = "map-layer-subtext";
      const providerLabel = PROVIDERS[layer.type]?.label || layer.type;
      const urlLabel = layer.url ? ` - ${layer.url}` : "";
      subtext.textContent = `${providerLabel}${urlLabel}`;

      info.appendChild(title);
      info.appendChild(subtext);

      const meta = document.createElement("div");
      meta.className = "map-layer-meta";

      if (layer.locked) {
        const badge = document.createElement("span");
        badge.className = "map-layer-badge";
        badge.textContent = "Built-in";
        meta.appendChild(badge);
      }

      if (layer.id === state.activeId) {
        const activeBadge = document.createElement("span");
        activeBadge.className = "map-layer-badge primary";
        activeBadge.textContent = "Active";
        meta.appendChild(activeBadge);
      }

      if (layer.id === state.loadingId) {
        const loadingBadge = document.createElement("span");
        loadingBadge.className = "map-layer-badge";
        loadingBadge.textContent = "Loading";
        meta.appendChild(loadingBadge);
      }

      const actions = document.createElement("div");
      actions.className = "map-layer-actions";

      if (layer.id !== state.activeId) {
        const activateBtn = document.createElement("button");
        activateBtn.type = "button";
        activateBtn.className = "map-layer-btn";
        activateBtn.dataset.action = "activate";
        activateBtn.textContent = "Activate";
        if (state.loadingId) {
          activateBtn.disabled = true;
        }
        actions.appendChild(activateBtn);
      }

      if (!layer.locked && layer.id !== state.activeId) {
        const removeBtn = document.createElement("button");
        removeBtn.type = "button";
        removeBtn.className = "map-layer-btn subtle";
        removeBtn.dataset.action = "remove";
        removeBtn.textContent = "Remove";
        if (state.loadingId) {
          removeBtn.disabled = true;
        }
        actions.appendChild(removeBtn);
      }

      row.appendChild(info);
      row.appendChild(meta);
      row.appendChild(actions);
      fragment.appendChild(row);
    });

    listEl.appendChild(fragment);
  }

  async function activateLayer(layer) {
    if (state.loadingId) return;
    state.loadingId = layer.id;
    setStatus("Loading imagery layer...");
    render();

    try {
      const provider = await createImageryProvider(layer);
      const layers = viewer.imageryLayers;

      if (state.activeLayer) {
        const existingIndex = layers.indexOf(state.activeLayer);
        if (existingIndex !== -1) {
          layers.remove(state.activeLayer, true);
        }
      }

      state.activeLayer = layers.addImageryProvider(provider, 0);
      state.activeId = layer.id;
      persistActiveLayerId(state.activeId);
      setStatus(`Active layer: ${layer.label}`);
    } catch (error) {
      console.error("Failed to activate imagery layer", error);
      setStatus(error?.message || "Failed to activate imagery layer", true);
    } finally {
      state.loadingId = null;
      render();
    }
  }

  function handleListClick(event) {
    const actionBtn = event.target.closest("[data-action]");
    if (!actionBtn) return;

    const row = actionBtn.closest(".map-layer-row");
    if (!row) return;

    const layerId = row.dataset.layerId;
    const layer = state.layers.find((item) => item.id === layerId);
    if (!layer) return;

    if (actionBtn.dataset.action === "activate") {
      void activateLayer(layer);
      return;
    }

    if (actionBtn.dataset.action === "remove") {
      state.layers = state.layers.filter((item) => item.id !== layerId);
      persistLayers(state.layers);
      if (state.activeId === layerId) {
        state.activeId = null;
        persistActiveLayerId(null);
      }
      setStatus("Map removed.");
      render();
    }
  }

  function handleFormSubmit(event) {
    event.preventDefault();
    const type = typeEl.value;
    const providerInfo = PROVIDERS[type];
    if (!providerInfo) {
      setStatus("Select an imagery provider.", true);
      return;
    }

    const url = urlEl.value.trim();
    if (providerInfo.requiresUrl && !url) {
      urlEl.setCustomValidity("URL is required for this provider.");
      urlEl.reportValidity();
      urlEl.setCustomValidity("");
      return;
    }

    const token = tokenEl.value.trim();
    const label = labelEl.value.trim();

    let options = {};
    const rawOptions = optionsEl.value.trim();
    if (rawOptions) {
      try {
        options = JSON.parse(rawOptions);
      } catch (error) {
        optionsEl.setCustomValidity("Options must be valid JSON.");
        optionsEl.reportValidity();
        optionsEl.setCustomValidity("");
        return;
      }
      if (!options || typeof options !== "object" || Array.isArray(options)) {
        optionsEl.setCustomValidity("Options JSON must be an object.");
        optionsEl.reportValidity();
        optionsEl.setCustomValidity("");
        return;
      }
    }

    const displayLabel = label || providerInfo.label || type;
    const newLayer = {
      id: `user-${Date.now()}`,
      label: displayLabel,
      type,
      url,
      token,
      options,
      locked: false,
    };

    const exists = state.layers.some(
      (layer) =>
        layer.type === newLayer.type &&
        layer.url === newLayer.url &&
        layer.token === newLayer.token &&
        JSON.stringify(layer.options || {}) === JSON.stringify(newLayer.options || {})
    );

    if (exists) {
      setStatus("That map already exists.", true);
      return;
    }

    state.layers.push(newLayer);
    persistLayers(state.layers);
    setStatus("Map saved.");
    render();

    labelEl.value = "";
    urlEl.value = "";
    tokenEl.value = "";
    optionsEl.value = "";
  }

  function handleTypeChange() {
    updateHelperText();
    setStatus("");
  }

  renderProviderOptions();
  updateHelperText();
  render();

  if (storedActiveId) {
    const activeLayer = state.layers.find((layer) => layer.id === storedActiveId);
    if (activeLayer) {
      void activateLayer(activeLayer);
    }
  }

  listEl.addEventListener("click", handleListClick);
  formEl.addEventListener("submit", handleFormSubmit);
  typeEl.addEventListener("change", handleTypeChange);

  return () => {
    listEl.removeEventListener("click", handleListClick);
    formEl.removeEventListener("submit", handleFormSubmit);
    typeEl.removeEventListener("change", handleTypeChange);
  };
}
