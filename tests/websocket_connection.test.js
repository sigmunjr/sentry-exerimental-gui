import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {WebsocketConnectionImpl} from "../src/server_communication/WebsocketConnection.js";

class FakeWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 3;

  static instances = [];

  constructor(url) {
    this.url = url;
    this.readyState = FakeWebSocket.CONNECTING;
    this.sent = [];
    this.listeners = {
      open: [],
      message: [],
      close: [],
      error: [],
    };
    FakeWebSocket.instances.push(this);
  }

  addEventListener(type, callback) {
    this.listeners[type].push(callback);
  }

  emit(type, event = {}) {
    if (type === "open") {
      this.readyState = FakeWebSocket.OPEN;
    }
    if (type === "close") {
      this.readyState = FakeWebSocket.CLOSED;
    }
    this.listeners[type].forEach((callback) => callback(event));
  }

  send(payload) {
    this.sent.push(payload);
  }

  close() {
    this.emit("close", {});
  }
}

beforeEach(() => {
  FakeWebSocket.instances = [];
  global.WebSocket = FakeWebSocket;
});

afterEach(() => {
  delete global.WebSocket;
});

describe("WebsocketConnectionImpl", () => {
  it("routes typed messages to subscribers", () => {
    const connection = new WebsocketConnectionImpl("ws://example");
    const typed = vi.fn();
    const all = vi.fn();

    connection.subscribe(typed, "PlatformInfo");
    connection.subscribe(all);

    connection.connect();
    const socket = FakeWebSocket.instances[0];
    socket.emit("open", {});

    socket.emit("message", {data: JSON.stringify({type: "PlatformInfo", value: 7})});

    expect(typed).toHaveBeenCalledTimes(1);
    expect(typed.mock.calls[0][0].value).toBe(7);
    expect(all).toHaveBeenCalledTimes(1);
  });

  it("serializes objects before sending", () => {
    const connection = new WebsocketConnectionImpl("ws://example");
    connection.connect();
    const socket = FakeWebSocket.instances[0];
    socket.emit("open", {});

    connection.send({hello: "world"});

    expect(socket.sent).toEqual([JSON.stringify({hello: "world"})]);
  });
});
