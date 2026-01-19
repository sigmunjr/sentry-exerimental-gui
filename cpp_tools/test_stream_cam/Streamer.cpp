#include "Streamer.hpp"
#include "H264Encoder.hpp"
#include <iostream>
#include <regex>

void log_lib(const std::string& msg) {
    std::cout << "[STREAMER_LIB] " << msg << std::endl;
}

Streamer::Streamer(const std::vector<std::string>& stream_ids, int width, int height, int fps)
    : width_(width), height_(height), fps_(fps) {
    
    for (const auto& id : stream_ids) {
        encoders_[id] = std::make_unique<H264Encoder>(width, height, fps);
        stream_timestamps_[id] = 0;
    }
}

Streamer::~Streamer() {
    std::lock_guard<std::mutex> lock(peers_mutex_);
    peers_.clear();
}

void Streamer::handle_offer(const nlohmann::json& msg, SignalCallback callback) {
    std::string sdp = msg.value("sdp", "");
    std::string stream_id = msg.value("streamId", "");
    
    if (encoders_.find(stream_id) == encoders_.end()) {
        log_lib("Received offer for unknown stream: " + stream_id);
        return;
    }

    log_lib("Received Offer for " + stream_id);

    // Create PC
    rtc::Configuration config;
    config.iceServers.emplace_back("stun:stun.l.google.com:19302");
    
    auto pc = std::make_shared<rtc::PeerConnection>(config);
    auto context = std::make_shared<PeerContext>();
    context->pc = pc;
    context->stream_id = stream_id;
    
    // Parse Payload Type and MID for H264 from SDP Offer
    int payloadType = 96; // Default
    std::string mid = "0"; // Default MID
    
    try {
        // Extract Payload Type
        std::regex pt_regex("a=rtpmap:(\\d+) H264/90000");
        std::smatch match;
        if (std::regex_search(sdp, match, pt_regex) && match.size() > 1) {
            payloadType = std::stoi(match.str(1));
            log_lib("Detected H264 Payload Type: " + std::to_string(payloadType));
        } else {
             log_lib("No H264 payload type found in offer, defaulting to 96");
        }
        
        // Extract MID (Simple first match optimization)
        std::regex mid_regex("a=mid:([^\\r\\n]+)");
        if (std::regex_search(sdp, match, mid_regex) && match.size() > 1) {
            mid = match.str(1);
             log_lib("Detected MID: " + mid);
        }
        
    } catch (...) {
         log_lib("Error parsing SDP");
    }

    // Create Video Track
    // IMPORTANT: Use the same MID as the offer to ensure we answer the existing m-line
    auto videoDesc = rtc::Description::Video(mid);
    videoDesc.addH264Codec(payloadType); 
    videoDesc.setDirection(rtc::Description::Direction::SendOnly); // We send
    
    auto track = pc->addTrack(videoDesc);
    // H264 Packetizer setup
    auto rtpConfig = std::make_shared<rtc::RtpPacketizationConfig>(1, "video", payloadType, 90000, 0);
    context->rtpConfig = rtpConfig;
    auto packetizer = std::make_shared<rtc::H264RtpPacketizer>(
        rtc::H264RtpPacketizer::Separator::StartSequence,
        rtpConfig,
        1200 // Max Fragment Size
    );
    track->setMediaHandler(packetizer);
    context->track = track;

    // Monitoring
    pc->onStateChange([](rtc::PeerConnection::State state) {
        log_lib("PC State: " + std::to_string(static_cast<int>(state)));
    });

    pc->onGatheringStateChange([](rtc::PeerConnection::GatheringState state) {
         log_lib("Gathering State: " + std::to_string(static_cast<int>(state)));
    });

    // ICE Candidates (Trickle ICE)
    pc->onLocalCandidate([callback](const rtc::Candidate& candidate) {
         nlohmann::json response = {
             {"type", "video-candidate"},
             {"candidate", {
                 {"candidate", std::string(candidate)},
                 {"sdpMid", candidate.mid()}, 
                 {"sdpMLineIndex", 0} 
             }}
         };
         callback(response);
    });
    
    // Set Remote Description
    // Now that we have the track with the CORRECT MID, we set the remote description.
    // This allows libdatachannel to match our local track to the remote offer.
    pc->setRemoteDescription(rtc::Description(sdp, "offer"));

    // Generate Answer
    pc->setLocalDescription();
    
    if (auto desc = pc->localDescription()) {
         std::string sdp_answer = std::string(*desc);
         
         // Workaround: libdatachannel might produce 'actpass' in answer, which chrome rejects.
         // We force 'active' (assuming browser is 'actpass' or 'passive').
         // Simple string replacement:
         size_t pos = sdp_answer.find("a=setup:actpass");
         if (pos != std::string::npos) {
             sdp_answer.replace(pos, 15, "a=setup:active");
         }
         
         log_lib("Generated Answer SDP");
         nlohmann::json response = {
             {"type", "video-answer"},
             {"sdp", sdp_answer}
         };
         callback(response);
    }

    // Add to peers
    {
        std::lock_guard<std::mutex> lock(peers_mutex_);
        peers_.push_back(context);
    }
}

