/**
 * Centralized State Manager.
 * Handles application state, persistence, and event dispatching.
 */
export default class StateManager {
  constructor() {
    this._state = {};
    this._listeners = new Map(); // key -> Set(callbacks)
    this._middleware = new Set(); // (key, value, prevValue) => void
    this.STORAGE_PREFIX = "sentry.state.";
  }

  /**
   * Initializes state, optionally loading from localStorage for persisted keys.
   * @param {Object} defaultState - Key-value pairs of initial state.
   */
  init(defaultState = {}) {
    this._state = { ...defaultState };
    
    // Load persisted values
    Object.keys(defaultState).forEach((key) => {
      const stored = window.localStorage.getItem(this.STORAGE_PREFIX + key);
      if (stored !== null) {
        try {
          this._state[key] = JSON.parse(stored);
        } catch (e) {
          console.warn(`Failed to parse stored state for ${key}`, e);
        }
      }
    });
  }

  /**
   * Get a state value.
   * @param {string} key 
   * @returns {any}
   */
  get(key) {
    return this._state[key];
  }

  /**
   * Set a state value.
   * @param {string} key 
   * @param {any} value 
   * @param {boolean} persist - Whether to save to localStorage. Default true.
   */
  set(key, value, persist = true) {
    const prevValue = this._state[key];
    if (prevValue === value) return; // No change

    this._state[key] = value;

    if (persist) {
      try {
        window.localStorage.setItem(this.STORAGE_PREFIX + key, JSON.stringify(value));
      } catch (e) {
        console.warn(`Failed to persist state for ${key}`, e);
      }
    }

    this._notify(key, value, prevValue);
  }

  /**
   * Subscribe to changes for a specific key.
   * @param {string} key 
   * @param {Function} callback - (value, prevValue) => void
   * @returns {Function} unsubscribe
   */
  subscribe(key, callback) {
    if (!this._listeners.has(key)) {
      this._listeners.set(key, new Set());
    }
    this._listeners.get(key).add(callback);

    // Initial call? No, usually subscribers want *changes*.
    
    return () => {
      const set = this._listeners.get(key);
      if (set) {
        set.delete(callback);
        if (set.size === 0) this._listeners.delete(key);
      }
    };
  }

  _notify(key, value, prevValue) {
    // Middleware/Workers
    this._middleware.forEach(mw => mw(key, value, prevValue));

    // Specific listeners
    const handlers = this._listeners.get(key);
    if (handlers) {
      handlers.forEach(cb => cb(value, prevValue));
    }
  }

  /**
   * Migrate a legacy localStorage key to a state key.
   * If the state key is not already set, it tries to read from the legacy key.
   * @param {string} legacyKey - The old localStorage key.
   * @param {string} stateKey - The new state key (without internal prefix).
   * @returns {any} The value (migrated or existing).
   */
  migrate(legacyKey, stateKey) {
    // Check if we already have a value in the state (loaded via init or previously set)
    // Note: init() only loads keys that were in defaultState. 
    // If stateKey wasn't in defaultState, we need to check if it's in localStorage under the NEW prefix.
    let existing = this.get(stateKey);
    
    // If not in memory, try to load from current storage
    if (existing === undefined) {
      const storedCurrent = window.localStorage.getItem(this.STORAGE_PREFIX + stateKey);
      if (storedCurrent !== null) {
        try {
          existing = JSON.parse(storedCurrent);
          this._state[stateKey] = existing;
        } catch (e) {
          console.warn(`Failed to parse state for ${stateKey}`, e);
        }
      }
    }

    if (existing !== undefined) {
      return existing;
    }

    // If still undefined, try legacy
    const rawLegacy = window.localStorage.getItem(legacyKey);
    if (rawLegacy !== null) {
      try {
        const val = JSON.parse(rawLegacy);
        // Persist to new location
        this.set(stateKey, val);
        return val;
      } catch (e) {
        console.warn(`Failed to parse legacy key ${legacyKey}`, e);
      }
    }

    return undefined;
  }

  /**
   * register a global listener (worker)
   */
  registerWorker(workerFn) {
    this._middleware.add(workerFn);
    return () => this._middleware.delete(workerFn);
  }
}
