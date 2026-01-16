export default class SimulatorRendering {
  constructor(core, options = {}) {
     this.core = core;
  }
  
  init() {
      // Subscribe to SimulatorInit
      // Note: original code returned an object but didn't do anything with it?
      // "handleSimulatorInitMessage" returns {scenarios: ...}
      // Presumably we want to dispatch this to the app or store it?
      this.core.connectionManager.subscribe("SimulatorInit", (msg) => {
          const result = this.handleSimulatorInitMessage(msg);
          // Dispatch event so UI can pick it up
          if (result) {
             this.core.appEvents.dispatchEvent(new CustomEvent("simulator-init", {detail: result}));
          }
      });
  }

  handleSimulatorInitMessage(message) {
    if (!message || !Array.isArray(message.scenarios)) {
      return null;
    }
    return {
      scenarios: message?.scenarios || [],
    };
  }


  // Need to resolve RWS init position - make it so general that it can resolve any platform?
  // The RWS resolving can instead be done by the TrackRendering class

  // Create a parameter object populating it with the configurable parameters with min,max values

  // Create a scenario object populating it with the available scenarios to simulate
  // In a later iteration, it can be possible upload scenario files

  // Return the object with parameters and scenario files
  // Add lat/lon of rws in this message as well
  // Display the start position?

  // In simulator manager, have a button that sends a message to connections - resend simulator init?

  // Need some target selector rendering where the init target selection parameters are sent
}