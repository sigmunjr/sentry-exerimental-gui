import asyncio
import pickle
from pathlib import Path

import pytest
import websockets
from websockets.server import serve

from python_tools.play_sentry_ws_messages import PlaybackRecording, PlaybackServer
from python_tools.record_sentry_ws_messages import Recorder


def test_recorder_captures_messages(monkeypatch):
  messages = ["{\"type\": \"A\"}", "{\"type\": \"B\"}", "{\"type\": \"C\"}"]

  async def run_test():
    async def handler(websocket):
      for payload in messages:
        await websocket.send(payload)
        await asyncio.sleep(0.01)
      await asyncio.sleep(0.05)

    async with serve(handler, "127.0.0.1", 0) as server:
      port = server.sockets[0].getsockname()[1]
      recorder = Recorder(f"ws://127.0.0.1:{port}", limit=len(messages), duration=None)
      monkeypatch.setattr(recorder, "_install_signal_handlers", lambda: None)
      recording = await recorder.record()

    return recording

  recording = asyncio.run(run_test())
  assert len(recording.messages) == len(messages)
  assert recording.messages[0].dt == pytest.approx(0.0, abs=1e-6)
  payloads = [message.payload for message in recording.messages]
  assert payloads == messages
  assert all(message.dt >= 0.0 for message in recording.messages)


def test_playback_server_replays_messages(tmp_path: Path):
  data = {
    "meta": {"url": "ws://example", "started_at": 0.0, "finished_at": 1.0},
    "messages": [
      {"dt": 0.0, "is_binary": False, "payload": "one"},
      {"dt": 0.02, "is_binary": False, "payload": "two"},
      {"dt": 0.02, "is_binary": False, "payload": "three"},
    ],
  }
  recording_path = tmp_path / "recording.pkl"
  with recording_path.open("wb") as handle:
    pickle.dump(data, handle)

  async def run_test() -> list[str]:
    recording = PlaybackRecording.from_pickle(recording_path)
    server = PlaybackServer(recording, rate=50.0, loop=False)

    async def run_server():
      await server.start("127.0.0.1", 0)

    server_task = asyncio.create_task(run_server())
    await asyncio.sleep(0.05)
    assert server.bound_port is not None

    uri = f"ws://127.0.0.1:{server.bound_port}"
    async with websockets.connect(uri) as websocket:
      received = [
        await asyncio.wait_for(websocket.recv(), timeout=1.0)
        for _ in range(len(recording.messages))
      ]

    server.stop()
    await asyncio.wait_for(server_task, timeout=1.0)
    return received

  received_messages = asyncio.run(run_test())
  recording = PlaybackRecording.from_pickle(recording_path)
  expected = [message.payload for message in recording.messages]
  assert received_messages == expected
