# Sentry Experimental GUI

A minimal Cesium/Vite based viewer for visualising platform state and tracker outputs in the browser. The frontend connects to a websocket endpoint, renders a globe with an overlay toolbar, and keeps the Cesium scene in sync with incoming `PlatformInfo` and `TrackerState` messages. Python tooling is included to simulate websocket traffic when a live sensor is unavailable.

## Prerequisites

- Node.js 20.18+ (Cesium 1.134 warns when the runtime is older than 20.19.0).
- npm (bundled with Node.js).
- Python 3.12 with `pip` for simulator tooling and tests.

Optional but recommended: create a virtual environment (`python -m venv .venv` and `source .venv/bin/activate`).

## Installation

```bash
npm install
python -m pip install -r <(python - <<'PY'
import tomllib
from pathlib import Path
config = tomllib.loads(Path('pyproject.toml').read_text())
print('\n'.join(config.get('project', {}).get('dependencies', [])))
print('\n'.join(config.get('project', {}).get('optional-dependencies', {}).get('dev', [])))
PY
)
```

(If your shell does not support process substitution, run the Python snippet separately to see the list of dependencies.)

## Frontend overview

- `src/main.js` bootstraps the Cesium viewer, applies imagery layers, sets up the toolbar, and wires websocket events to rendering.
- `src/cesium_layer/TrackRendering.js` keeps a Cesium `EntityCollection` synchronised with tracker messages. Incoming platform-frame coordinates are transformed into Earth-frame coordinates when the `frame` field equals `platform`, and platform translations are resolved from either `Cartographic` (lat/lon/alt) or `E` Cartesian frames.
- `src/button_overlay/` defines a lightweight toolbar system. HTML/JS pairs are lazy-loaded per tool (see `tools/tracks.html` and `tracks.js`).
- `src/input_mapping/` offers an event/action routing utility so GUI components can react to Cesium or DOM events without tight coupling.
- `src/server_communication/WebsocketConnection.js` wraps the browser `WebSocket`, providing reconnect logic and typed subscriptions.

## First steps for newcomers

If Cesium or modern JavaScript tooling is new to you, start with the pieces below:

1. Launch the dev server (`npm run dev`) and open the app. Leave it running so every file change hot-reloads in the browser.
2. Open `src/main.js` in your editor. This file is the entry point; whenever you want to change something visual, you usually add an import or tweak code here.
3. Open the browser developer tools (F12). Keep the **Console** tab visible—you will see websocket logs, errors, and any `console.info` calls we use for debugging.
4. Browse the `src/` folders. Each folder name matches a feature area (toolbar, Cesium rendering, input mapping). Files are short and intentionally light on framework abstractions so you can read them top-to-bottom.

When in doubt, search for an existing example and copy it. Every concept touched in the tutorials below has a working reference inside `src/`.

## Expected websocket messages

Both messages must contain a `type` field. Example payloads (also emitted by the simulator):

`PlatformInfo`

- `frame`: Either `Cartographic` (default) or `E`.
- When `frame` is `Cartographic`, `translation` is `[latitude_deg, longitude_deg, height_m]`.
- When `frame` is `E`, `translation` is an Earth-centred Cartesian `[x, y, z]` in meters.

```json
{
  "type": "PlatformInfo",
  "timestamp": 1726827593.123,
  "translation": [59.9753, 11.0489, 130.0],
  "rotation": [0.0, 0.0, 0.7071, 0.7071],
  "tracker_id": "sentry",
  "frame": "Cartographic"
}
```

```json
{
  "type": "TrackerState",
  "frame": "platform",
  "objects": [
    {"id": "track-1", "label": "car", "pos": [15.0, 2.0, 5.0]},
    {"id": "track-2", "label": "uav", "pos": [120.0, -40.0, 200.0]}
  ]
}
```

Set the websocket endpoint with `VITE_WS_URL` (defaults to `ws://localhost:8765`).

## Development workflow

1. Start the simulator (optional):
   ```bash
   python python_tools/simulate_ws_messages.py --rate 20.0 --frame platform --platform-frame Cartographic
   ```
2. Run the Vite dev server:
   ```bash
   npm run dev
   ```
3. Open the URL reported by Vite (usually `http://localhost:8080`).

The toolbar’s **Tracks** panel displays connection status, last update time, and active track count. Track entities appear in the Cesium view and update as messages arrive. Tracks disappear when omitted from subsequent `TrackerState` updates.

## Simulator details

