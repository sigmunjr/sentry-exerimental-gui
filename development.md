# Development Guidelines

## Project Structure
The project uses a modular architecture centered around `AppCore` (`src/main.js`).
- `src/managers/`: Core logic (Connection, State, UI management).
- `src/tools/`: Interactive panels/widgets.
- `src/cesium_layer/`: 3D rendering logic.

More finegrained details are in the CODE_DESCRIPTION.md files in each folder.

## How-To Guides

### Adding a New Tool
1. **Create the Tool Class**:
   - Create a file in `src/tools/MyTool.js`.
   - Extend `BaseTool`.
   - Implement `activate(container)` to render UI and `deactivate()` to cleanup.
   
   ```javascript
   import BaseTool from "./BaseTool.js";
   export default class MyTool extends BaseTool {
       constructor(core) { super("My Tool", core); }
       async activate(container) {
           await super.activate(container);
           container.innerHTML = "<h1>Hello World</h1>";
       }
   }
   ```

2. **Register the Tool**:
   - Import it in `src/main.js`.
   - Add `tm.register(new MyTool(this), iconString)` in `setupToolbars()`.

### Adding a New Renderer
1. **Create the Renderer Class**:
   - Create a file in `src/cesium_layer/MyRendering.js`.
   - Constructor should accept `core`.
   - Implement `init()` to subscribe to data.

   ```javascript
   export default class MyRendering {
       constructor(core) { this.core = core; }
       init() {
           this.core.connectionManager.subscribe("MyData", (msg) => this.render(msg));
       }
       render(msg) { /* Cesium logic */ }
   }
   ```

2. **Initialize in Main**:
   - Import in `src/main.js`.
   - Instantiate and call `.init()` in `setupRendering()`.

### State Management
- Use `this.core.stateManager.get("key")` and `set("key", value)`.
- Subscribe to changes with `this.core.stateManager.subscribe("key", callback)`.

### Networking
- Send data: `this.core.connectionManager.send(jsonObj)`.
- Listen for data: in your renderer's `init()`, usage `this.core.connectionManager.subscribe("MyType", callback)`.
