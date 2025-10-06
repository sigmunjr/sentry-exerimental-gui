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
- `--platform-frame` (`Cartographic` or `E`) – reference frame for `PlatformInfo.translation`
- `--rate` (updates per second)

Use `Ctrl+C` to stop the simulator gracefully.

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

## Troubleshooting

- **Websocket connection refused**: ensure the simulator or actual tracker is reachable and that `VITE_WS_URL` points to the correct endpoint.
- **Node engine warnings**: Cesium 1.134 prefers Node ≥20.19. Upgrade Node if you encounter build issues.
- **No tracks rendered**: confirm `TrackerState` objects include `pos`, `id`, and `label`, and that `PlatformInfo` messages arrive before platform-relative tracks.

## Roadmap ideas

- Integrate terrain provider selection and toggle buttons in the toolbar.
- Extend input mappings to cover keyboard shortcuts for camera presets.
- Replace legacy websocket server APIs once `websockets` 14.x becomes default.
