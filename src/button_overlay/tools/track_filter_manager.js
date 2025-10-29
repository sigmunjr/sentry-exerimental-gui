function getTrackRenderer() {
  return globalThis.trackRenderer;
}

function getAppEvents() {
  return globalThis.appEvents;
}

function updateStatus(statusEl, visibleClasses, totalClasses) {
  if (!statusEl) {
    return;
  }
  const visibleCount = visibleClasses.size;
  if (visibleCount === totalClasses) {
    statusEl.textContent = "All classes visible";
  } else if (visibleCount === 0) {
    statusEl.textContent = "All classes hidden";
  } else {
    statusEl.textContent = `${visibleCount} of ${totalClasses} classes visible`;
  }
}

export default function initTrackFilter(container) {
  const renderer = getTrackRenderer();
  const events = getAppEvents();

  const checkboxes = Array.from(
    container.querySelectorAll('[data-track-class]')
  );
  const showAllBtn = container.querySelector('[data-track-filter-all]');
  const hideAllBtn = container.querySelector('[data-track-filter-none]');
  const statusEl = container.querySelector('[data-track-filter-status]');

  if (!renderer) {
    if (statusEl) {
      statusEl.textContent = "Track renderer unavailable.";
    }
    return () => {};
  }

  // Initialize visible classes set
  const visibleClasses = new Set(
    checkboxes.map(cb => parseInt(cb.dataset.trackClass))
  );

  function notifyFilterChange() {
    // Dispatch event to notify other components
    if (events) {
      events.dispatchEvent(new CustomEvent("track-filter-changed", {
        detail: { visibleClasses: new Set(visibleClasses) }
      }));
    }
  }

  function handleCheckboxChange(checkbox) {
    const trackClass = parseInt(checkbox.dataset.trackClass);
    
    if (checkbox.checked) {
      visibleClasses.add(trackClass);
    } else {
      visibleClasses.delete(trackClass);
    }
    
    // Update the track renderer
    if (renderer.setClassFilter) {
      renderer.setClassFilter(visibleClasses);
    }
    
    updateStatus(statusEl, visibleClasses, checkboxes.length);
    notifyFilterChange();
  }

  function handleShowAll() {
    checkboxes.forEach(checkbox => {
      checkbox.checked = true;
      const trackClass = parseInt(checkbox.dataset.trackClass);
      visibleClasses.add(trackClass);
    });
    
    if (renderer.setClassFilter) {
      renderer.setClassFilter(visibleClasses);
    }
    
    updateStatus(statusEl, visibleClasses, checkboxes.length);
    notifyFilterChange();
  }

  function handleHideAll() {
    checkboxes.forEach(checkbox => {
      checkbox.checked = false;
      const trackClass = parseInt(checkbox.dataset.trackClass);
      visibleClasses.delete(trackClass);
    });
    
    if (renderer.setClassFilter) {
      renderer.setClassFilter(visibleClasses);
    }
    
    updateStatus(statusEl, visibleClasses, checkboxes.length);
    notifyFilterChange();
  }

  // Add event listeners
  const checkboxListeners = checkboxes.map(checkbox => {
    const listener = () => handleCheckboxChange(checkbox);
    checkbox.addEventListener('change', listener);
    return { checkbox, listener };
  });

  if (showAllBtn) {
    showAllBtn.addEventListener('click', handleShowAll);
  }

  if (hideAllBtn) {
    hideAllBtn.addEventListener('click', handleHideAll);
  }

  // Initialize status
  updateStatus(statusEl, visibleClasses, checkboxes.length);

  // Set initial state in renderer
  if (renderer.setClassFilter) {
    renderer.setClassFilter(visibleClasses);
  }

  // Notify initial state
  notifyFilterChange();

  // Cleanup function
  return () => {
    checkboxListeners.forEach(({ checkbox, listener }) => {
      checkbox.removeEventListener('change', listener);
    });
    
    if (showAllBtn) {
      showAllBtn.removeEventListener('click', handleShowAll);
    }
    
    if (hideAllBtn) {
      hideAllBtn.removeEventListener('click', handleHideAll);
    }
  };
}
