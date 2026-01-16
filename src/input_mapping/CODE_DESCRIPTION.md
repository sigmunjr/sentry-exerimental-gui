# Input Mapping Description

## Overview
This directory contains the `InputMapping` class and related utilities. This system serves as a central hub for routing events (interaction, keyboard shortcuts) to actions.

## Files

### `InputMapping.js`
- **Responsibility**: Routes DOM or Cesium events to registered actions.
- **Key Features**:
    - **`registerKeybinding(binding)`**: Supports keyboard shortcuts with "when" clauses (context-aware bindings).
    - **`setContext(context, value)`**: Controls which contexts are active (e.g., "interception_panel.active").
    - **`registerEvent(subscribable, eventName, transform)`**: Connects an event source (like a click) to an event name.
    - **`registerAction(actionName, callback)`**: Registers a callback for a named action.
    - **`overrideMapping(eventName, actionName)`**: Remaps an event to a different action.
    - **`triggerAction(actionName, payload)`**: Manually triggers an action.
    - **Transformers**: Allows intercepting actions globally.

### `default_action_map.js`
- **Responsibility**: Exports the default configuration for keyboard shortcuts.
- **Example**: Defines that pressing 'r' triggers `interception_panel.action.select_mode.interceptor` only when `interception_panel.active` is true.