`python_tools/simulate_ws_messages.py` hosts a websocket server that:
- Publishes a moving platform position and orientation.
- Emits synthetic circular tracks either in the `platform` or global `E` frame.
- Uses helpers such as `quaternion_from_euler` and `rotate_vector`, which are individually unit-tested.

Key options:

- `--host` (default `127.0.0.1`)
- `--port` (default `8765`)
- `--frame` (`platform` or `E`) – reference frame for `TrackerState.objects`
- `--tracks-ecef` – shortcut that forces `frame="E"` so track positions are emitted in ECEF coordinates
- `--platform-frame` (`Cartographic` or `E`) – reference frame for `PlatformInfo.translation`
- `--rate` (updates per second)

Use `Ctrl+C` to stop the simulator gracefully.

### Recording live data

Capture real websocket traffic for offline debugging:

```bash
python python_tools/record_sentry_ws_messages.py --url ws://tracker-host:8765 --output recordings/latest.pkl
```

The resulting pickle stores each message, its arrival timestamp, and the delta time since the previous payload.

### Replaying a capture

Serve a previously recorded session back to the GUI:

```bash
python python_tools/play_sentry_ws_messages.py --input recordings/latest.pkl --rate 1.0 --loop
```

Use `--rate` to slow down or accelerate playback (e.g. `0.5` for half-speed, `2.0` for double-speed). `--loop` keeps the recording running until interrupted with `Ctrl+C`.

## Testing

JavaScript unit tests (Vitest):

```bash
npm test
```

The `test` script runs Vitest in single-run mode (`vitest run`). Failures exit immediately, avoiding interactive watch mode.

Python unit tests (pytest):

```bash
python -m pytest python_tools/tests
```

The current simulator tests rely on the `websockets` package and emit deprecation warnings when using the legacy server classes shipped with version 12.x.

## End-to-End Testing & AI Support

This project provides an isolated Playwright testing environment in `tests/e2e`. This setup allows AI agents (and human developers) to programmatically verify that the application starts and renders without console errors, which is crucial when an AI cannot visually inspect the result.

**Why isolated?**
The E2E dependencies (`@playwright/test`) are kept in a separate `package.json` to strictly avoid bloating the main project's dependency tree for developers who do not need this tooling.

**How to run:**
1. **Setup**: `cd tests/e2e && npm install`
2. **Run**: `cd tests/e2e && npx playwright test`

This will launch a local server on port 9000, verify the Cesium container loads, and report any browser console errors to the terminal.

## Linting and formatting

- `npm run eslint`
- `npm run prettier`

## Project structure

```
index.html
src/
  main.js
  style.css
  button_overlay/
  cesium_layer/
  input_mapping/
  server_communication/
python_tools/
  simulate_ws_messages.py
  tests/
old_landxgui_files/  # Reference implementation from the previous GUI
```

## Tutorials

### Render a custom billboard entity

Billboards are image-based markers that float above a position. The quickest path is to add one directly in `src/main.js` after the viewer is created.

1. Import the Cesium helpers you need at the top of the file (for example `Cartesian2`, `Cartesian3`, and `VerticalOrigin`).
2. Find the line that creates the viewer: `const viewer = new Viewer("cesiumContainer", { ... });`.
3. Immediately after the `viewer.camera.setView(...)` block, insert code similar to:

   ```js
   const demoIcon = new URL("./assets/markers/blue-pin.png", import.meta.url).toString();

   const oslo = viewer.entities.add({
     id: "demo-billboard",
     name: "Demo asset",
     position: Cartesian3.fromDegrees(10.7461, 59.9127, 0),
     billboard: {
       image: demoIcon,
       width: 32,
       height: 32,
       verticalOrigin: VerticalOrigin.BOTTOM,
       disableDepthTestDistance: Number.POSITIVE_INFINITY,
     },
     label: {
       text: "Demo asset",
       font: "14px sans-serif",
       pixelOffset: new Cartesian2(0, -36),
     },
   });
   ```

4. Save the file and the dev server will hot-reload. The marker should now appear on the globe.

Updating the position over time: keep a reference to the entity (or its `SampledPositionProperty`). Call `entity.position = Cartesian3.fromDegrees(...)` for one-off moves, or reuse the logic in `TrackRendering._createPositionProperty()` to add time-stamped samples when you have streaming data.

Tip: `TrackRendering.handleTrackerState` already turns websocket messages into billboards. If you want a new message type to render similarly, follow the pattern that calls `_upsertTrackEntity`.