void Streamer::send_frame(const std::string& stream_id, const cv::Mat& frame, std::optional<uint32_t> timestamp) {
    if (encoders_.find(stream_id) == encoders_.end()) {
        return;
    }

    // Determine timestamp
    uint32_t ts;
    if (timestamp.has_value()) {
        ts = timestamp.value();
    } else {
        // Generate timestamp based on FPS (90kHz clock)
        // 30 FPS = 3000 ticks
        uint32_t ticks_per_frame = 90000 / fps_; 
        stream_timestamps_[stream_id] += ticks_per_frame;
        ts = stream_timestamps_[stream_id];
    }
    
    // Forcing IDR periodically? Let's say every FPS frames (1 sec)
    // Actually we don't have frame count here straightforwardly without state.
    // Let's rely on timestamp diff or just random.
    // Or we could track frame count per stream.
    // For now, let's just force IDR every 3000ms ?? No.
    // Let's assume the encoder handles internal logic or we just pass false.
    // The previous main.cpp did: (frame_counter % 30) == 0.
    // We can infer frame count from timestamp if we started at 0?
    // Let's just pass false for now, or maybe true if ts % (90000) == 0 (every second)
    bool force_idr = false;
    // Simple heuristic: every ~1s (90000 ticks)
    if (ts % 90000 < (90000 / fps_)) {
        force_idr = true;
    }

    auto encoded_data = encoders_[stream_id]->encode(frame, force_idr);
    
    if (encoded_data.empty()) return;

    // Distribute
    std::lock_guard<std::mutex> lock(peers_mutex_);
    
    // Remove closed peers
    peers_.erase(std::remove_if(peers_.begin(), peers_.end(), 
        [](const auto& ctx) { return ctx->pc->state() == rtc::PeerConnection::State::Closed; }), 
        peers_.end());

    for (const auto& ctx : peers_) {
        if (ctx->stream_id == stream_id && ctx->track && ctx->pc->state() == rtc::PeerConnection::State::Connected) {
            try {
                // Update timestamp in RTP config
                // NOTE: libdatachannel's RtpPacketizationConfig is shared?
                // Wait, in handle_offer we created a new rtpConfig for each peer.
                // So updating it is safe per peer.
                // BUT, if we have multiple peers watching the same stream, they might be at different times?
                // No, RTP streaming usually sends the same RTP stream to all subscribers.
                // The timestamp should be the CAPTURE timestamp.
                // So we set it to 'ts'.
                
                // IMPORTANT: The previous fix was relative increment += 3000.
                // `ctx->rtpConfig->timestamp` starts at random or 0.
                // If we set it absolutely, we might jump?
                // libdatachannel documentation/header implies manually setting timestamp.
                // If we have manual timestamp provided by user, we should set it.
                // But different peers might have started at different times?
                // Actually RTP timestamp is specific to the RTP stream.
                // If we construct `ctx->rtpConfig` per peer, each peer has its own RTP stream state.
                // If we want to sync them or just send live video, we should just set the timestamp derived from capture.
                // However, previously we did += 3000. 
                // If I use absolute `ts` here, I need to make sure it's monotonic.
                // The `ts` generated above IS monotonic (accumulated).
                
                // One issue: if a new peer connects, its rtpConfig->timestamp is initialized to 0 (default).
                // If we suddenly send a packet with timestamp 3,000,000, is that okay?
                // Yes, RTP allows jumps or random start.
                
                ctx->rtpConfig->timestamp = ts;
                ctx->track->send(encoded_data.data(), encoded_data.size());
            } catch (...) {
                // ignore
            }
        }
    }
}
