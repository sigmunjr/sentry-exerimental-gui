"""Record websocket messages to a pickle file for later playback.

The recorder connects to the configured websocket URL, captures every
incoming message, and stores both the absolute timestamp and the delta time
since the previous message. This allows the playback tool to reproduce the
original cadence of the stream.
"""

from __future__ import annotations

import argparse
import asyncio
import pickle
import signal
import time
from dataclasses import dataclass
from pathlib import Path
from typing import List

import websockets


@dataclass
class RecordedMessage:
  timestamp: float
  dt: float
  is_binary: bool
  payload: bytes | str


@dataclass
class Recording:
  url: str
  started_at: float
  finished_at: float
  messages: List[RecordedMessage]

  def to_pickle(self) -> bytes:
    return pickle.dumps(
      {
        "meta": {
          "url": self.url,
          "started_at": self.started_at,
          "finished_at": self.finished_at,
          "message_count": len(self.messages),
          "duration": self.finished_at - self.started_at,
        },
        "messages": [
          {
            "timestamp": message.timestamp,
            "dt": message.dt,
            "is_binary": message.is_binary,
            "payload": message.payload,
          }
          for message in self.messages
        ],
      }
    )


class Recorder:
  def __init__(self, url: str, limit: int | None, duration: float | None) -> None:
    self.url = url
    self.limit = limit
    self.duration = duration
    self._stop = asyncio.Event()
    self._messages: List[RecordedMessage] = []
    self._started_at = 0.0

  def _install_signal_handlers(self) -> None:
    loop = asyncio.get_running_loop()

    def _stop_recording() -> None:
      self._stop.set()

    for sig in (signal.SIGINT, signal.SIGTERM):
      try:
        loop.add_signal_handler(sig, _stop_recording)
      except NotImplementedError:
        # Fallback for platforms that do not support signal handlers in asyncio
        signal.signal(sig, lambda *_args: self._stop.set())

  async def record(self) -> Recording:
    self._install_signal_handlers()
    self._started_at = time.time()
    absolute_start = time.perf_counter()
    last_mark = absolute_start

    async with websockets.connect(self.url) as websocket:
      print(f"Connected to {self.url}. Recording... Press Ctrl+C to stop.")
      while not self._stop.is_set():
        if self.duration is not None and (time.perf_counter() - absolute_start) >= self.duration:
          break
        if self.limit is not None and len(self._messages) >= self.limit:
          break
        try:
          message = await asyncio.wait_for(websocket.recv(), timeout=0.1)
        except asyncio.TimeoutError:
          continue
        except websockets.ConnectionClosed:
          print("Connection closed by server.")
          break

        now = time.perf_counter()
        timestamp = self._started_at + (now - absolute_start)
        dt = 0.0 if not self._messages else now - last_mark
        last_mark = now

        is_binary = isinstance(message, (bytes, bytearray))
        payload: bytes | str
        if is_binary:
          payload = bytes(message)
        else:
          payload = str(message)

        self._messages.append(
          RecordedMessage(
            timestamp=timestamp,
            dt=dt,
            is_binary=is_binary,
            payload=payload,
          )
        )

        if len(self._messages) % 50 == 0:
          print(f"Recorded {len(self._messages)} messages...")

    finished_at = time.time()
    print(f"Recording complete. Captured {len(self._messages)} messages in {finished_at - self._started_at:.2f}s.")
    return Recording(
      url=self.url,
      started_at=self._started_at,
      finished_at=finished_at,
      messages=self._messages,
    )


def ensure_output_path(path: Path) -> Path:
  if not path.parent.exists():
    path.parent.mkdir(parents=True, exist_ok=True)
  return path


def write_recording(path: Path, recording: Recording) -> None:
  ensure_output_path(path)
  data = recording.to_pickle()
  with path.open("wb") as handle:
    handle.write(data)
  print(f"Saved recording to {path}")


def parse_args() -> argparse.Namespace:
  parser = argparse.ArgumentParser(description="Record websocket messages to a pickle file.")
  parser.add_argument("--url", default="ws://localhost:8765", help="Websocket URL to connect to")
  parser.add_argument("--output", default="recordings/sentry_ws_recording.pkl", help="Output pickle file path")
  parser.add_argument("--limit", type=int, default=None, help="Maximum number of messages to capture")
  parser.add_argument("--duration", type=float, default=None, help="Maximum recording duration in seconds")
  return parser.parse_args()


def main() -> None:
  args = parse_args()
  output_path = Path(args.output).expanduser()
  recorder = Recorder(args.url, args.limit, args.duration)

  try:
    recording = asyncio.run(recorder.record())
  except KeyboardInterrupt:
    # asyncio loop already stopped recording via signal handler
    recording = Recording(
      url=args.url,
      started_at=recorder._started_at,
      finished_at=time.time(),
      messages=recorder._messages,
    )

  write_recording(output_path, recording)


if __name__ == "__main__":
  main()
