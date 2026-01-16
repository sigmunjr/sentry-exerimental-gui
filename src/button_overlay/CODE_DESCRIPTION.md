# Button Overlay Description

## Overview
This directory contains the `Toolbar` class and the infrastructure for the floating window system used in the application.

## Files

### `button_overlay_main.js`
This file exports the `Toolbar` class (default export).
- **Responsibility**: Manages the dock of buttons at the bottom/side of the screen and the corresponding floating windows.
- **Key Methods**:
    - `register(buttonText, icon, htmlPath, jsPath, options)`: Registers a new tool. It sets up the button and stores the paths to the HTML and JS modules.
    - `activate(toolId)` / `open(toolId)`: loads the tool's HTML and JS if not already loaded, and displays the window.
    - `_createWindow(tool)`: Creates the DOM elements for the window (header, content, controls).
    - `_loadTool(tool)`: Fetches the HTML content and dynamically imports the JS module. The JS module is expected to export a function `mount(rootEl)` (or similar) which returns a cleanup function.
    - `_enableDragging(windowEl)`: Implements a custom drag-and-drop behavior for the windows.
    - `minimize(toolId)` / `restore(toolId)`: Handles minimizing windows to a smaller state.

## Subdirectories
- `tools/`: Contains the actual tool implementations (HTML templates and JS logic) for the various panels like connection manager, track list, etc.
