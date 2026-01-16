# Python Tools Description

## Overview
This directory contains Python scripts for development handling, specifically for simulating, recording, and replaying WebSocket data for the frontend.

## Files

### `simulate_ws_messages.py`
- **Responsibility**: A WebSocket server that generates synthetic data (`PlatformInfo`, `TrackerState`) to drive the GUI during development without a real backend.
- **Key Features**: Generates moving platforms and tracks in different reference frames (`Cartographic`, `E`/ECEF).

### `record_sentry_ws_messages.py`
- **Responsibility**: Connects to a real WebSocket source and saves the stream to a file (pickle format) for later analysis or replay.

### `play_sentry_ws_messages.py`
- **Responsibility**: Replays a recorded session (from `record_sentry_ws_messages.py`) as if it were a live WebSocket server. useful for debugging specific scenarios.

### `tests/`
- **Responsibility**: Unit tests for the Python tools (ensuring coordinate transforms and packet generation work as expected).
