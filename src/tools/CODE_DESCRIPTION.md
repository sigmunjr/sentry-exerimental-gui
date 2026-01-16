# Tools Description

## Overview
The `src/tools` directory contains the implementation of the application's interactive tools. Each tool extends the `BaseTool` class, providing a consistent lifecycle (`init`, `activate`, `deactivate`).

## Architecture
- **BaseTool**: Abstract base class handling common ID and core assignments.
- **Life Cycle**:
  - `constructor(core)`: Setup state, do not manipulate DOM.
  - `init()`: Called once at startup. Use for global event listeners that must always run.
  - `activate(container)`: Called when tool is opened. Load HTML, bind UI events, start specific rendering/updates.
  - `deactivate()`: Called when tool is closed. Cleanup UI events and timers.

## Available Tools

### `TargetListTool`
Displays a list of tracked targets. Allows sorting, filtering, and selection.

### `SystemMonitorTool`
Displays connection status and general system health.

### `ConnectionsTool`
Manages the WebSocket connection URL and history.

### `MapLayersTool`
Controls imagery providers and map visualization settings.

### `SimulationManagerTool`
Controls the simulator (Start/Stop/Pause, Scenarios).

### `TargetSelectorTool`
Manages selection modes (Target, Hostile, Non-Hostile) and Protect Areas.

### `InterceptionTool`
Manages interception logic (Target vs Interceptor selection).

### `BagManagerTool`
Controls data recording (Rosbag start/stop).

### `DebugFramesTool`
Lists and toggles visibility of debug coordinate frames.

### `TrackFilterTool`
Filters which track classes are visible on the map.

### `PlatformManagerTool`
Visualizes and updates platform position/orientation manually.

### `RawHtmlTool`
A wrapper for legacy tools that consisted of a raw JS function and an HTML file. Used for backward compatibility or prototyping.
