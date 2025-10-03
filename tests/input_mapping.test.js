import {describe, expect, it, vi} from "vitest";
import InputMapping, {Subscribable} from "../src/input_mapping/InputMapping.js";

function createSubscribableHarness() {
  let handler;
  const subscribable = new Subscribable((callback) => {
    handler = callback;
    return () => {
      handler = undefined;
    };
  });

  return {
    subscribable,
    emit: (payload) => {
      if (handler) {
        handler(payload);
      }
    },
  };
}

describe("InputMapping", () => {
  it("invokes the mapped action with transformed payload", () => {
    const mapping = new InputMapping();
    const action = vi.fn();
    mapping.registerAction("test-action", action);
    mapping.overrideMapping("source-event", "test-action");

    const {subscribable, emit} = createSubscribableHarness();
    mapping.registerEvent(
      subscribable,
      "source-event",
      (payload) => payload.value * 2
    );

    emit({value: 21});

    expect(action).toHaveBeenCalledTimes(1);
    expect(action).toHaveBeenCalledWith({
      eventName: "source-event",
      payload: 42,
    });
  });

  it("allows removing events and actions", () => {
    const mapping = new InputMapping();
    const action = vi.fn();
    const removeAction = mapping.registerAction("remove-me", action);
    const {subscribable, emit} = createSubscribableHarness();
    const removeEvent = mapping.registerEvent(subscribable, "remove-me");

    removeEvent();
    removeAction();
    emit("ignored");

    expect(action).not.toHaveBeenCalled();
  });
});
