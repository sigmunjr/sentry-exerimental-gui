const ALL = Symbol("all");

class WebsocketConnectionImpl {
  constructor(url, {parseJson = true, reconnectDelay = 2000, logger = console} = {}) {
    this.url = url;
    this.parseJson = parseJson;
    this.reconnectDelay = reconnectDelay;
    this.logger = logger;

    this.socket = null;
    this._shouldReconnect = true;
    this._reconnectTimer = null;
    this._subscribers = new Map();

    this.subscribe(() => {}, "connect");
    this.subscribe(() => {}, "disconnect");
  }

  connect(url = this.url) {
    if (!url) {
      throw new Error("WebsocketConnection requires a URL");
    }
    this.url = url;

    if (this.socket && (this.socket.readyState === WebSocket.OPEN || this.socket.readyState === WebSocket.CONNECTING)) {
      return;
    }

    if (typeof WebSocket === "undefined") {
      throw new Error("WebSocket is not available in this environment");
    }

    this._clearReconnectTimer();
    this.socket = new WebSocket(this.url);
    this.socket.addEventListener("open", () => this._handleOpen());
    this.socket.addEventListener("message", (event) => this._handleMessage(event));
    this.socket.addEventListener("close", () => this._handleClose());
    this.socket.addEventListener("error", (error) => this._handleError(error));
  }

  close() {
    this._shouldReconnect = false;
    this._clearReconnectTimer();
    if (this.socket) {
      this.socket.close();
      this.socket = null;
    }
  }

  send(message) {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      throw new Error("WebSocket is not connected");
    }
    if (this.parseJson && typeof message !== "string") {
      this.socket.send(JSON.stringify(message));
    } else {
      this.socket.send(message);
    }
  }

  sendJson(payload) {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      throw new Error("WebSocket is not connected");
    }
    this.socket.send(JSON.stringify(payload));
  }

  subscribe(callback, type) {
    const key = type ?? ALL;
    if (typeof callback !== "function") {
      throw new TypeError("callback must be a function");
    }
    const set = this._subscribers.get(key) ?? new Set();
    set.add(callback);
    this._subscribers.set(key, set);
    return () => this.unsubscribe(callback, type);
  }

  unsubscribe(callback, type) {
    const key = type ?? ALL;
    const set = this._subscribers.get(key);
    if (!set) {
      return;
    }
    set.delete(callback);
    if (set.size === 0) {
      this._subscribers.delete(key);
    }
  }

  _handleOpen() {
    this._emit("connect", {});
  }

  _handleMessage(event) {
    let payload = event.data;
    if (this.parseJson && typeof payload === "string") {
      try {
        payload = JSON.parse(payload);
      } catch (error) {
        this.logger.error("Failed to parse WebSocket message", error);
        return;
      }
    }

    const type = payload && typeof payload === "object" ? payload.type : undefined;
    if (type) {
      this._emit(type, payload);
    }
    this._emit(ALL, payload);
  }

  _handleClose() {
    this._emit("disconnect", {});
    if (this._shouldReconnect) {
      this._scheduleReconnect();
    }
  }

  _handleError(error) {
    this.logger.error("WebSocket error", error);
  }

  _emit(type, payload) {
    const set = this._subscribers.get(type);
    if (set) {
      set.forEach((callback) => {
        try {
          callback(payload);
        } catch (error) {
          this.logger.error("WebSocket subscriber error", error);
        }
      });
    }
  }

  _scheduleReconnect() {
    if (this._reconnectTimer) {
      return;
    }
    this._reconnectTimer = setTimeout(() => {
      this._reconnectTimer = null;
      this.connect();
    }, this.reconnectDelay);
  }

  _clearReconnectTimer() {
    if (this._reconnectTimer) {
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = null;
    }
  }
}

export default function WebsocketConnection(url, parseJson = true, options = {}) {
  return new WebsocketConnectionImpl(url, {...options, parseJson});
}

export {WebsocketConnectionImpl};
