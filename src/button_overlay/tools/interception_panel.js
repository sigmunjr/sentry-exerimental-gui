const INTERCEPTION_MODE_STORAGE_KEY = "sentry.interceptionMode";

function getAppEvents() {
  return globalThis.appEvents;
}

function getInterceptionState() {
  if (!globalThis.interceptionState) {
    globalThis.interceptionState = {mode: null};
  }
  return globalThis.interceptionState;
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
  state.mode = mode;

  persistMode(mode);

  const events = getAppEvents();
  if (events?.dispatchEvent) {
    events.dispatchEvent(
      new CustomEvent("interception-mode-changed", {
        detail: {mode},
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

  if (!buttons.length) {
    return () => {};
  }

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

  function handleToggleClick(event) {
    const button = event.currentTarget;
    if (!button) return;
    const btnMode = button.dataset.interceptionMode;
    if (!btnMode) return;

    const state = getInterceptionState();
    const currentMode = state.mode || null;
    const nextMode = currentMode === btnMode ? null : btnMode;

    setInterceptionMode(nextMode);
    applyModeToUi(nextMode);
  }

  const storedMode = loadStoredMode();
  const initialMode = storedMode || getInterceptionState().mode || null;
  if (initialMode) {
    setInterceptionMode(initialMode);
  } else {
    applyModeToUi(null);
  }

  buttons.forEach((btn) => {
    btn.addEventListener("click", handleToggleClick);
  });

  applyModeToUi(getInterceptionState().mode || null);

  return () => {
    buttons.forEach((btn) => {
      btn.removeEventListener("click", handleToggleClick);
    });
  };
}


