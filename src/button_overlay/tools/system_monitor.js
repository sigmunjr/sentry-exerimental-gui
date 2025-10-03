function formatTimestamp(date) {
  if (!date) {
    return "—";
  }
  return date.toLocaleTimeString();
}

export default function initTrackPanel(container) {
  const statusEl = container.querySelector("#track-panel-status");
  const lastUpdateEl = container.querySelector("#track-panel-last-update");
  const countEl = container.querySelector("#track-panel-count");

  const events = globalThis.appEvents;
  if (!events) {
    statusEl.textContent = "Event bus unavailable";
    return;
  }

  const handleConnection = (event) => {
    const {connected, url} = event.detail || {};
    if (connected) {
      statusEl.textContent = url ? `Connected (${url})` : "Connected";
    } else {
      statusEl.textContent = "Disconnected";
    }
  };

  const handleTrackerState = (event) => {
    const detail = event.detail || {};
    if (typeof detail.trackCount === "number") {
      countEl.textContent = String(detail.trackCount);
    }
    lastUpdateEl.textContent = formatTimestamp(new Date());
  };

  events.addEventListener("connection-status", handleConnection);
  events.addEventListener("tracker-state", handleTrackerState);

  return () => {
    events.removeEventListener("connection-status", handleConnection);
    events.removeEventListener("tracker-state", handleTrackerState);
  };
}
