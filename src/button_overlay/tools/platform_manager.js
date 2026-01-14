import {
  Cartographic,
  Math as CesiumMath,
  ScreenSpaceEventHandler,
  ScreenSpaceEventType,
  CallbackProperty,
  VerticalOrigin,
  Transforms,
  Matrix4,
  Cartesian2,
  Cartesian3,
  HeightReference,
  Color,
  SceneTransforms
} from "cesium";
import {
  getPlatformIconDescriptor,
} from "../../target_icons/iconRegistry.js";

const ORIENTATION_RADIUS_PX = 80;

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
  return {position: cartesian, cartographic: Cartographic.fromCartesian(cartesian)};
}

function computeHeading(origin, target) {
  const enu = Transforms.eastNorthUpToFixedFrame(origin);
  const inv = Matrix4.inverse(enu, new Matrix4());

  const local = Matrix4.multiplyByPoint(
    inv,
    target,
    new Cartesian3()
  );

  return Math.atan2(local.x, local.y);
}


function computeOrientationEndpoint(origin, heading, length) {
  const enu = Transforms.eastNorthUpToFixedFrame(origin);

  const local = new Cartesian3(
    Math.sin(heading) * length,
    Math.cos(heading) * length,
    0
  );

  return Matrix4.multiplyByPoint(
    enu,
    local,
    new Cartesian3()
  );
}

function createScreenSpaceCircle(viewer, center, segments = 32) {
  return viewer.entities.add({
    polyline: {
      positions: new CallbackProperty(() => {
        const pts = [];
        const scene = viewer.scene;

        const centerWin =
          SceneTransforms.worldToWindowCoordinates(scene, center);
        if (!centerWin) return pts;

        for (let i = 0; i <= segments; i++) {
          const a = (i / segments) * CesiumMath.TWO_PI;
          const x = centerWin.x + Math.cos(a) * ORIENTATION_RADIUS_PX;
          const y = centerWin.y + Math.sin(a) * ORIENTATION_RADIUS_PX;

          const ray = viewer.camera.getPickRay(new Cartesian2(x, y));
          const world = ray ? scene.globe.pick(ray, scene) : null;
          if (world) pts.push(world);
        }

        return pts;
      }, false),
      width: 1,
      material: Color.YELLOW
    }
  });
}

function computeScreenSpaceLine(viewer, worldPosition, heading, pixelLength) {
  const scene = viewer.scene;

  const windowPos = SceneTransforms.worldToWindowCoordinates(scene, worldPosition);

  if (!windowPos) return [];

  // Heading in screen space
  const dx = Math.sin(heading) * pixelLength;
  const dy = -Math.cos(heading) * pixelLength;

  const endWindow = new Cartesian2(
    windowPos.x + dx,
    windowPos.y + dy
  );

  // Window → world (via pick ray)
  const ray = viewer.camera.getPickRay(endWindow);
  const endWorld = ray
    ? scene.globe.pick(ray, scene)
    : null;

  return endWorld ? [worldPosition, endWorld] : [];
}

export default function initPlatformManager(container) {
  const placePlatformButton = container.querySelector("[data-place-platform]");
  const viewer = getViewer();

  if (!placePlatformButton) {
    throw new Error("Platform manager missing required elements");
  }

  if (!viewer) {
    return () => {
    };
  }

  const PlacementState = {
    NONE: 0,
    FOLLOW_CURSOR: 1,
    POSITION_SET: 2
  };

  let placementState = PlacementState.NONE;
  let platformHandler = null;
  let platformEntity = null;
  let orientationCircle = null;
  let orientationLine = null;
  let cursorPosition = null;
  let fixedPosition = null;
  let heading = 0;
  let isPlacingPlatform = false;

  function drawOrientationUI() {
    orientationCircle = createScreenSpaceCircle(viewer, fixedPosition);

    orientationLine = viewer.entities.add({
      polyline: {
        positions: new CallbackProperty(() => {
          if (!fixedPosition) return [];

          return computeScreenSpaceLine(
            viewer,
            fixedPosition,
            heading,
            ORIENTATION_RADIUS_PX
          );
        }, false),
        width: 2,
        material: Color.RED
      }
    });
  }

  function cleanupPlatformPlacing() {
    if (platformHandler) {
      platformHandler.destroy();
      platformHandler = null;
    }

    if (platformEntity) {
      viewer.entities.remove(platformEntity);
      platformEntity = null;
    }

    if (orientationCircle) {
      viewer.entities.remove(orientationCircle);
      orientationCircle = null;
    }

    if (orientationLine) {
      viewer.entities.remove(orientationLine);
      orientationLine = null;
    }

    placementState = PlacementState.NONE;
    cursorPosition = null;
    fixedPosition = null;
    heading = 0;
  }

  function placePlatform(cartographic) {
    // TODO: Send reasonable message over websocket
    console.log("TODO: Send platform position: ", cartographic.latitude, ", ", cartographic.longitude, ", heading: ",
      heading);
    cleanupPlatformPlacing();
  }

  function handleAreaLeftClick(click) {
    const result = pickCartographic(viewer, click.position);
    if (!result) {
      return;
    }
    // Set agent position to be cartographic, go to next phase
    const cartesian = result.position;

    if (placementState === PlacementState.FOLLOW_CURSOR) {
      placementState = PlacementState.POSITION_SET;
      fixedPosition = cartesian;
      platformEntity.position = fixedPosition;
      drawOrientationUI();
    } else if (placementState === PlacementState.POSITION_SET) {
      placementState = PlacementState.NONE;
      placePlatform(result.cartographic)
    }
  }

  function handleMouseMove(movement) {
    const cartesian = viewer.scene.pickPosition(movement.endPosition);
    if (!cartesian) return;

    if (placementState === PlacementState.FOLLOW_CURSOR) {
      cursorPosition = cartesian;
    } else if (placementState === PlacementState.POSITION_SET) {
      heading = computeHeading(fixedPosition, cartesian);
    }
  }

  function handleRightClick() {
    cleanupPlatformPlacing();
  }

  function startPlacingPlatform() {
    placementState = PlacementState.FOLLOW_CURSOR;
    platformHandler = new ScreenSpaceEventHandler(viewer.scene.canvas);

    platformEntity = viewer.entities.add({
      position: new CallbackProperty(() => cursorPosition, false),
      billboard: {
        image: getPlatformIconDescriptor().url,
        width: 52,
        height: 52,
        scale: 1,
        verticalOrigin: VerticalOrigin.BOTTOM,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      }
    })

    platformHandler.setInputAction(handleMouseMove, ScreenSpaceEventType.MOUSE_MOVE);
    platformHandler.setInputAction(handleAreaLeftClick, ScreenSpaceEventType.LEFT_CLICK);
    platformHandler.setInputAction(handleRightClick, ScreenSpaceEventType.RIGHT_CLICK);
  }

  placePlatformButton.addEventListener("click", startPlacingPlatform);
  return () => {
    if (platformHandler) {
      platformHandler.destroy();
      platformHandler = null;
    }
    placePlatformButton.removeEventListener("click", startPlacingPlatform)
  };
}