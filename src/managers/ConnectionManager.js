import WebsocketConnection from "../server_communication/WebsocketConnection.js";

export default class ConnectionManager {
  constructor(stateManager) {
    this.stateManager = stateManager;
    this._activeConnection = null;
    this._activeUrl = null;
    
    // We keep track of subscribers so we can re-bind them when the connection changes (e.g. user switches URL).
    // key: messageType ("TrackerState", etc), value: Set of callbacks
    this._subscribers = new Map();
    
    // Connection history/registry
    this._connectionRegistry = new Set();
  }

  get url() {
    return this._activeUrl;
  }

  /**
   * Connect to a specific WebSocket URL.
   * reconnects if already connected to a different URL.
   */
  connect(url) {
    if (!url) return;
    
    // exact match? do nothing?
    if (this._activeConnection && this._activeUrl === url && this._activeConnection.socket?.readyState === WebSocket.OPEN) {
      return;
    }

    this.disconnect();

    this._activeUrl = url;
    console.info(`[ConnectionManager] Connecting to ${url}...`);

    try {
      this._activeConnection = WebsocketConnection(url, true, { logger: console });
      
      // Register global handlers that sync with StateManager if needed
      this._activeConnection.subscribe(() => {
        this._handleStatusChange(true, url);
      }, "connect");

      this._activeConnection.subscribe(() => {
        this._handleStatusChange(false, url);
      }, "disconnect");

      // Re-attach all registered subscribers
      this._subscribers.forEach((callbacks, type) => {
        callbacks.forEach(cb => {
          this._activeConnection.subscribe(cb, type);
        });
      });
      
      this._activeConnection.connect();
      this._connectionRegistry.add(this._activeConnection);

      // Persist active URL in StateManager?
      if (this.stateManager) {
        this.stateManager.set("connection.activeUrl", url);
      }

    } catch (err) {
      console.error("[ConnectionManager] Failed to connect", err);
      this._handleStatusChange(false, url);
    }
  }

  disconnect() {
    if (this._activeConnection) {
      console.info(`[ConnectionManager] Disconnecting from ${this._activeUrl}`);
      this._activeConnection.close();
      this._activeConnection = null;
    }
    this._handleStatusChange(false, this._activeUrl);
    this._activeUrl = null;
  }

  /**
   * Subscribe to a specific message type.
   * Returns an unsubscribe function.
   */
  subscribe(type, callback) {
    if (typeof callback !== "function") throw new Error("Callback must be a function");
    
    if (!this._subscribers.has(type)) {
      this._subscribers.set(type, new Set());
    }
    this._subscribers.get(type).add(callback);

    // If we already have a connection, bind immediately
    let internalUnsub = null;
    if (this._activeConnection) {
      internalUnsub = this._activeConnection.subscribe(callback, type);
    }

    return () => {
      const set = this._subscribers.get(type);
      if (set) set.delete(callback);
      // We don't necessarily need to unsub from the socket implementation 
      // because we re-create it on connect, but 'WebsocketConnection' 
      // supports unsubscribe, so good practice:
      if (this._activeConnection) {
        this._activeConnection.unsubscribe(callback, type);
      }
    };
  }

  send(message) {
    if (this._activeConnection) {
      this._activeConnection.send(message);
    } else {
      console.warn("[ConnectionManager] Cannot send, no active connection.");
    }
  }

  _handleStatusChange(isConnected, url) {
    if (this.stateManager) {
      this.stateManager.set("connection.status", { connected: isConnected, url });
    }
  }
}
