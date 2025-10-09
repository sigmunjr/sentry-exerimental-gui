import math
import sys
from python_tools.simulate_ws_messages import (
  TrackerSimulation,
  build_platform_info,
  build_tracker_state,
  quaternion_from_euler,
  rotate_vector,
  parse_args,
)


def test_quaternion_rotation_right_angle():
  quaternion = quaternion_from_euler(0.0, 0.0, math.pi / 2)
  rotated = rotate_vector((1.0, 0.0, 0.0), quaternion)
  assert math.isclose(rotated[0], 0.0, abs_tol=1e-6)
  assert math.isclose(rotated[1], 1.0, abs_tol=1e-6)
  assert math.isclose(rotated[2], 0.0, abs_tol=1e-6)


def test_build_helpers_preserve_structure():
  platform = build_platform_info(123.0, (1, 2, 3), (0, 0, 0, 1), "E")
  assert platform["type"] == "PlatformInfo"
  assert platform["translation"] == [1, 2, 3]
  assert platform["rotation"] == [0, 0, 0, 1]
  assert platform["frame"] == "E"

  tracker = build_tracker_state("platform", [{"pos": [0, 0, 0], "id": "a", "label": "car"}])
  assert tracker["type"] == "TrackerState"
  assert tracker["frame"] == "platform"
  assert tracker["objects"][0]["label"] == "car"


def test_tracker_simulation_step_generates_tracks():
  simulation = TrackerSimulation(track_count=3)
  platform_info, tracker_state, camera_pose = simulation.step(frame="platform")

  assert platform_info["type"] == "PlatformInfo"
  assert platform_info["frame"] == "Cartographic"
  assert tracker_state["type"] == "TrackerState"
  assert tracker_state["frame"] == "platform"
  assert len(tracker_state["objects"]) == 3

  assert camera_pose["type"] == "CameraPoseParcel"

  ids = {obj["id"] for obj in tracker_state["objects"]}
  assert len(ids) == 3


def test_tracker_simulation_supports_e_frame():
  simulation = TrackerSimulation(track_count=1)
  _, platform_frame, _ = simulation.step(frame="platform", platform_frame="Cartographic")
  _, earth_frame, _ = simulation.step(frame="E", platform_frame="Cartographic")

  pos_platform = platform_frame["objects"][0]["pos"]
  pos_earth = earth_frame["objects"][0]["pos"]

  assert pos_platform != pos_earth


def test_platform_info_e_frame_translation():
  simulation = TrackerSimulation(track_count=1)
  platform_info, _, _ = simulation.step(frame="E", platform_frame="E")

  assert platform_info["frame"] == "E"
  assert len(platform_info["translation"]) == 3
  assert all(isinstance(value, float) for value in platform_info["translation"])


def test_tracks_ecef_flag_sets_frame(monkeypatch):
  monkeypatch.setattr(sys, "argv", ["simulate_ws_messages.py", "--tracks-ecef"])
  args = parse_args()
  assert args.frame == "E"
