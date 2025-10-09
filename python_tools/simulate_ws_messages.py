"""Simulate websocket messages for the Cesium GUI.

This script exposes a websocket server that periodically broadcasts
PlatformInfo and TrackerState messages. Use it during local development
when the real tracker is unavailable.
"""

from __future__ import annotations

import argparse
import asyncio
import contextlib
import json
import math
import signal
import time
from dataclasses import dataclass
from typing import Iterable, List, Sequence, Tuple

from websockets.server import WebSocketServerProtocol, serve


def quaternion_from_euler(roll: float, pitch: float, yaw: float) -> Tuple[float, float, float, float]:
  """Return quaternion (x, y, z, w) from ZYX Euler angles."""
  cr = math.cos(roll * 0.5)
  sr = math.sin(roll * 0.5)
  cp = math.cos(pitch * 0.5)
  sp = math.sin(pitch * 0.5)
  cy = math.cos(yaw * 0.5)
  sy = math.sin(yaw * 0.5)

  w = cr * cp * cy + sr * sp * sy
  x = sr * cp * cy - cr * sp * sy
  y = cr * sp * cy + sr * cp * sy
  z = cr * cp * sy - sr * sp * cy
  return (x, y, z, w)


def rotate_vector(vector: Sequence[float], quaternion: Sequence[float]) -> Tuple[float, float, float]:
  """Rotate vector by quaternion."""
  vx, vy, vz = vector
  qx, qy, qz, qw = quaternion

  tx = 2.0 * (qy * vz - qz * vy)
  ty = 2.0 * (qz * vx - qx * vz)
  tz = 2.0 * (qx * vy - qy * vx)

  rx = vx + qw * tx + (qy * tz - qz * ty)
  ry = vy + qw * ty + (qz * tx - qx * tz)
  rz = vz + qw * tz + (qx * ty - qy * tx)
  return (rx, ry, rz)


def build_platform_info(
  timestamp: float,
  translation: Sequence[float],
  rotation: Sequence[float],
  frame: str,
) -> dict:
  return {
    "type": "PlatformInfo",
    "timestamp": timestamp,
    "translation": list(translation),
    "rotation": list(rotation),
    "tracker_id": "sentry",
    "frame": frame,
  }


def build_tracker_state(frame: str, objects: Iterable[dict]) -> dict:
  return {
    "type": "TrackerState",
    "frame": frame,
    "objects": list(objects),
  }


def build_camera_pose(
  timestamp: float,
  translation: Sequence[float],
  rotation: Sequence[float],
  frame: str,
  fov: float,
  frame_size: Sequence[float],
) -> dict:
  return {
    "type": "CameraPoseParcel",
    "timestamp": timestamp,
    "translation": list(translation),
    "rotation": list(rotation),
    "frame": frame,
    "fov": fov,
    "frame_size": list(frame_size),
  }


@dataclass
class TrackConfig:
  identifier: str
  label: str
  radius: float
  altitude: float
  angular_rate: float
  phase: float


DEG_PER_RAD = 180.0 / math.pi
RAD_PER_DEG = math.pi / 180.0
WGS84_A = 6378137.0
WGS84_E2 = 6.69437999014e-3
BASE_LAT = 59.975318
BASE_LON = 11.048924
BASE_ALT = 120.0


def cartographic_to_ecef(latitude_deg: float, longitude_deg: float, height: float) -> Tuple[float, float, float]:
  lat = latitude_deg * RAD_PER_DEG
  lon = longitude_deg * RAD_PER_DEG
  sin_lat = math.sin(lat)
  cos_lat = math.cos(lat)
  cos_lon = math.cos(lon)
  sin_lon = math.sin(lon)
  n = WGS84_A / math.sqrt(1 - WGS84_E2 * sin_lat * sin_lat)
  x = (n + height) * cos_lat * cos_lon
  y = (n + height) * cos_lat * sin_lon
  z = (n * (1 - WGS84_E2) + height) * sin_lat
  return (x, y, z)


def meters_to_degrees_lat(meters: float) -> float:
  return (meters / WGS84_A) * DEG_PER_RAD


def meters_to_degrees_lon(meters: float, latitude_deg: float) -> float:
  return (meters / (WGS84_A * math.cos(latitude_deg * RAD_PER_DEG))) * DEG_PER_RAD


