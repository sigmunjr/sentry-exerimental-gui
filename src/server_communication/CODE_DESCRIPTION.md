# Server Communication Description

## Overview
This directory handles the WebSocket connection for real-time data streaming.

## Files

### `WebsocketConnection.js`
- **Responsibility**: Provides a wrapper around the browser's `WebSocket` API.
- **Key Features**:
    - **Automatic Reconnection**: Automatically attempts to reconnect if the connection drops (`_scheduleReconnect`).
    - **Typed subscriptions**: Allows subscribers to listen for specific message types (e.g., `subscribe(callback, 'TrackerState')`).
    - **JSON Parsing**: Automatically parses incoming messages as JSON.
    - **Event Emitting**: Dispatches messages to relevant subscribers based on the `type` field in the JSON payload.
