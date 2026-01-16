# Managers Description

## Overview
Managers encapsulate core application logic and state, decoupled from specific UI tools. They are initialized by `AppCore` and accessible throughout the application.

## Files

### `ConnectionManager.js`
Handles WebSocket connections.
- **Features**: Connect/Disconnect, Subscription management, Auto-reconnect persistence.
- **Events**: Dispatches messages to subscribers.

### `StateManager.js`
Centralized state store (key-value).
- **Features**: `get()`, `set()`, `subscribe()`.
- **Usage**: Stores global preferences, connection info, and shared state.

### `ToolbarManager.js`
Manages the floating window system.
- **Features**: Registers tools, handles window creation (DOM), dragging (simple pointer events), and toggling visibility.
