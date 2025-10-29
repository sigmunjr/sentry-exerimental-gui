function getDebugRenderer() {
  return globalThis.debugFrameRenderer;
}

function getAppEvents() {
  return globalThis.appEvents;
}

function renderEmptyState(listEl, emptyEl, hasFrames) {
  if (!listEl || !emptyEl) {
    return;
  }
  if (hasFrames) {
    emptyEl.style.display = "none";
    listEl.parentElement?.classList.remove("is-empty");
  } else {
    emptyEl.style.display = "block";
    listEl.parentElement?.classList.add("is-empty");
  }
}

function updateStatus(statusEl, state) {
  if (!statusEl) {
    return;
  }
  if (!state.enabled) {
    statusEl.textContent = "Debug frames are disabled.";
    return;
  }
  if (!state.listening) {
    statusEl.textContent = "Waiting for connection…";
    return;
  }
  if (!state.frames.length) {
    statusEl.textContent = "Listening for debug frames…";
    return;
  }
  statusEl.textContent = `${state.frames.length} debug frame${
    state.frames.length === 1 ? "" : "s"
  } available.`;
}

function renderFrameList(listEl, state, renderer) {
  if (!listEl) {
    return;
  }

  listEl.innerHTML = "";
  const fragment = document.createDocumentFragment();

  state.frames.forEach((frame) => {
    const item = document.createElement("li");
    item.className = "debug-frame-row";

    const label = document.createElement("label");
    label.className = "debug-frame-row-toggle";
    if (!state.enabled) {
      label.classList.add("is-disabled");
    }

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = Boolean(frame.visible);
    checkbox.disabled = !state.enabled;
    checkbox.dataset.debugFrameId = frame.id;
    checkbox.addEventListener("change", () => {
      renderer?.setFrameVisibility(frame.id, checkbox.checked);
    });

    const caption = document.createElement("span");
    caption.className = "debug-frame-row-label";
    caption.textContent = frame.id;

    label.appendChild(checkbox);
    label.appendChild(caption);
    item.appendChild(label);
    fragment.appendChild(item);
  });

  listEl.appendChild(fragment);
}

export default function initDebugFrames(container) {
  const renderer = getDebugRenderer();
  const events = getAppEvents();

  const enableToggle = container.querySelector("[data-debug-frames-enabled]");
  const listEl = container.querySelector("[data-debug-frame-list]");
  const emptyEl = container.querySelector("[data-debug-frame-empty]");
  const statusEl = container.querySelector("[data-debug-frame-status]");

  if (!renderer) {
    if (statusEl) {
      statusEl.textContent = "Debug renderer unavailable.";
    }
    return () => {};
  }

  const state = renderer.getState ? renderer.getState() : {frames: [], enabled: false, listening: false};

  let handleEnableToggle = null;
  if (enableToggle) {
    enableToggle.checked = Boolean(state.enabled);
    handleEnableToggle = () => {
      renderer.setEnabled(enableToggle.checked);
    };
    enableToggle.addEventListener("change", handleEnableToggle);
  }

  updateStatus(statusEl, state);
  renderFrameList(listEl, state, renderer);
  renderEmptyState(listEl, emptyEl, state.frames.length > 0);

  function handleUpdate(event) {
    const nextState = event?.detail ?? renderer.getState?.() ?? {
      frames: [],
      enabled: false,
      listening: false,
    };

    if (enableToggle) {
      enableToggle.checked = Boolean(nextState.enabled);
    }

    updateStatus(statusEl, nextState);
    renderFrameList(listEl, nextState, renderer);
    renderEmptyState(listEl, emptyEl, nextState.frames.length > 0);
  }

  if (events?.addEventListener) {
    events.addEventListener("debug-frames", handleUpdate);
  }

  return () => {
    if (events?.removeEventListener) {
      events.removeEventListener("debug-frames", handleUpdate);
    }
    if (enableToggle && handleEnableToggle) {
      enableToggle.removeEventListener("change", handleEnableToggle);
    }
  };
}
