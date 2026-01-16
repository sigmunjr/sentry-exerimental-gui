import BaseTool from "./BaseTool.js";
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
  Color,
  SceneTransforms
} from "cesium";
import { getPlatformIconDescriptor } from "../target_icons/iconRegistry.js";

const ORIENTATION_RADIUS_PX = 80;

function computeHeading(origin, target) {
  const enu = Transforms.eastNorthUpToFixedFrame(origin);
  const inv = Matrix4.inverse(enu, new Matrix4());
  const local = Matrix4.multiplyByPoint(inv, target, new Cartesian3());
  return Math.atan2(local.x, local.y);
}

function createScreenSpaceCircle(viewer, center, segments = 32) {
  return viewer.entities.add({
    polyline: {
      positions: new CallbackProperty(() => {
        const pts = [];
        const scene = viewer.scene;
        const centerWin = SceneTransforms.worldToWindowCoordinates(scene, center);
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

  const dx = Math.sin(heading) * pixelLength;
  const dy = -Math.cos(heading) * pixelLength;

  const endWindow = new Cartesian2(windowPos.x + dx, windowPos.y + dy);
  const ray = viewer.camera.getPickRay(endWindow);
  const endWorld = ray ? scene.globe.pick(ray, scene) : null;

  return endWorld ? [worldPosition, endWorld] : [];
}

export default class PlatformManagerTool extends BaseTool {
  constructor(core) {
    super("Platform Manager", core);
    this.PlacementState = {
        NONE: 0,
        FOLLOW_CURSOR: 1,
        POSITION_SET: 2
    };
    this.state = {
        placement: 0, 
        cursorPos: null,
        fixedPos: null,
        heading: 0
    };
    this.handler = null;
    this.entities = { platform: null, circle: null, line: null };
  }

  async activate(container) {
    await super.activate(container);
    const html = await this.loadHtml(new URL("../button_overlay/tools/platform_manager.html", import.meta.url).href);
    container.innerHTML = html;

    this.ui = {
        placeBtn: container.querySelector("[data-place-platform]")
    };
    
    this.ui.placeBtn.onclick = () => this._startPlacing();
  }

  deactivate() {
    this._cleanupPlacing();
    super.deactivate();
  }

  // --- Logic ---
  
  _startPlacing() {
      if (this.state.placement !== this.PlacementState.NONE) return;
      
      this.state.placement = this.PlacementState.FOLLOW_CURSOR;
      this.handler = new ScreenSpaceEventHandler(this.core.viewer.scene.canvas);
      
      this.handler.setInputAction((e) => this._onMove(e), ScreenSpaceEventType.MOUSE_MOVE);
      this.handler.setInputAction((e) => this._onClick(e), ScreenSpaceEventType.LEFT_CLICK);
      this.handler.setInputAction(() => this._onRightClick(), ScreenSpaceEventType.RIGHT_CLICK);
      
      // Add platform entity
      this.entities.platform = this.core.viewer.entities.add({
          position: new CallbackProperty(() => this.state.cursorPos, false),
          billboard: {
              image: getPlatformIconDescriptor().url,
              width: 52,
              height: 52,
              verticalOrigin: VerticalOrigin.BOTTOM,
              disableDepthTestDistance: Number.POSITIVE_INFINITY
          }
      });
  }
  
  _cleanupPlacing() {
      if (this.handler) {
          this.handler.destroy();
          this.handler = null;
      }
      
      ['platform', 'circle', 'line'].forEach(k => {
          if (this.entities[k]) {
              this.core.viewer.entities.remove(this.entities[k]);
              this.entities[k] = null;
          }
      });
      
      this.state.placement = this.PlacementState.NONE;
      this.state.cursorPos = null;
      this.state.fixedPos = null;
      this.state.heading = 0;
  }
  
  _onMove(e) {
      if (!this.core.viewer) return;
      const scene = this.core.viewer.scene;
      let pos = scene.pickPositionSupported ? scene.pickPosition(e.endPosition) : null;
      if (!pos) {
           const ray = this.core.viewer.camera.getPickRay(e.endPosition);
           pos = scene.globe.pick(ray, scene);
      }
      if (!pos) return;
      
      if (this.state.placement === this.PlacementState.FOLLOW_CURSOR) {
          this.state.cursorPos = pos;
      } else if (this.state.placement === this.PlacementState.POSITION_SET) {
          this.state.heading = computeHeading(this.state.fixedPos, pos);
      }
  }

  _onClick(e) {
      if (!this.core.viewer) return;
      const scene = this.core.viewer.scene;
      let pos = scene.pickPositionSupported ? scene.pickPosition(e.position) : null;
      if (!pos) {
           const ray = this.core.viewer.camera.getPickRay(e.position);
           pos = scene.globe.pick(ray, scene);
      }
      if (!pos) return;
      
      const cart = Cartographic.fromCartesian(pos);
      
      if (this.state.placement === this.PlacementState.FOLLOW_CURSOR) {
          // Fix position, move to orientation
          this.state.placement = this.PlacementState.POSITION_SET;
          this.state.fixedPos = pos;
          this.entities.platform.position = pos;
          
          this._drawOrientationUI();
          
      } else if (this.state.placement === this.PlacementState.POSITION_SET) {
          // Done
          this._placePlatform(cart);
      }
  }
  
  _onRightClick() {
      this._cleanupPlacing();
  }
  
  _drawOrientationUI() {
      this.entities.circle = createScreenSpaceCircle(this.core.viewer, this.state.fixedPos);
      this.entities.line = this.core.viewer.entities.add({
          polyline: {
              positions: new CallbackProperty(() => {
                  if (!this.state.fixedPos) return [];
                  return computeScreenSpaceLine(
                      this.core.viewer,
                      this.state.fixedPos,
                      this.state.heading,
                      ORIENTATION_RADIUS_PX
                  );
              }, false),
              width: 2,
              material: Color.RED
          }
      });
  }

  _placePlatform(cartographic) {
      console.log("SEND Platform pos:", 
          CesiumMath.toDegrees(cartographic.latitude), 
          CesiumMath.toDegrees(cartographic.longitude), 
          "Heading:", this.state.heading
      );
      // Original code just logged TODO.
      // We could add connection sending here if protocol is known.
      
      this._cleanupPlacing();
  }
}
