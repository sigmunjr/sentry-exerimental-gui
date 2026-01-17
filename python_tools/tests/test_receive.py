
import asyncio
import json
import logging
import time
import websockets
from aiortc import RTCPeerConnection, RTCSessionDescription, RTCConfiguration, RTCIceServer, RTCIceCandidate

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("VideoReceiver")

async def run_receiver():
    uri = "ws://localhost:8770"
    logger.info(f"Connecting to {uri}")
    
    async with websockets.connect(uri) as websocket:
        # Request stream list
        await websocket.send(json.dumps({"type": "get-video-streams"}))
        
        while True:
            msg_str = await websocket.recv()
            msg = json.loads(msg_str)
            
            if msg["type"] == "video-streams-list":
                print("Streams:", msg["streams"])
                stream_id = msg["streams"][0]
                print(f"Requesting {stream_id}")
                
                pc = RTCPeerConnection()
                
                @pc.on("track")
                def on_track(track):
                    print(f"Track received: {track.kind}")
                    
                    @track.on("ended")
                    async def on_ended():
                        print("Track ended")
                        
                    async def consume():
                        frame_count = 0
                        start_time = time.time()
                        last_log = start_time
                        prev_pts = None
                        
                        while True:
                            try:
                                frame = await track.recv()
                                frame_count += 1
                                
                                if prev_pts is None:
                                    prev_pts = frame.pts
                                else:
                                    diff = frame.pts - prev_pts
                                    print(f"Frame {frame_count} PTS: {frame.pts} Diff: {diff}")
                                    prev_pts = frame.pts

                                now = time.time()
                                if now - last_log >= 1.0:
                                    fps = frame_count / (now - start_time)
                                    print(f"Received frame {frame_count} (Avg FPS: {fps:.2f}) pts={frame.pts}")
                                    last_log = now
                            except Exception as e:
                                print(f"Error receiving frame: {e}")
                                break
                    
                    asyncio.ensure_future(consume())

                pc.addTransceiver("video", direction="recvonly")
                offer = await pc.createOffer()
                await pc.setLocalDescription(offer)
                
                await websocket.send(json.dumps({
                    "type": "video-offer",
                    "sdp": pc.localDescription.sdp,
                    "streamId": stream_id
                }))
                
            elif msg["type"] == "video-answer":
                print("Received Answer")
                await pc.setRemoteDescription(RTCSessionDescription(sdp=msg["sdp"], type="answer"))
            
            elif msg["type"] == "video-candidate":
                c = msg["candidate"]
                print(f"Adding candidate: {c['candidate']}")
                try:
                    from aiortc.sdp import candidate_from_sdp
                    candidate = candidate_from_sdp(c["candidate"])
                    candidate.sdpMid = c["sdpMid"]
                    candidate.sdpMLineIndex = c["sdpMLineIndex"]
                    await pc.addIceCandidate(candidate)
                except Exception as e:
                    print(f"Error adding candidate: {e}")

if __name__ == "__main__":
    asyncio.run(run_receiver())
