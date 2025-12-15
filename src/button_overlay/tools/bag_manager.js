function getAppEvents() {
  return globalThis.appEvents;
}

function getWebsocket() {
  return globalThis.websocketConnection;
}

export default function initBagManager(container) {
  const startBagBtns = Array.from(
    container.querySelectorAll("[data-start-bag]"),
  );
  const stopBagBtns = Array.from(
    container.querySelectorAll("[data-stop-bag]"),
  );
  if (!startBagBtns.length || !stopBagBtns.length) {
    return () => {
    };
  }

  function handleStartBag(/*event*/) {
    const websocket = getWebsocket();
    if (!websocket) {
      console.error("No active websocket connection");
      return;
    }
    const payload = {
      type: "Logging",
      logging: true,
    }
    try {
      websocket.send(payload);
    } catch (error) {
      console.error("Failed to start bag", error);
    }
  }

  function handleStopBag(/*event*/) {
    const websocket = getWebsocket();
    if (!websocket) {
      console.error("No active websocket connection");
      return;
    }
    const payload = {
      type: "Logging",
      logging: false,
    }
    try {
      websocket.send(payload);
    } catch (error) {
      console.error("Failed to stop bag", error);
    }
  }

  startBagBtns.forEach(btn => {
    btn.addEventListener("click", handleStartBag);
  });
  stopBagBtns.forEach(btn => {
    btn.addEventListener("click", handleStopBag);
  });

  return () => {
    // Cleanup
    startBagBtns.forEach(btn => {
      btn.removeEventListener("click", handleStartBag);
    });
    startBagBtns.forEach(btn => {
      btn.removeEventListener("click", handleStopBag);
    });
  }
}