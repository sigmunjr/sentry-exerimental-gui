# Tools Description

## Overview
This directory contains the individual tool implementations for the toolbar. Each tool typically consists of a pair of files: an `.html` file for the layout and a `.js` file for the logic.

## Architecture
- **Lazy Loading**: These files are loaded on-demand by the `Toolbar` class in `../button_overlay_main.js`.
- **Contract**: The `.js` file must export a default function. This function receives the root DOM element of the tool window as an argument.
- **Cleanup**: The exported function should return a cleanup function (e.g., to remove event listeners) which is called when the tool is closed.

## Available Tools (Examples)
- **Target List**: (`target_list.html/js`) Displays a list of tracked entities.
- **Connections**: (`connections.html/js`) Manages WebSocket connections.
- **System Monitor**: (`system_monitor.html/js`) Shows system performance/status.
- **Map Layers**: (`map_layers.html/js`) Allows switching/managing map layers.
- **Interception Panel**: (`interception_panel.html/js`) specialized UI for interception tasks.
- **Debug Frames**: (`debug_frames.html/js`) Visualization settings for debug frames.

_Note: This list may not be exhaustive as new tools are added._
