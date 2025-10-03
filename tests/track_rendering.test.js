import {describe, expect, it, vi} from "vitest";
import {Cartesian3, JulianDate, SampledPositionProperty} from "cesium";
import TrackRendering from "../src/cesium_layer/TrackRendering.js";

class EntityCollectionStub {
  constructor() {
    this.store = new Map();
  }

  add(entity) {
    this.store.set(entity.id, entity);
    return entity;
  }

  remove(entity) {
    this.store.delete(entity.id);
  }
}

describe("TrackRendering", () => {
  it("transforms platform-frame positions into world coordinates", () => {
    const entities = new EntityCollectionStub();
    const viewer = {entities, clock: {currentTime: JulianDate.fromDate(new Date(0))}};
    const renderer = new TrackRendering(viewer);

    renderer.handlePlatformInfo({
      frame: "E",
      translation: [100, 0, 0],
      rotation: [0, 0, 0, 1],
    });

    const sampleTime = JulianDate.fromDate(new Date(0));
    renderer._getSampleTime = vi.fn(() => sampleTime);

    const summary = renderer.handleTrackerState({
      frame: "platform",
      objects: [
        {
          id: "alpha",
          label: "car",
          pos: [10, 0, 0],
        },
      ],
    });

    const entity = entities.store.get("track-alpha");
    expect(entity).toBeDefined();
    expect(entity.position).toBeInstanceOf(SampledPositionProperty);
    const position = entity.position.getValue(sampleTime);
    expect(position.x).toBeCloseTo(110, 5);
    expect(entity.label.text).toBe("car");
    expect(summary.trackCount).toBe(1);
  });

  it("converts cartographic platform translation to Cartesian3", () => {
    const entities = new EntityCollectionStub();
    const viewer = {entities};
    const renderer = new TrackRendering(viewer);

    const info = renderer.handlePlatformInfo({
      frame: "Cartographic",
      translation: [59.9, 10.75, 120],
      rotation: [0, 0, 0, 1],
    });

    const entity = entities.store.get("platform");
    const expected = Cartesian3.fromDegrees(10.75, 59.9, 120);

    expect(entity).toBeDefined();
    expect(Cartesian3.distance(entity.position, expected)).toBeLessThan(1e-3);
    expect(info?.frame).toBe("Cartographic");
    expect(info?.cartographic?.latitude).toBeCloseTo(59.9);
  });

  it("removes tracks omitted from subsequent updates", () => {
    const entities = new EntityCollectionStub();
    const viewer = {entities};
    const renderer = new TrackRendering(viewer);

    renderer.handlePlatformInfo({
      translation: [0, 0, 0],
      rotation: [0, 0, 0, 1],
    });

    const firstSampleTime = JulianDate.fromDate(new Date(0));
    renderer._getSampleTime = vi.fn(() => firstSampleTime);

    renderer.handleTrackerState({
      frame: "platform",
      objects: [
        {id: "alpha", label: "car", pos: [0, 0, 0]},
        {id: "bravo", label: "uav", pos: [1, 0, 0]},
      ],
    });

    const secondSampleTime = JulianDate.fromDate(new Date(1000));
    renderer._getSampleTime = vi.fn(() => secondSampleTime);

    const summary = renderer.handleTrackerState({frame: "platform", objects: []});
    expect(summary.trackCount).toBe(0);
    expect(entities.store.has("track-alpha")).toBe(false);
    expect(entities.store.has("track-bravo")).toBe(false);
  });
});
