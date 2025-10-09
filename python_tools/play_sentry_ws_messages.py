"""Replay previously recorded websocket messages at a configurable rate."""

from __future__ import annotations

import argparse
import asyncio
import contextlib
import pickle
import signal
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, Iterable, List

from websockets.server import WebSocketServerProtocol, serve


@dataclass
class PlaybackMessage:
  dt: float
  is_binary: bool
  payload: bytes | str


@dataclass
class PlaybackRecording:
  meta: Dict[str, Any]
  messages: List[PlaybackMessage]

  @classmethod
  def from_pickle(cls, path: Path) -> "PlaybackRecording":
    with path.open("rb") as handle:
      data = pickle.load(handle)
    meta = data.get("meta", {})
    messages_data: Iterable[Dict[str, Any]] = data.get("messages", [])
    messages = []
    for entry in messages_data:
      payload = entry.get("payload", "")
      is_binary = bool(entry.get("is_binary", False))
      if is_binary and not isinstance(payload, (bytes, bytearray)):
        payload = bytes(payload)
      elif not is_binary and not isinstance(payload, str):
        payload = str(payload)
      messages.append(
        PlaybackMessage(
          dt=float(entry.get("dt", 0.0)),
          is_binary=is_binary,
          payload=payload,
        )
      )
    if not messages:
      raise ValueError(f"Recording {path} does not contain any messages")
    return cls(meta=meta, messages=messages)


class PlaybackServer:
  def __init__(self, recording: PlaybackRecording, rate: float, loop: bool) -> None:
    if rate <= 0:
      raise ValueError("rate must be greater than zero")
    self.recording = recording
    self.rate = rate
    self.loop = loop
    self._clients: set[WebSocketServerProtocol] = set()
    self._stop_event = asyncio.Event()
    self.bound_port: int | None = None

  def stop(self) -> None:
    self._stop_event.set()

  async def handler(self, websocket: WebSocketServerProtocol) -> None:
    self._clients.add(websocket)
    try:
      await websocket.wait_closed()
    finally:
      self._clients.discard(websocket)

  async def broadcast(self, payload: bytes | str) -> None:
    if not self._clients:
      return
    clients = list(self._clients)
    results = await asyncio.gather(
      *(client.send(payload) for client in clients),
      return_exceptions=True,
    )
    for client, result in zip(clients, results):
      if isinstance(result, Exception):
        self._clients.discard(client)

  async def _playback_loop(self) -> None:
    iteration = 0
    while True:
      while not self._clients and not self._stop_event.is_set():
        await asyncio.sleep(0.05)
      if self._stop_event.is_set():
        return
      iteration += 1
      for message in self.recording.messages:
        delay = message.dt / self.rate if message.dt > 0 else 0.0
        if delay > 0:
          try:
            await asyncio.wait_for(self._stop_event.wait(), timeout=delay)
            return
          except asyncio.TimeoutError:
            pass
        await self.broadcast(message.payload)
      if not self.loop:
        break
    print("Playback finished. Waiting for Ctrl+C to exit...")
    self.stop()

  async def start(self, host: str, port: int) -> None:
    async with serve(self.handler, host, port) as server:
      bound_port = port
      sockets = server.sockets
      if sockets:
        bound_port = sockets[0].getsockname()[1]
      self.bound_port = bound_port
      print(
        f"Serving playback on ws://{host}:{bound_port} (messages={len(self.recording.messages)}, rate={self.rate}x, loop={'on' if self.loop else 'off'})"
      )
      playback_task = asyncio.create_task(self._playback_loop())
      try:
        await self._stop_event.wait()
      finally:
        playback_task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
          await playback_task


def parse_args() -> argparse.Namespace:
  parser = argparse.ArgumentParser(description="Replay recorded websocket messages over a websocket server.")
  parser.add_argument("--input", required=True, help="Pickle file created by record_sentry_ws_messages.py")
  parser.add_argument("--host", default="127.0.0.1", help="Host to bind the websocket server")
  parser.add_argument("--port", type=int, default=8765, help="Port to bind the websocket server")
  parser.add_argument("--rate", type=float, default=1.0, help="Playback speed multiplier (e.g. 0.5 for half-speed, 2 for double-speed)")
  parser.add_argument("--loop", action="store_true", help="Replay the recording continuously until interrupted")
  return parser.parse_args()


async def run_server(args: argparse.Namespace) -> None:
  recording_path = Path(args.input).expanduser()
  recording = PlaybackRecording.from_pickle(recording_path)

  server = PlaybackServer(recording, rate=args.rate, loop=args.loop)

  loop = asyncio.get_running_loop()

  def _stop(*_args: object) -> None:
    server.stop()

  for sig in (signal.SIGINT, signal.SIGTERM):
    try:
      loop.add_signal_handler(sig, _stop)
    except NotImplementedError:
      signal.signal(sig, lambda *_args: server.stop())

  await server.start(args.host, args.port)


def main() -> None:
  args = parse_args()
  try:
    asyncio.run(run_server(args))
  except KeyboardInterrupt:
    pass


if __name__ == "__main__":
  main()
