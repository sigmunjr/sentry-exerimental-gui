# Cesium Layer Description

## Overview
This directory contains classes responsible for rendering content on the Cesium 3D globe. All renderers now follow a "Service/Worker" pattern where they are instantiated with the `AppCore` and manage their own subscriptions and state.

## Files

### `TrackRendering.js`
- **Responsibility**: Visualizes tracked entities (aircraft, vehicles, etc.).
- **Logic**: Subscribes to `TrackerState` messages via `AppCore.connectionManager`. Updates Cesium entities based on incoming data.

### `CameraFrustumRendering.js`
- **Responsibility**: Visualizes camera frustums.
- **Logic**: Subscribes to `CameraPoseParcel`.

### `DebugFrameRendering.js`
- **Responsibility**: Visualizes debug coordinate frames.
- **Logic**: Subscribes to `DebugPose`.

### `SimulatorRendering.js`
- **Responsibility**: Visualizes simulation markers.
- **Logic**: Subscribes to `SimulatorInit` and related messages.

### `TargetSelectorRendering.js`
- **Responsibility**: Visualizes selection state overrides (e.g. hostile/non-hostile markers).

### `MapController.js`
- **Responsibility**: Controls camera modes (2D/3D) and view settings.
