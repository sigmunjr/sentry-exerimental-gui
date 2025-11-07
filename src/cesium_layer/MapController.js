import {
  Cartesian2,
  Cartesian3,
  Cartographic,
  Credit,
  Ellipsoid,
  Math as CesiumMath,
  Rectangle,
  SceneMode,
  WebMapTileServiceImageryProvider,
  WebMercatorProjection,
} from "cesium";

const DEFAULT_MIN_CAMERA_HEIGHT = 10.0;
const DEFAULT_MORPH_DURATION_SECONDS = 0.8;

/**
 * Centralises camera transitions, selection handling, and imagery setup for the Cesium map view.
 */
export default class MapController {
  constructor(viewer, options = {}) {
    if (!viewer) {
      throw new Error("MapController requires a Cesium Viewer instance");
    }

    this.viewer = viewer;
    this.cameraRenderer = options.cameraRenderer ?? null;
    this.minCameraHeight = options.minCameraHeight ?? DEFAULT_MIN_CAMERA_HEIGHT;
    this.morphDuration = options.morphDuration ?? DEFAULT_MORPH_DURATION_SECONDS;

    this.defaultProjection = viewer.scene.mapProjection;

    this._configureSelectionIndicator();
    this._setInitialView(options.initialView);

    this.jumpPlatformButton = this._createJumpPlatformButton();
    this.compass = this._createCompass();

    if (this.cameraRenderer) {
      this.cameraRenderer.setSceneMode("3D");
    }
  }

  _configureSelectionIndicator() {
    this.viewer.selectedEntityChanged.addEventListener((entity) => {
      if (!entity) return;
      const time = this.viewer.clock.currentTime;
      const selectionIndicator = this.viewer.selectionIndicator;
      if (!selectionIndicator) {
        return;
      }
      let pos = entity.position && entity.position.getValue(time);
      if (entity.polyline) {
        const positions = entity.polyline.positions.getValue(time);
        if (positions && positions.length > 1) {
          selectionIndicator.viewModel.position = positions[1];
        }
      } else if (pos) {
        selectionIndicator.viewModel.position = pos;
      }
    });
  }

  _setInitialView(initialView) {
    const defaultView = {
      destination: Cartesian3.fromDegrees(11.411878, 61.176839, 1_000),
      orientation: {
        heading: CesiumMath.toRadians(0.0),
        pitch: CesiumMath.toRadians(-80.0),
      },
    };

    this.viewer.camera.setView(initialView ?? defaultView);
  }

  _createJumpPlatformButton() {
    const button = document.createElement("button");
    button.id = "jumpPlatformButton";
    button.type = "button";
    button.textContent = "Jump to Platform";
    button.addEventListener("click", () => this.jumpToPlatform());
    document.body.appendChild(button);
    return button;
  }

  _createCompass(){
    const compass = document.createElement("div");
    compass.id = "compass";
    const diamond = document.createElement("div");
    diamond.id = "compass-diamond";
    const north = document.createElement("div");
    north.className = "half north";
    const south = document.createElement("div");
    south.className = "half south";

    diamond.appendChild(north);
    diamond.appendChild(south);
    compass.appendChild(diamond);
    document.body.appendChild(compass);

    let lastHeadingDeg = 0;

    compass.classList.add("fade-out");
    this.viewer.scene.postRender.addEventListener(() => {
      const heading = this.viewer.camera.heading;
      const degrees = CesiumMath.toDegrees(heading);
      let diff = degrees - lastHeadingDeg;
      if (diff > 180) diff -= 360;
      if (diff < -180) diff += 360;
      lastHeadingDeg += diff;
      diamond.style.transform = `rotate(${-lastHeadingDeg}deg)`; // keep red tip north
    });

    compass.addEventListener("click", () => {
      this.viewer.trackedEntity = null;
      this.viewer.camera.flyTo({
        destination: this.viewer.camera.position,
        orientation: {
          heading: CesiumMath.toRadians(0.),
          pitch: this.viewer.camera.pitch, //-CesiumMath.PI_OVER_TWO,
          roll: 0
        },
        duration: 1.0,
      });

      // Fade out
      setTimeout(() => {
        compass.classList.add("fade-out");
      }, 1300)
    });

    let lastHeading = this.viewer.camera.heading;
    this.viewer.scene.postRender.addEventListener(() => {
      const currentHeading = this.viewer.camera.heading;
      if (Math.abs(currentHeading - lastHeading) > CesiumMath.toRadians(1)) {
        compass.classList.remove("fade-out");
      }
      lastHeading = currentHeading;
    });
    return compass;
  }

  jumpToPlatform() {
    this.viewer.trackedEntity = null;
    const renderer = globalThis.trackRenderer;
    const platformEntity = renderer?.platformEntity;
    if (!platformEntity) {
      console.warn("No platform entity available to jump to.");
      return;
    }

    const time = this.viewer.clock.currentTime;
    let positionProperty = platformEntity.position;
    if (!positionProperty) {
      console.warn("Platform entity has no position property.");
      return;
    }

    const position =
      typeof positionProperty.getValue === "function"
        ? positionProperty.getValue(time)
        : positionProperty;
    if (!position) {
      console.warn("Unable to resolve platform position value.");
      return;
    }

    const ellipsoid = this.viewer.scene.globe?.ellipsoid || Ellipsoid.WGS84;
    const cartographic = ellipsoid.cartesianToCartographic(position);
    if (!cartographic) {
      console.warn("Unable to derive cartographic position for platform.");
      return;
    }

    const height = Math.max(cartographic.height, 50);
    const offsetHeight = Math.max(height + 500, 600);

    this.viewer.camera.flyTo({
      destination: Cartesian3.fromRadians(
        cartographic.longitude,
        cartographic.latitude,
        offsetHeight,
        ellipsoid,
        new Cartesian3()
      ),
      orientation: {
        heading: 0.0,
        pitch: CesiumMath.toRadians(-90),
        roll: 0.0,
      },
      duration: 1.5,
    });
  }

}
