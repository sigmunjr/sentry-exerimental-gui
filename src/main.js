import {
  Cartesian3,
  Math as CesiumMath,
  Terrain,
  Viewer,
  CesiumTerrainProvider,
  createOsmBuildingsAsync,
} from "cesium";
import * as Cesium from "cesium";
import "cesium/Build/Cesium/Widgets/widgets.css";
import "./style.css";

// Initialize the Cesium Viewer in the HTML element with the `cesiumContainer` ID.
const viewer = new Viewer("cesiumContainer", {
  // Velger flatt terreng
  terrain: Terrain.NONE,
  //terrainProvider: await CesiumTerrainProvider.fromUrl("http://localhost:8000/"),
  // imageryProvider: new Cesium.OpenStreetMapImageryProvider({
  //       url: Cesium.buildModuleUrl("Assets/Textures/NaturalEarthII")
  //   }),
  imageryProvider: new Cesium.IonImageryProvider({assetId: 2}),
  vrButton: false, // Dum VR knapp
  timeline: false,
  animation: false, // Den litt stygge klokka nede til venstre, kan være nyttig til timeline
});
  // 2) Fjern standard bakgrunnslag
  const layers = viewer.imageryLayers;
  if (layers.length > 0) layers.remove(layers.get(0), true);

  // 3) Legg til Norge i bilder (Web Mercator WMTS)
  const nib = new Cesium.WebMapTileServiceImageryProvider({
    // Merk: du kan bytte til opencache2/3 for lastbalansering
    url: "https://opencache.statkart.no/gatekeeper/gk/gk.open_nib_web_mercator_wmts_v2",
    layer: "Nibcache_web_mercator_v2",
    style: "default",
    format: "image/jpgpng",     // serveren velger JPEG/PNG etter behov
    tileMatrixSetID: "default028mm",
    maximumLevel: 19,           // NiB Mercator stopper typisk her
    credit: new Cesium.Credit("© Geovekst / Norge i bilder / Kartverket"),
  });
  layers.addImageryProvider(nib);
// Starter å vise Kjeller
viewer.camera.setView({
  destination: Cartesian3.fromDegrees(11.048924, 59.975318, 1_000),
  orientation: {
    heading: CesiumMath.toRadians(0.0),
    pitch: CesiumMath.toRadians(-80.0),
  },
});

// Add Cesium OSM Buildings, a global 3D buildings layer.
//createOsmBuildingsAsync().then((buildingTileset) => {
//   viewer.scene.primitives.add(buildingTileset);
// });

// Set up mesh tracking connection and rendering
