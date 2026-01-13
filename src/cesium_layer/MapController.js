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
    this.is2DMode = false;
    this.isTransitioning = false;
    this.stored3DView = null;
    this.stored2DView = null;
    this.isRelativeView = false;
    this._savedLayers = [];

    this._configureSelectionIndicator();
    this._setInitialView(options.initialView);

    this.sceneModeButton = this._createSceneModeButton();
    this._updateSceneModeButton();

    this.activatePlatformsButton = this._createActivatePlatformsButton();
    this.jumpPlatformButton = this._createJumpPlatformButton();
    this.relativeViewButton = this._createRelativeViewButton();
    this.setTopDownViewButton = this._createTopDownViewButton();
    this.compass = this._createCompass();
    if (this.cameraRenderer) {
      this.cameraRenderer.setSceneMode("3D");
    }
  }

  setCameraRenderer(renderer) {
    this.cameraRenderer = renderer;
    if (this.cameraRenderer) {
      this.cameraRenderer.setSceneMode(this.is2DMode ? "2D" : "3D");
    }
  }

  async switchTo2D() {
    if (this.is2DMode) {
      return;
    }
    // this.compass = null;

    const snapshot = this._captureCurrentView();
    this.stored3DView = snapshot;

    await this._flyToTopDown(snapshot.focusCartographic, snapshot.range, snapshot.heading);

    const topDownSnapshot = this._captureCurrentView();
    const ellipsoid = this.viewer.scene.globe?.ellipsoid || Ellipsoid.WGS84;
    let viewRectangle = this.viewer.camera.computeViewRectangle(
      ellipsoid,
      new Rectangle()
    );

    this.cameraRenderer?.setSceneMode("2D");
    await this._morphScene((duration) => this.viewer.scene.morphTo2D(duration));

    if (this.viewer.scene.mode !== SceneMode.SCENE2D) {
      this.viewer.scene.morphTo2D(0);
    }

    this.viewer.mapProjection = new WebMercatorProjection();
    this.cameraRenderer?.setSceneMode("2D");

    if (!viewRectangle) {
      const clamp = CesiumMath.clamp;
      const carto = topDownSnapshot.focusCartographic;
      const angularDelta = Math.max(
        CesiumMath.toRadians(0.5),
        snapshot.range / (ellipsoid.maximumRadius * 5)
      );
      const west = clamp(carto.longitude - angularDelta, -CesiumMath.PI, CesiumMath.PI);
      const east = clamp(carto.longitude + angularDelta, -CesiumMath.PI, CesiumMath.PI);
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

    this.viewer.camera.setView({
      destination: viewRectangle,
    });

    this.stored2DView = {
      rectangle: viewRectangle,
    };

    this.is2DMode = true;
    this.compass.classList.add("fade-out");
    this._updateSceneModeButton();
  }

  async switchTo3D() {
    if (!this.is2DMode) {
      return;
    }

    this.viewer.mapProjection = this.defaultProjection;

    await this._morphScene((duration) => this.viewer.scene.morphTo3D(duration));

    if (this.viewer.scene.mode !== SceneMode.SCENE3D) {
      this.viewer.scene.morphTo3D(0);
    }

    const target = this.stored3DView || this._captureCurrentView();

    this.viewer.camera.setView({
      destination: target.positionCartesian,
      orientation: {
        heading: target.heading,
        pitch: target.pitch,
        roll: target.roll,
      },
    });

    this.cameraRenderer?.setSceneMode("3D");

    this.is2DMode = false;
    this._updateSceneModeButton();
  }

  toggleSceneMode() {
    if (this.isTransitioning) {
      return;
    }
    this.isTransitioning = true;
    const next = this.is2DMode ? this.switchTo3D() : this.switchTo2D();
    Promise.resolve(next)
      .catch((error) => {
        console.error("Failed to toggle scene mode", error);
      })
      .finally(() => {
        this.isTransitioning = false;
      });
  }

  async switchToRelativeView() {
    if (this.isRelativeView) {
      return;
    }

    const scene = this.viewer.scene;
    const layers = this.viewer.imageryLayers;
    this._savedLayers.length = 0;
    for (let i = layers.length - 1; i >= 0; i--) {
      this._savedLayers.push(layers.get(i));
      layers.remove(layers.get(i), false);
    }
    scene.skyBox.show = false;
    scene.skyAtmosphere.show = false;
    scene.sun.show = false;
    scene.moon.show = false;

    this.isRelativeView = true;
    this._updateRelativeViewButton();
  }

  async switchToGlobalView() {
    if (!this.isRelativeView) {
      return;
    }
    const scene = this.viewer.scene;
    const layers = this.viewer.imageryLayers;

    this._savedLayers.forEach(layer => layers.add(layer));
    this._savedLayers.length = 0;

    scene.skyBox.show = true;
    scene.skyAtmosphere.show = true;
    scene.sun.show = true;
    scene.moon.show = true;

    this.isRelativeView = false;
    this._updateRelativeViewButton();

  }

  toggleRelativeView() {
    if (this.isTransitioning) {
      return;
    }
    this.isTransitioning = true;
    const next = this.isRelativeView ? this.switchToGlobalView() : this.switchToRelativeView();
    Promise.resolve(next)
      .catch((error) => {
        console.error("Failed to toggle relative view", error);
      })
      .finally(() => {
        this.isTransitioning = false;
      });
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

  _createSceneModeButton() {
    const button = document.createElement("button");
    button.id = "sceneModeToggle";
    button.type = "button";
    document.body.appendChild(button);
    button.addEventListener("click", () => this.toggleSceneMode());
    return button;
  }

  _createActivatePlatformsButton() {
    const button = document.createElement("button");
    button.id = "activatePlatformsButton";
    button.type = "button";
    button.textContent = "Activate Platforms";
    button.addEventListener("click", () => this.activateAllPlatforms());
    document.body.appendChild(button);
    return button;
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

  _createRelativeViewButton() {
    const button = document.createElement("button");
    button.id = "relativeViewToggleButton";
    button.className = "relativeViewToggleButton";
    button.type = "button";
    button.textContent = "Relative View";
    button.title = "Switch to Relative View";
    button.addEventListener("click", () => this.toggleRelativeView());
    document.body.appendChild(button);
    return button;
  }

  _createTopDownViewButton() {
    const button = document.createElement("button");
    button.id = "setTopDownViewButton";
    button.className = "setTopDownViewButton";
    button.type = "button";
    button.textContent = "Top Down View";
    button.title = "Set Top Down View";
    button.addEventListener("click", () => this.setTopDownView());
    document.body.appendChild(button);
    return button;
  }

  _createCompass() {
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

    let lastHeadingDeg = 0.;

    compass.classList.add("fade-out");
    this.viewer.scene.postRender.addEventListener(() => {
      if (!compass.isConnected || this.isTransitioning) {
        return;
      }
      const mode = this.viewer.scene.mode;
      if (mode === SceneMode.SCENE2D) {
        return;
      }
      const heading = this.viewer.camera.heading;
      const degrees = CesiumMath.toDegrees(heading);
      let diff = degrees - lastHeadingDeg;
      if (diff > 180) diff -= 360;
      if (diff < -180) diff += 360;
      lastHeadingDeg += diff;
      diamond.style.transform = `rotate(${-lastHeadingDeg}deg)`; // keep red tip north
    });

    compass.addEventListener("click", () => {
      const mode = this.viewer.scene.mode;
      if (mode === SceneMode.SCENE2D || this.isTransitioning) {
        return;
      }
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

  activateAllPlatforms() {
    if (typeof globalThis.trackRenderer?.activateAllPlatforms === "function") {
      try {
        globalThis.trackRenderer.activateAllPlatforms();
      } catch (error) {
        console.error("Failed to activate all platforms", error);
      }
    } else {
      console.warn("Track renderer does not expose activateAllPlatforms().");
    }
  }

  getViewCenter() {
    const camera = this.viewer.camera;
    const scene = this.viewer.scene;
    const ray = camera.getPickRay(
      new Cartesian2(
        scene.canvas.clientWidth / 2,
        scene.canvas.clientHeight / 2,
      )
    );
    return scene.globe.pick(ray, scene);
  }

  setTopDownView() {
    const camera = this.viewer.camera;
    const globe = this.viewer.scene.globe;
    const ellipsoid = globe?.ellipsoid || Cesium.Ellipsoid.WGS84;

    if (Math.abs(camera.pitch + CesiumMath.toRadians(90)) < CesiumMath.toRadians(0.5)) {
      return;
    }

    const target = this.getViewCenter();
    if (!target) return;
    const currentRange = Cartesian3.distance(
      camera.position,
      target
    );
    const cartographic = ellipsoid.cartesianToCartographic(target);
    const height = Math.max(cartographic.height, 50);
    const offsetHeight = Math.max(height + 500, 600, currentRange);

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
      duration: 1.0,
    });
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

  _updateSceneModeButton() {
    if (!this.sceneModeButton) {
      return;
    }
    if (this.is2DMode) {
      this.sceneModeButton.textContent = "3D";
      this.sceneModeButton.title = "Switch to 3D";
    } else {
      this.sceneModeButton.textContent = "2D";
      this.sceneModeButton.title = "Switch to 2D";
    }
  }

  _updateRelativeViewButton() {
    if (!this.relativeViewButton) {
      return;
    }
    if (this.isRelativeView) {
      this.relativeViewButton.textContent = "Relative View";
      this.relativeViewButton.title = "Switch to Relative View";
    } else {
      this.relativeViewButton.textContent = "Global View";
      this.relativeViewButton.title = "Switch to Global View";
    }
  }

  _getCameraFocus() {
    const scene = this.viewer.scene;
    const camera = this.viewer.camera;
    const ellipsoid = scene?.globe?.ellipsoid || Ellipsoid.WGS84;
    const canvas = scene?.canvas;
    if (!canvas) {
      return Cartesian3.clone(camera.position, new Cartesian3());
    }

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

  _captureCurrentView() {
    const focus = this._getCameraFocus();
    const ellipsoid = this.viewer.scene?.globe?.ellipsoid || Ellipsoid.WGS84;
    const focusCartographic =
      ellipsoid.cartesianToCartographic(focus) ||
      Cartographic.clone(this.viewer.camera.positionCartographic, new Cartographic());

    const range = Cartesian3.distance(this.viewer.camera.position, focus);
    const safeRange =
      Number.isFinite(range) && range > 0
        ? range
        : this.viewer.camera.positionCartographic.height;

    return {
      focus,
      focusCartographic,
      range: Math.max(safeRange, this.minCameraHeight),
      heading: this.viewer.camera.heading,
      pitch: this.viewer.camera.pitch,
      roll: this.viewer.camera.roll,
      positionCartesian: Cartesian3.clone(this.viewer.camera.position),
    };
  }

  _flyToTopDown(focusCartographic, range, heading) {
    const altitude = (focusCartographic?.height || 0) + Math.max(range, this.minCameraHeight);
    const destination = Cartesian3.fromRadians(
      focusCartographic.longitude,
      focusCartographic.latitude,
      altitude
    );

    return new Promise((resolve) => {
      this.viewer.camera.flyTo({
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

  _morphScene(startMorph) {
    return new Promise((resolve) => {
      let settled = false;
      const remove = this.viewer.scene.morphComplete.addEventListener(() => {
        if (settled) {
          return;
        }
        settled = true;
        remove();
        resolve();
      });

      try {
        startMorph(this.morphDuration);
      } catch (error) {
        console.error("Failed to start morph", error);
        remove();
        settled = true;
        resolve();
        return;
      }

      if (this.morphDuration === 0) {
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
        }, Math.ceil((this.morphDuration + 0.1) * 1000));
      }
    });
  }
}
