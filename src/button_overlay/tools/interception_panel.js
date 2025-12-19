const INTERCEPTION_MODE_STORAGE_KEY = "sentry.interceptionMode";

function getAppEvents() {
  return globalThis.appEvents;
}

function getWebsocket() {
  return globalThis.websocketConnection;
}

function getInterceptionState() {
  if (!globalThis.selectionState) {
    globalThis.selectionState = {modeType: "interception", mode: null};
  }
  return globalThis.selectionState;
}

function loadStoredMode() {
  try {
    const raw = window.localStorage.getItem(INTERCEPTION_MODE_STORAGE_KEY);
    if (!raw) return null;
    const value = String(raw).trim().toLowerCase();
    if (value === "target" || value === "interceptor") {
      return value;
    }
    return null;
  } catch {
    return null;
  }
}

function persistMode(mode) {
  try {
    if (!mode) {
      window.localStorage.removeItem(INTERCEPTION_MODE_STORAGE_KEY);
      return;
    }
    window.localStorage.setItem(INTERCEPTION_MODE_STORAGE_KEY, mode);
  } catch {
    // ignore storage errors
  }
}

function setInterceptionMode(nextMode) {
  const state = getInterceptionState();
  const mode = nextMode || null;
  state.modeType = "interception";
  state.mode = mode;

  persistMode(mode);

  const events = getAppEvents();
  if (events?.dispatchEvent) {
    events.dispatchEvent(
      new CustomEvent("interception-mode-changed", {
        detail: {
          modeType: "interception",
          mode: mode
        },
      }),
    );
  }
}

export default function initInterceptionPanel(container) {
  const modeLabelEl = container.querySelector(
    "[data-interception-mode-label]",
  );
  const modeLightEl = container.querySelector(
    "[data-interception-mode-light]",
  );
  const buttons = Array.from(
    container.querySelectorAll("[data-interception-mode]"),
  );
  const clearTargetBtn = container.querySelector("[data-clear-target]");
  const clearInterceptorBtn = container.querySelector("[data-clear-interceptor]");

  if (!buttons.length) {
    return () => {
    };
  }

  const inputMapping = globalThis.inputMapping;
  const CONTEXT_NAME = "interception_panel.active";

  // Set context active
  if (inputMapping) {
    inputMapping.setContext(CONTEXT_NAME, true);
  }

  const events = getAppEvents();

  function applyModeToUi(mode) {
    buttons.forEach((btn) => {
      const btnMode = btn.dataset.interceptionMode;
      if (!btnMode) return;
      if (mode && btnMode === mode) {
        btn.classList.add("is-active");
      } else {
        btn.classList.remove("is-active");
      }
    });

    if (modeLightEl) {
      modeLightEl.classList.remove(
        "is-target",
        "is-interceptor",
        "is-off",
      );
      if (mode === "target") {
        modeLightEl.classList.add("is-target");
      } else if (mode === "interceptor") {
        modeLightEl.classList.add("is-interceptor");
      } else {
        modeLightEl.classList.add("is-off");
      }
    }

    if (modeLabelEl) {
      if (mode === "target") {
        modeLabelEl.textContent = "Select Target";
      } else if (mode === "interceptor") {
        modeLabelEl.textContent = "Select Interceptor";
      } else {
        modeLabelEl.textContent = "Off";
      }
    }
  }

  // Register Actions
  const unregisterActions = [];
  if (inputMapping) {
    unregisterActions.push(
      inputMapping.registerAction("interception_panel.action.select_mode.interceptor", () => {
        const state = getInterceptionState();
        let currentMode = null;
        if (state.modeType === "interception") {
          currentMode = state.mode || null;
        }
        const nextMode = currentMode === "interceptor" ? null : "interceptor";
        setInterceptionMode(nextMode);
        applyModeToUi(nextMode);
      })
    );

    unregisterActions.push(
      inputMapping.registerAction("interception_panel.action.select_mode.target", () => {
        const state = getInterceptionState();
        let currentMode = null;
        if (state.modeType === "interception") {
          currentMode = state.mode || null;
        }
        const nextMode = currentMode === "target" ? null : "target";
        setInterceptionMode(nextMode);
        applyModeToUi(nextMode);
      })
    );
  }

  function handleToggleClick(event) {
    const button = event.currentTarget;
    if (!button) return;
    const btnMode = button.dataset.interceptionMode;
    if (!btnMode) return;

    // Trigger via inputMapping if available, otherwise fallback (though inputMapping should be available)
    if (inputMapping) {
      if (btnMode === "interceptor") {
        inputMapping.triggerAction("interception_panel.action.select_mode.interceptor");
      } else if (btnMode === "target") {
        inputMapping.triggerAction("interception_panel.action.select_mode.target");
      }
    } else {
      // Fallback legacy behavior
      const state = getInterceptionState();
      let currentMode = null;
      if (state.modeType === "interception") {
        currentMode = state.mode || null;
      }
      const nextMode = currentMode === btnMode ? null : btnMode;
      setInterceptionMode(nextMode);
      applyModeToUi(nextMode);
    }
  }

  function handleModeChange(/*event*/) {
    persistMode(null);
    applyModeToUi(null);
  }
  function handleClearTarget(event) {
    const websocket = getWebsocket();
    if (!websocket) {
      console.error("No active websocket connection");
      return;
    }
    const payload = {
      type: "ClearTarget"
    }
    try {
      websocket.send(payload);
    } catch (error) {
      console.error("Failed to send clear target msg", error);
    }
  }

  function handleClearInterceptor(event) {
    const websocket = getWebsocket();
    if (!websocket) {
      console.error("No active websocket connection");
      return;
    }
    const payload = {
      type: "ClearInterceptor"
    }
    try {
      websocket.send(payload);
    } catch (error) {
      console.error("Failed to send clear interceptor msg", error);
    }
  }

  const storedMode = loadStoredMode();
  const initialState = getInterceptionState();
  let initialMode = null;
  if (initialState.modeType === "interception") {
    initialMode = initialState.mode;
  } else {
    initialMode = storedMode;
  }

  if (initialMode) {
    setInterceptionMode(initialMode);
  } else {
    applyModeToUi(null);
  }

  events.addEventListener("target-selection-mode-changed", handleModeChange);
  buttons.forEach((btn) => {
    btn.addEventListener("click", handleToggleClick);
  });
  clearTargetBtn.addEventListener("click", handleClearTarget);
  clearInterceptorBtn.addEventListener("click", handleClearInterceptor);

  applyModeToUi(getInterceptionState().mode || null);

  return () => {
    // Cleanup
    if (inputMapping) {
      inputMapping.setContext(CONTEXT_NAME, false);
      unregisterActions.forEach(unsub => unsub());
    }
    events.removeEventListener("target-selection-mode-changed", handleModeChange);
    buttons.forEach((btn) => {
      btn.removeEventListener("click", handleToggleClick);
    });
    clearTargetBtn.removeEventListener("click", handleClearTarget);
    clearInterceptorBtn.removeEventListener("click", handleClearInterceptor);
  };
}


