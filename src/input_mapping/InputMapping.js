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
 */
export default class InputMapping {
  constructor(defaultMap = {}) {
    this._events = new Map();
    this._actions = new Map();
    this._map = new Map(Object.entries(defaultMap));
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

  triggerAction(actionName, payload) {
    const action = this._actions.get(actionName);
    if (action) {
      action(payload);
    }
  }

  getMapping() {
    return new Map(this._map);
  }
}
