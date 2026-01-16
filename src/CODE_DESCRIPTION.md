# Source Code Description (`src`)

## Overview
The `src` directory contains the core JavaScript and CSS for the application. The architecture is modular, relying on a central `AppCore` to orchestrate managers, tools, and renderers.

## Files

### `main.js`
This is the application entry point.
- **AppCore**: Defines the `AppCore` class which acts as the central hub.
- **Initialization**:
  - Initializes `Cesium.Viewer`.
  - Instantiates managers: `StateManager`, `ToolbarManager`, `ConnectionManager`, `InputMapping`.
  - Sets up standard renderers (`TrackRendering`, etc.) and tools (`TargetListTool`, etc.).
- **Execution**: Instantiates `AppCore` and calls `run()`.

### `style.css`
Contains global CSS styles for the application, including imports for toolbar styles and adjustments to the Cesium container.

## Subdirectories

- `assets/`: Static assets (icons, images).
- `button_overlay/`: HTML templates for tools (legacy location, kept for resource loading).
- `cesium_layer/`: Classes responsible for rendering entities on the Cesium globe.
- `input_mapping/`: System for mapping user inputs to actions.
- `managers/`: Core logic managers (Connection, State, Toolbar).
- `server_communication/`: Networking utilities.
- `target_icons/`: Icon logic and registry.
- `tools/`: Class-based tools extending `BaseTool`.
