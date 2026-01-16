const defaultUnsubscribe = () => {};

/**
 * Lightweight wrapper that normalises subscription lifecycles across DOM and Cesium event sources.
 */
export class Subscribable {
  constructor(subscribeFn) {
    if (typeof subscribeFn !== "function") {
      throw new TypeError("subscribeFn must be a function");
    }
    this._subscribeFn = subscribeFn;
  }

  subscribe(callback) {
    if (typeof callback !== "function") {
      throw new TypeError("callback must be a function");
    }
    const unsubscribe = this._subscribeFn(callback);
    return typeof unsubscribe === "function" ? unsubscribe : defaultUnsubscribe;
  }
}

/**
 * Creates a `Subscribable` from a standard DOM EventTarget.
 */
export function fromEventTarget(target, eventName, options) {
  return new Subscribable((callback) => {
    if (!target || typeof target.addEventListener !== "function") {
      throw new TypeError("target must be an EventTarget");
    }
    const handler = (event) => callback(event);
    target.addEventListener(eventName, handler, options);
    return () => target.removeEventListener(eventName, handler, options);
  });
}

/**
 * Wraps Cesium's event helpers so they plug into the same mapping flow.
 */
export function fromCesiumEvent(cesiumEvent) {
  return new Subscribable((callback) => {
    if (!cesiumEvent || typeof cesiumEvent.addEventListener !== "function") {
      throw new TypeError("cesiumEvent must expose addEventListener");
    }
    const remove = cesiumEvent.addEventListener(callback);
    return () => remove && remove();
  });
}

/**
 * Routes named events to actions. Think of it as an app-level key/value map for callbacks.
 * Now supports keyboard shortcuts, contexts, and action transformers.
 */
export default class InputMapping {
  constructor(defaultKeybindings = []) {
    this._events = new Map();
    this._actions = new Map();
    this._map = new Map(); // eventName -> actionName
    this._keybindings = []; // { key, command, when }
    this._contexts = new Set(); // Active contexts
    this._transformers = new Set(); // Action transformers

    if (Array.isArray(defaultKeybindings)) {
      defaultKeybindings.forEach(kb => this.registerKeybinding(kb));
    }

    // Bind the keyboard listener
    this._handleKeyDown = this._handleKeyDown.bind(this);
    window.addEventListener("keydown", this._handleKeyDown);
  }

  destroy() {
    window.removeEventListener("keydown", this._handleKeyDown);
    this._events.forEach(e => e.unsubscribe());
    this._events.clear();
    this._actions.clear();
    this._map.clear();
    this._transformers.clear();
  }

  /**
   * Registers a global keyboard shortcut.
   * @param {Object} binding - { key: "Ctrl+S", command: "action.save", when: "editorTextFocus" }
   */
  registerKeybinding(binding) {
    if (!binding.key || !binding.command) {
      console.warn("Invalid keybinding", binding);
      return;
    }
    this._keybindings.push({
      key: binding.key.toLowerCase(),
      command: binding.command,
      when: binding.when
    });
  }

  /**
   * Sets a context state.
   * @param {string} context - Context key (e.g., "interception_panel.active")
   * @param {boolean} value - True to activate, false to deactivate
   */
  setContext(context, value) {
    if (value) {
      this._contexts.add(context);
    } else {
      this._contexts.delete(context);
    }
    // Optional: Dispatch context change event if needed
  }

  /**
   * Checks if a context condition is met.
   * Simple implementation: checks if the context string is in the active set.
   * Can be extended to support expressions like "ctxA && !ctxB".
   */
  _checkContext(when) {
    if (!when) return true;
    // TODO: Implement more complex expression parsing if needed.
    // For now, support simple "contextName" or "!contextName"
    if (when.startsWith("!")) {
      return !this._contexts.has(when.substring(1));
    }
    return this._contexts.has(when);
  }

  _handleKeyDown(event) {
    const keyParts = [];
    if (event.ctrlKey) keyParts.push("ctrl");
    if (event.shiftKey) keyParts.push("shift");
    if (event.altKey) keyParts.push("alt");
    if (event.metaKey) keyParts.push("meta");
    
    // Normalize key
    if (!event.key) return;
    let key = event.key.toLowerCase();
    if (key === "control" || key === "shift" || key === "alt" || key === "meta") return;
    keyParts.push(key);

    const keyString = keyParts.join("+");

    // Find matching binding
    const binding = this._keybindings.find(b => 
      b.key === keyString && this._checkContext(b.when)
    );

    if (binding) {
      event.preventDefault();
      event.stopPropagation();
      this.triggerAction(binding.command, { source: "keyboard", event });
    }
  }

  registerEvent(subscribable, eventName, transform) {
    if (!eventName) {
      throw new Error("eventName is required");
    }
    if (!(subscribable instanceof Subscribable)) {
      throw new TypeError("subscribable must be an instance of Subscribable");
    }

    this.removeEvent(eventName);

    const unsubscribe = subscribable.subscribe((payload) => {
      let data = payload;
      if (transform) {
        data = transform(payload);
      }
      this.dispatchEvent(eventName, data);
    });

    this._events.set(eventName, {unsubscribe, transform});
    if (!this._map.has(eventName)) {
      this._map.set(eventName, eventName);
    }
    return () => this.removeEvent(eventName);
  }

  removeEvent(eventName) {
    const existing = this._events.get(eventName);
    if (existing) {
      existing.unsubscribe();
      this._events.delete(eventName);
    }
  }

  registerAction(actionName, callback) {
    if (!actionName) {
      throw new Error("actionName is required");
    }
    if (typeof callback !== "function") {
      throw new TypeError("callback must be a function");
    }
    this._actions.set(actionName, callback);
    return () => this.removeAction(actionName);
  }

  removeAction(actionName) {
    this._actions.delete(actionName);
  }

  overrideMapping(eventName, actionName) {
    if (!eventName || !actionName) {
      throw new Error("eventName and actionName are required");
    }
    this._map.set(eventName, actionName);
  }

  dispatchEvent(eventName, payload) {
    const actionName = this._map.get(eventName) || eventName;
    this.triggerAction(actionName, {eventName, payload});
  }

  /**
   * Registers a transformer function that intercepts actions.
   * @param {Function} transformer - (actionName, payload, next) => void
   */
  registerTransformer(transformer) {
    if (typeof transformer !== "function") {
      throw new TypeError("transformer must be a function");
    }
    this._transformers.add(transformer);
    return () => this._transformers.delete(transformer);
  }

  triggerAction(actionName, payload) {
    // Run through transformers
    // This is a simple synchronous chain.
    // We can make it more complex if needed.
    
    let currentAction = actionName;
    let currentPayload = payload;
    let cancelled = false;

    // We iterate over a copy to avoid issues if transformers are added/removed during execution
    for (const transformer of this._transformers) {
      // Transformers can trigger other actions or modify the current one.
      // For simplicity, let's say transformers observe and can trigger NEW actions,
      // but if they want to modify the current flow, they should probably just trigger a new action and return.
      
      // But the requirement says: "listen to a set of actions and with pairs of actions trigger a new action"
      // So transformers are more like observers.
      transformer(currentAction, currentPayload);
    }

    const action = this._actions.get(currentAction);
    if (action) {
      action(currentPayload);
    } else {
      // console.warn(`No action registered for: ${currentAction}`);
    }
  }

  getMapping() {
    return new Map(this._map);
  }
}
