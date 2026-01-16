---
description: Guidelines for developing the javascript/html code in this repo
---

# AI Agent Development Guidelines

These guidelines are designed to help AI agents (and human developers) maintain the modular architecture of the Sentry Experimental GUI. Follow these rules to ensure code quality, maintainability, and consistency.

## 1. Architectural Principles

The application is built around a centralized **AppCore** (`src/main.js`) which orchestrates three main types of components:
- **Managers**: Core logic providers (State, Connection, Toolbar).
- **Tools**: Interactive UI panels extending `BaseTool`.
- **Renderers**: 3D visualization services.

### Rules:
- **No Global State**: Do not attach new variables to `globalThis` or `window`. Use `stateManager` for shared state or class properties for local state.
- **Dependency Injection**: Pass `AppCore` into constructors. Components should access managers via `this.core.managerName`.
- **Decoupling**: Tools and Renderers should not import each other directly. Use `AppEvents` or `StateManager` to communicate changes (e.g., selection changes, filter updates).

## 2. Creating New Tools

Tools provide the user interface (overlay buttons, panels).
- **Location**: `src/tools/`
- **Pattern**: Must extend `BaseTool`.
- **Structure**:
  ```javascript
  import BaseTool from "./BaseTool.js";
  export default class MyTool extends BaseTool {
    constructor(core) { super("My Tool", core); }
    async activate(container) {
       await super.activate(container);
       // Load HTML and bind events
    }
    deactivate() { /* Cleanup */ super.deactivate(); }
  }
  ```
- **Lifecycle**:
  - `activate`: Initialize DOM, add listeners.
  - `deactivate`: Remove listeners, cleanup DOM (container provided is cleared automatically, but remove global listeners).
  - `init`: (Optional) For setup that runs immediately on app start (rarely needed for UI tools, mostly for background listeners).

## 3. Creating New Renderers

Renderers visualize data on the Cesium map.
- **Location**: `src/cesium_layer/`
- **Pattern**: Service/Worker class.
- **Structure**:
  ```javascript
  export default class MyRendering {
    constructor(core) { this.core = core; }
    init() {
       // Subscribe to data
       this.core.connectionManager.subscribe("MyData", this.onData);
    }
  }
  ```
- **Initialization**: Must be instantiated and initialized in `main.js` -> `setupRendering`.

## 4. State & Communication

- **Networking**: NEVER use `WebSocket` directly. Use `this.core.connectionManager`.
  - Send: `this.core.connectionManager.send({type: "...", ...})`
  - Receive: `this.core.connectionManager.subscribe("Type", callback)`
- **Shared State**: Use `this.core.stateManager`.
  - Persist simple preferences (e.g., toggle states, last selected ID).
- **Events**: Use `this.core.appEvents` (standard `EventTarget`) for loose coupling.
  - Dispatch: `this.core.appEvents.dispatchEvent(new CustomEvent("event-name", { detail: ... }))`
  - Listen: `this.core.appEvents.addEventListener("event-name", handler)`

## 5. File & specific implementations

- **Icons**: Use `src/target_icons/` logic. Do not hardcode paths.
- **HTML Templates**: Store in `src/button_overlay/tools/` (legacy structure kept for organization) or inline if very simple. Favor external HTML files loaded via `BaseTool.loadHtml`.
- **CSS**: Add component-specific styles to `style.css` (or modular CSS if build system permits).

## 6. Refactoring Legacy Code

If you encounter legacy code (e.g., direct `document.querySelector` in `main.js`, global variables):
- **Encapsulate**: Move logic into a Tool or Manager.
- **Standardize**: Convert to Class-based structure.
- **Cleanup**: Remove the legacy code after migration.

## 7. Testing and Verification

When checking your work, you rarely want to rely solely on "it looks correct in the code". You should verify that the application actually starts and runs without errors.

- **E2E Tests**: Use the isolated Playwright tests to check for runtime errors.
  - **Command**: `cd tests/e2e && npx playwright test`
  - **What it does**: This launches the app on a separate port (9000), waits for Cesium to load, and reports any console errors or warnings.
  - **When to use**: Run this after major refactors or when touching `main.js` or core rendering logic.

- **Running Locally**: You can also spin up the dev server (`npm run dev`) and request a "visual check" (though as an AI you cannot 'see', you can check if curl requests succeed or use the browser tool if available).

---
**Checklist for Reviewing Your Code:**
1. Did I use `AppCore` instead of globals?
2. Did I implement `activate/deactivate` to prevent memory leaks?
3. Is my tool registered in `ToolbarManager`?
4. Is my renderer initialized in `setupRendering`?
5. Did I update `CODE_DESCRIPTION.md` if I added a new file?