### Add a toolbar button and tool window

Toolbar buttons live under `src/button_overlay/tools/` as an HTML + JS pair. The JS module receives the tool window element and can return a cleanup function.

1. Duplicate an existing tool as a starting point, for example copy `tracks.html` and `tracks.js` to `my_tool.html` / `my_tool.js` in the same folder.
2. Update the HTML file with the markup you need inside the floating window. Keep it minimal—plain `<div>` and `<button>` tags work fine.
3. Edit the JS file to export a default function:

   ```js
   export default function mountMyTool(rootEl) {
     const button = rootEl.querySelector("button[data-action='say-hi']");
     const handler = () => console.info("Hello from the toolbar");
     button.addEventListener("click", handler);

     return () => button.removeEventListener("click", handler);
   }
   ```

   Anything you return will run when the user closes the window so you can remove listeners or timers.

4. Register the tool in `src/main.js`. Locate the `const toolbar = new Toolbar();` block and add:

   ```js
   toolbar.register(
     "My Tool",
     myToolIconSvg,
     "../button_overlay/tools/my_tool.html",
     "../button_overlay/tools/my_tool.js"
   );
   ```

   - `myToolIconSvg` can come from an inline SVG (`import icon from "./assets/toolbar_icons/custom.svg?raw";`).
   - The register call returns the tool id (e.g. `my-tool`). Keep the id if you plan to auto-open the window via `toolbar.activate(id)`.

5. Save the files; the toolbar should now display the button. Click it to open your tool window. Use the shared `appEvents` event target (defined in `src/main.js`) to broadcast data to multiple tools if needed.

### Add or switch background maps

Imagery layers are managed through Cesium's `viewer.imageryLayers` collection. We currently remove the default Ion basemap and add `Nibcache`. To change or add providers:

1. Find the imagery section in `src/main.js`:

   ```js
   const layers = viewer.imageryLayers;
   if (layers.length > 0) {
     layers.remove(layers.get(0), true);
   }
   const nib = new WebMapTileServiceImageryProvider({ ... });
   layers.addImageryProvider(nib);
   ```

2. Replace the provider configuration or push an additional one. Example using OpenStreetMap tiles:

   ```js
   import {UrlTemplateImageryProvider} from "cesium";

   const osm = new UrlTemplateImageryProvider({
     url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
     credit: "© OpenStreetMap contributors",
   });
   layers.addImageryProvider(osm);
   ```

   The layer added last sits on top. Call `layers.raise` / `layers.lower` if you need to change the stacking order.

3. Google Maps (or other commercial services) generally require an API key and explicit Terms of Service compliance. Once you have a URL template, plug it into `UrlTemplateImageryProvider`:

   ```js
   const google = new UrlTemplateImageryProvider({
     url: `https://mts{subdomain}.google.com/vt/lyrs=s&x={x}&y={y}&z={z}&key=${import.meta.env.VITE_GOOGLE_MAPS_KEY}`,
     subdomains: ["0", "1", "2", "3"],
     credit: "Map data © Google",
   });
   layers.addImageryProvider(google);
   ```

   Make sure you expose the key through Vite (`VITE_GOOGLE_MAPS_KEY`) and keep it out of source control.

4. To switch basemaps at runtime, store references to the added providers and respond to UI actions (for example, a toolbar dropdown) by calling `layers.remove` / `layers.addImageryProvider` as needed.

## Troubleshooting

- **Websocket connection refused**: ensure the simulator or actual tracker is reachable and that `VITE_WS_URL` points to the correct endpoint.
- **Node engine warnings**: Cesium 1.134 prefers Node ≥20.19. Upgrade Node if you encounter build issues.
- **No tracks rendered**: confirm `TrackerState` objects include `pos`, `id`, and `label`, and that `PlatformInfo` messages arrive before platform-relative tracks.

## Roadmap ideas

- Integrate terrain provider selection and toggle buttons in the toolbar.
- Extend input mappings to cover keyboard shortcuts for camera presets.
- Make plugin based archtecture

## Distribution
```bash
npm run build
tar -czf sentry-gui.tar.gz -C sentry-gui .

# send to deployment host

# make sure to have caddy installed

tar -xf sentry-gui.tar.gz -C sentry-gui/*
sentry-gui/generate-sentry-gui-service.sh
sudo cp sentry-gui/sentry-gui.service /etc/systemd/system
sudo systemctl daemon-reload
sudo systemctl enable --now sentry-gui.service
```
