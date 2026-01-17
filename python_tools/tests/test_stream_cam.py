
import asyncio
import json
import logging
import cv2
import av
import websockets
from aiortc import RTCPeerConnection, RTCSessionDescription, RTCConfiguration, RTCIceServer
from aiortc.mediastreams import VideoStreamTrack

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("VideoStreamer")

class OpenCVTrack(VideoStreamTrack):
    def __init__(self, index=0, inverted=False):
        super().__init__()
        self.cap = cv2.VideoCapture(index)
        if not self.cap.isOpened() and index == 0:
             logger.error("Could not open webcam (index 0). Trying index 1...")
             self.cap = cv2.VideoCapture(1)
        
        self.inverted = inverted
        self.cap.set(cv2.CAP_PROP_FRAME_WIDTH, 640)
        self.cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 480)
        self.cap.set(cv2.CAP_PROP_FPS, 30)

    async def recv(self):
        pts, time_base = await self.next_timestamp()
        
        ret, frame = self.cap.read()
        if not ret:
            # Blank frame on error
            import numpy as np
            frame = np.zeros((480, 640, 3), dtype=np.uint8)
        
        if not self.inverted:            
            frame = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
        
        av_frame = av.VideoFrame.from_ndarray(frame, format="rgb24")
        av_frame.pts = pts
        av_frame.time_base = time_base
        return av_frame

    def stop(self):
        if self.cap.isOpened():
            self.cap.release()
        super().stop()

# We maintain peer connections here.
pcs = set()

async def signaling_handler(websocket):
    logger.info("Client connected")
    
    try:
        async for message in websocket:
            try:
                msg = json.loads(message)
                msg_type = msg.get("type")
                
                # 1. Handle Stream List Request
                if msg_type == "get-video-streams":
                    response = {
                        "type": "video-streams-list",
                        "streams": ["Webcam 1 (Normal)", "Webcam 1 (Inverted)"]
                    }
                    await websocket.send(json.dumps(response))
                    
                elif msg_type == "video-offer":
                    sdp = msg.get("sdp")
                    stream_id = msg.get("streamId")
                    logger.info(f"Received Offer for {stream_id}")
                    
                    pc = RTCPeerConnection(configuration=RTCConfiguration(iceServers=[RTCIceServer(urls=["stun:stun.l.google.com:19302"])]))
                    pcs.add(pc)
                    
                    # Select Track
                    is_inverted = "Inverted" in (stream_id or "")
                    track = OpenCVTrack(index=0, inverted=is_inverted)
                    pc.addTrack(track)
                    
                    @pc.on("iceconnectionstatechange")
                    async def on_ice_change():
                        logger.info(f"ICE State: {pc.iceConnectionState}")
                        if pc.iceConnectionState == "failed":
                            await pc.close()
                            pcs.discard(pc)

                    await pc.setRemoteDescription(RTCSessionDescription(sdp=sdp, type="offer"))
                    
                    answer = await pc.createAnswer()
                    await pc.setLocalDescription(answer)
                    
                    # Respond with specific video-answer type
                    response = {
                        "type": "video-answer",
                        "sdp": pc.localDescription.sdp
                    }
                    await websocket.send(json.dumps(response))
                
                elif msg_type == "video-candidate":
                    # We can ignore candidates or handle them if using trickle ICE. 
                    # aiortc handles candidates via addIceCandidate usually if we want.
                    # For simple local loopback it often works without explicit candidate exchange 
                    # because they are in the SDP or gathered locally.
                    pass
                     
            except json.JSONDecodeError:
                pass
                
    except websockets.exceptions.ConnectionClosed:
        logger.info("Connection closed")
    finally:
         pass

async def main():
    logger.info("Starting Signaling Server on ws://localhost:8770")
    async with websockets.serve(signaling_handler, "0.0.0.0", 8770):
        await asyncio.Future()

if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