class TrackerSimulation:
  def __init__(self, track_count: int = 4, base_radius: float = 150.0) -> None:
    self.track_count = track_count
    self.base_radius = base_radius
    self._start_time = time.time()
    self._elapsed = 0.0
    self._tracks: List[TrackConfig] = []
    self._camera_frame_size = (1280.0, 720.0)

    for index in range(track_count):
      phase = (2 * math.pi / track_count) * index
      config = TrackConfig(
        identifier=f"track-{index + 1}",
        label=["car", "uav", "boat", "person"][index % 4],
        radius=base_radius + 30 * index,
        altitude=40.0 + 5.0 * index,
        angular_rate=0.2 + 0.05 * index,
        phase=phase,
      )
      self._tracks.append(config)

  def platform_pose(self, elapsed: float) -> Tuple[Tuple[float, float, float], Tuple[float, float, float], Tuple[float, float, float, float]]:
    angle = 0.05 * elapsed
    east = 250.0 * math.cos(angle)
    north = 250.0 * math.sin(angle)
    up = 20.0 + 5.0 * math.sin(0.5 * angle)
    latitude = BASE_LAT + meters_to_degrees_lat(north)
    longitude = BASE_LON + meters_to_degrees_lon(east, BASE_LAT)
    height = BASE_ALT + up
    cartographic = (latitude, longitude, height)
    ecef = cartographic_to_ecef(latitude, longitude, height)
    rotation = quaternion_from_euler(0.0, 0.0, angle)
    return cartographic, ecef, rotation

  def tracker_objects(
    self,
    elapsed: float,
    frame: str,
    translation_ecef: Sequence[float],
    rotation: Sequence[float],
  ) -> List[dict]:
    objects = []
    for track in self._tracks:
      angle = track.angular_rate * elapsed + track.phase
      local = (
        track.radius * math.cos(angle),
        track.radius * math.sin(angle),
        track.altitude,
      )
      if frame == "platform":
        pos = local
      else:
        rotated = rotate_vector(local, rotation)
        pos = (
          rotated[0] + translation_ecef[0],
          rotated[1] + translation_ecef[1],
          rotated[2] + translation_ecef[2],
        )
      objects.append({
        "pos": list(pos),
        "id": track.identifier,
        "label": track.label,
      })
    return objects

  def camera_pose(self, elapsed: float) -> dict:
    sweep = 0.4 * math.sin(0.25 * elapsed)
    nod = 0.15 * math.sin(0.2 * elapsed)
    roll = 0.05 * math.sin(0.33 * elapsed)
    fov_deg = 45.0 + 8.0 * math.sin(0.1 * elapsed)
    fov = fov_deg * RAD_PER_DEG
    rotation = quaternion_from_euler(roll, nod, sweep)
    return build_camera_pose(
      time.time(),
      (0.0, 0.0, 0.0),
      rotation,
      "platform",
      fov,
      self._camera_frame_size,
    )

  def step(self, frame: str = "platform", platform_frame: str = "Cartographic") -> Tuple[dict, dict, dict]:
    current_time = time.time()
    self._elapsed = current_time - self._start_time

    cartographic, ecef, rotation = self.platform_pose(self._elapsed)
    if platform_frame == "Cartographic":
      platform_translation = cartographic
    else:
      platform_translation = ecef

    objects = self.tracker_objects(self._elapsed, frame, ecef, rotation)
    camera_pose = self.camera_pose(self._elapsed)

    platform_info = build_platform_info(current_time, platform_translation, rotation, platform_frame)
    tracker_state = build_tracker_state(frame, objects)
    return platform_info, tracker_state, camera_pose


class BroadcastServer:
  def __init__(
    self,
    simulation: TrackerSimulation,
    frame: str,
    platform_frame: str,
    update_rate_hz: float,
  ) -> None:
    self.simulation = simulation
    self.frame = frame
    self.platform_frame = platform_frame
    self.update_rate_hz = update_rate_hz
    self._clients: set[WebSocketServerProtocol] = set()

  async def handler(self, websocket: WebSocketServerProtocol) -> None:
    self._clients.add(websocket)
    try:
      await websocket.wait_closed()
    finally:
      self._clients.discard(websocket)

  async def start(self) -> None:
    period = 1.0 / max(self.update_rate_hz, 1e-6)
    try:
      while True:
        await asyncio.sleep(period)
        platform_info, tracker_state, camera_pose = self.simulation.step(
          frame=self.frame,
          platform_frame=self.platform_frame,
        )
        await self.broadcast(platform_info)
        await self.broadcast(tracker_state)
        await self.broadcast(camera_pose)
    except asyncio.CancelledError:
      raise

  async def broadcast(self, message: dict) -> None:
    if not self._clients:
      return
    data = json.dumps(message)
    clients = list(self._clients)
    results = await asyncio.gather(*(client.send(data) for client in clients), return_exceptions=True)
    for client, result in zip(clients, results):
      if isinstance(result, Exception):
        self._clients.discard(client)


async def run_server(host: str, port: int, frame: str, platform_frame: str, rate: float) -> None:
  simulation = TrackerSimulation()
  broadcaster = BroadcastServer(
    simulation,
    frame=frame,
    platform_frame=platform_frame,
    update_rate_hz=rate,
  )

  print(
    "Starting simulator on ws://{host}:{port} "
    "(track-frame={frame}, platform-frame={platform_frame}, rate={rate}Hz)".format(
      host=host,
      port=port,
      frame=frame,
      platform_frame=platform_frame,
      rate=rate,
    )
  )

  async with serve(broadcaster.handler, host, port):
    broadcast_task = asyncio.create_task(broadcaster.start())

    stop_event = asyncio.Event()

    def stop(*_: object) -> None:
      stop_event.set()

    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
      loop.add_signal_handler(sig, stop)

    await stop_event.wait()
    broadcast_task.cancel()
    with contextlib.suppress(asyncio.CancelledError):
      await broadcast_task


def parse_args() -> argparse.Namespace:
  parser = argparse.ArgumentParser(description="Simulate tracker websocket messages")
  parser.add_argument("--host", default="127.0.0.1", help="Host for websocket server")
  parser.add_argument("--port", type=int, default=8765, help="Port for websocket server")
  parser.add_argument("--frame", choices=["platform", "E"], default="platform", help="Reference frame for track positions")
  parser.add_argument(
    "--tracks-ecef",
    action="store_true",
    help="Emit TrackerState messages with frame='E' (ECEF coordinates). Overrides --frame when set.",
  )
  parser.add_argument(
    "--platform-frame",
    choices=["Cartographic", "E"],
    default="Cartographic",
    help="Reference frame for platform translation values",
  )
  parser.add_argument("--rate", type=float, default=20.0, help="Broadcast rate in Hz")
  args = parser.parse_args()
  if getattr(args, "tracks_ecef", False):
    args.frame = "E"
  return args


def main() -> None:
  args = parse_args()
  try:
    asyncio.run(
      run_server(
        args.host,
        args.port,
        args.frame,
        args.platform_frame,
        args.rate,
      )
    )
  except KeyboardInterrupt:
    pass


if __name__ == "__main__":
  main()
