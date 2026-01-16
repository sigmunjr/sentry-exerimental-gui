# Refactoring Proposals

This document outlines three different approaches to refactoring the sentry-experimental-gui application, addressing the goals of better structure, loose coupling, and centralized state management.

## Goals (from requirements)
- **Generic Toolbar Interface**: specific lifecycle methods (`init`, `activate`, `deactivate`, resizing).
- **Separated Connection Logic**: Move out of `main.js` into `ConnectionManager`.
- **Centralized State**: `StateManager` with localStorage persistence and decoupled listeners.
- **Clean Main**: `main.js` as an orchestrator with explicit setup steps.
- **State Workers**: Logic separated from UI.

---

## Proposal 1: The Strict Object-Oriented Architecture (Recommended)
This proposal directly implements the requested class structures, focusing on strong interfaces and explicit dependency passing.

### Core Concepts
1.  **`AppCore` Class (in `main.js`)**
    -   Holds references to all managers (`stateManager`, `connectionManager`, `toolbar`, `mapManager`).
    -   Has explicit setup methods: `setupCesium()`, `setupState()`, `setupConnections()`, `setupToolbars()`.
    -   Initializes all systems in order.

2.  **`Toolbar` & `Tool` Interface**
    -   Define a base class `Tool`.
    -   **Lifecycle**:
        -   `constructor(core)`: Receive the `AppCore` instance (access to all managers).
        -   `init()`: Run startup logic (background tasks).
        -   `activate(container)`: Render UI into container.
        -   `deactivate()`: Cleanup UI/listeners.
        -   `setMode(mode)`: Handle 'small' vs 'large' layout.
    -   Refactor existing tools (html/js pairs) into classes (e.g., `src/tools/TrackTool.js`).

3.  **`ConnectionManager`**
    -   Manages the WebSocket instance.
    -   Exposes methods: `connect(url)`, `disconnect()`, `send(type, payload)`.
    -   **Subscriptions**: Instead of direct callbacks, it could emit events via `StateManager` or a dedicated EventBus, OR allow direct subscription `connectionManager.on('TrackerState', handler)`.

4.  **`StateManager`**
    -   `state`: simple object tree.
    -   `setState(key, value, persist=true)`: Updates state, emits change event, saves to `localStorage` if needed.
    -   `getState(key)`: access state.
    -   `subscribe(key, callback)`: Listen for changes.

### Folder Structure
```
src/
  managers/
    ConnectionManager.js
    StateManager.js
    InputManager.js
  tools/
    BaseTool.js
    TracksTool/
      TracksTool.js
      tracks.html
      tracks.css
  cesium/
     ...
  main.js
```

### Pros
-   Clear separation of concerns.
-   Implicitly satisfies all user requirements.
-   Easy to unit test individual classes.

### Cons
-   Requires rewriting existing functional tools into Classes.

---

## Proposal 2: The Event-Driven "State Worker" Architecture
This proposal emphasizes the "State Workers" concept, processing logic largely in the background, with the UI strictly as a reflection of state.

### Core Concepts
1.  **Central Store (`StateManager`)**
    -   Single source of truth.
    -   Events/Actions flow INTO the store (`dispatch('SELECT_TRACK', id)`).
    -   State updates flow OUT to listeners.

2.  **State Workers**
    -   Classes/Functions that listen to the `StateManager`.
    -   *Example*: `ConnectionWorker` listens for `CONNECT` action, manages WS, dispatches `TRACKER_STATE_RECEIVED`.
    -   *Example*: `SelectionWorker` listens for inputs, updates selection state.
    -   They do NOT render UI.

3.  **Dumb Toolbars**
    -   The Toolbars subscribe to specific slices of State.
    -   They just render HTML based on data.
    -   Interaction = Dispatch Action to Manager. (e.g. `stateManager.dispatch('SET_INTERCEPTION_MODE', 'hostile')`).

4.  **InputMapping Integration**
    -   `InputMapping` simply maps keys/events to `StateManager` actions.

### implementation in `main.js`
```javascript
const stateManager = new StateManager();
const connWorker = new ConnectionWorker(stateManager);
const cesiumWorker = new CesiumWorker(viewer, stateManager);

const toolbar = new Toolbar(stateManager);
toolbar.register(new TracksTool()); // Tool only talks to stateManager
```

### Pros
-   Extremely loose coupling.
-   "Time travel" debugging easier (logging all state changes).
-   Logic is completely separated from UI rendering (Cesium or DOM).
-   "State Workers" become very powerful plugins.

### Cons
-   Can introduce indirection (Action -> State -> Worker -> Effect -> Action -> State -> UI).
-   Might be overkill for simple UI tools.

---

## Proposal 3: The Component/Service Architecture
A middle-ground approach similar to modern frameworks (like Angular/Vue concepts) but in vanilla JS.

### Core Concepts
1.  **Services (Singletons)**
    -   `ConnectionService`
    -   `MapService` (Cesium wrapper)
    -   `ConfigService` (LocalStorage wrapper)

2.  **Dependency Injection (DI) in `main.js`**
    -   `main.js` creates services.
    -   `toolbar.register(ToolClass, { connectionService, mapService })`.

3.  **Tool Structure**
    -   Classes that accept dependencies in constructor.
    -   Focus on self-containment. A tool owns its connection subscriptions and its state.
    -   Refactor `InputMapping` to be a service that Tools register themselves with: `inputService.registerContext('myTool', ...)` on activation.

4.  **Flexible State**
    -   Instead of one giant `StateManager`, services expose specific state (Publish/Subscribe).
    -   `ConnectionService` emits data. `MapService` emits camera moves.
    -   `SharedStateService` for inter-tool communication.

### Pros
-   Very flexible.
-   Easy to migrate existing code (just wrap logic in classes and inject existing global code as services initially).
-   Tools are autonomous.

### Cons
-   State might become fragmented across multiple services if not careful.
-   Dependency list for tools can grow large.

---

## Recommendation
**Proposal 1** is the closest fit to the user's specific request for a structured, class-based, "loosely connected" system with specific lifecycle methods. It provides the requested structure (`init`, `activate`, `small/large mode`) directly.

## Refactoring Roadmap (based on Proposal 1)

1.  **Foundation**:
    -   Create `src/core/StateManager.js`.
    -   Create `src/core/ConnectionManager.js`.
    -   Create `src/core/App.js` (The main class).
2.  **Tool System**:
    -   Define `Tool` base class.
    -   Update `Toolbar` to accept class instances/factories instead of paths.
3.  **Migration**:
    -   Refactor `src/main.js` to use `App.js`.
    -   Migrate `WebsocketConnection` logic to `ConnectionManager`.
    -   Convert one simple tool (e.g., `System Monitor`) to the new `Tool` class.
    -   Convert complex tools (`Tracks`) and move rendering logic (`TrackRendering`) into the tool or a State Worker attached to the tool.
4.  **Cleanup**:
    -   Remove global variables (`globalThis`).
    -   Ensure all persistence uses `StateManager`.
