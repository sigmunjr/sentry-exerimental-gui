
import BaseTool from "./BaseTool.js";

export default class VideoStreamTool extends BaseTool {
  constructor(core) {
    super("Video Stream", core);
    this.pc = null;
    this.ws = null;
    this.stream = null;
  }

  async activate(container) {
    this.element = container;
    this.active = true;
    await this.render(container);
    this.onActivated();

    // Subscribe to signaling messages
    this.unsubAnswer = this.core.connectionManager.subscribe("video-answer", (msg) => this.handleAnswer(msg));
    this.unsubCandidate = this.core.connectionManager.subscribe("video-candidate", (msg) => this.handleCandidate(msg));
    this.unsubList = this.core.connectionManager.subscribe("video-streams-list", (msg) => this.handleStreamList(msg));
    
    // Request stream list
    this.core.connectionManager.send({ type: "get-video-streams" });
  }

  async render(container) {
    container.innerHTML = `
      <div style="padding: 10px; display: flex; flex-direction: column; height: 100%;">
        <div id="video-container" style="flex: 1; background: black; display: flex; align-items: center; justify-content: center; overflow: hidden; position: relative;">
            <div id="video-placeholder" style="color: #666;">Select a stream...</div>
            <video id="remote-video" autoplay playsinline muted style="max-width: 100%; max-height: 100%; display: none;"></video>
            <div id="connection-status" style="position: absolute; top: 10px; left: 10px; color: yellow; text-shadow: 1px 1px 0 #000; display: none;"></div>
        </div>
        <div id="stream-list" style="margin-top: 10px; border-top: 1px solid #444; padding-top: 5px;">
            <strong>Available Streams:</strong>
            <ul id="available-streams" style="list-style: none; padding: 0;">
                <li><em>Loading...</em></li>
            </ul>
        </div>
        <button id="refresh-streams" class="gui-btn" style="margin-top:5px;">Refresh List</button>
      </div>
    `;

    this.videoEl = container.querySelector("#remote-video");
    this.placeholderEl = container.querySelector("#video-placeholder");
    this.statusEl = container.querySelector("#connection-status");
    this.availableStreamsList = container.querySelector("#available-streams");
    this.refreshBtn = container.querySelector("#refresh-streams");

    this.refreshBtn.addEventListener("click", () => {
         this.core.connectionManager.send({ type: "get-video-streams" });
    });

    const style = document.createElement('style');
    style.innerHTML = `
      .gui-btn { background: #444; border: 1px solid #555; color: white; padding: 5px 10px; cursor: pointer; }
      .gui-btn:hover { background: #555; }
      .stream-item { padding: 5px; cursor: pointer; border-bottom: 1px solid #333; }
      .stream-item:hover { background: #333; }
    `;
    container.appendChild(style);
  }

  deactivate() {
    this.stopStream();
    if (this.unsubAnswer) this.unsubAnswer();
    if (this.unsubCandidate) this.unsubCandidate();
    if (this.unsubList) this.unsubList();
    super.deactivate();
  }

  handleStreamList(msg) {
    const list = msg.streams || [];
    this.availableStreamsList.innerHTML = "";
    if (list.length === 0) {
        this.availableStreamsList.innerHTML = "<li>No streams available</li>";
        return;
    }
    list.forEach(streamName => {
        const li = document.createElement("li");
        li.className = "stream-item";
        li.textContent = streamName;
        li.onclick = () => this.requestStream(streamName);
        this.availableStreamsList.appendChild(li);
    });
  }

  async requestStream(streamId) {
    this.updateStatus(`Requesting ${streamId}...`);
    this.stopStream();

    const config = {
        iceServers: [{ urls: "stun:stun.l.google.com:19302" }]
    };
    
    this.pc = new RTCPeerConnection(config);

    this.pc.ontrack = (event) => {
        console.log("Track received", event.streams);
        if (event.streams && event.streams[0]) {
            this.videoEl.srcObject = event.streams[0];
            this.videoEl.style.display = "block";
            this.placeholderEl.style.display = "none";
            this.updateStatus("");
        }
    };

    this.pc.onicecandidate = (event) => {
        if (event.candidate) {
            this.core.connectionManager.send({ type: "video-candidate", candidate: event.candidate });
        }
    };
    
    this.pc.addTransceiver("video", { direction: "recvonly" });

    try {
        const offer = await this.pc.createOffer();
        await this.pc.setLocalDescription(offer);
        this.core.connectionManager.send({ type: "video-offer", sdp: offer.sdp, streamId: streamId });
    } catch (e) {
        console.error("Error creating offer", e);
        this.updateStatus("Error creating offer");
    }
  }

  stopStream() {
    if (this.pc) {
        this.pc.close();
        this.pc = null;
    }
    if (this.videoEl) {
        this.videoEl.srcObject = null;
        this.videoEl.style.display = "none";
    }
    if (this.placeholderEl) this.placeholderEl.style.display = "block";
  }

  async handleAnswer(msg) {
    if (!this.pc) return;
    try {
        await this.pc.setRemoteDescription(new RTCSessionDescription({ type: "answer", sdp: msg.sdp }));
        // Process queued candidates
        while (this.candidateQueue && this.candidateQueue.length > 0) {
            await this.pc.addIceCandidate(this.candidateQueue.shift());
        }
    } catch (e) {
        console.error("Error handling answer", e);
    }
  }

  async handleCandidate(msg) {
    if (!this.pc) return;
    try {
        if (msg.candidate) {
            if (!this.pc.remoteDescription) {
                if (!this.candidateQueue) this.candidateQueue = [];
                this.candidateQueue.push(msg.candidate);
            } else {
                await this.pc.addIceCandidate(msg.candidate);
            }
        }
    } catch (e) {
        console.error("Error handling candidate", e);
    }
  }

  updateStatus(text) {
    if (this.statusEl) {
        this.statusEl.textContent = text;
        this.statusEl.style.display = text ? "block" : "none";
    }
  }

}
