#include <iostream>
#include <thread>
#include <atomic>
#include <vector>
#include <mutex>
#include <unordered_set>
#include <regex>
#include <nlohmann/json.hpp>
#include <rtc/rtc.hpp>
#include <opencv2/opencv.hpp>
#include <wels/codec_api.h>

using json = nlohmann::json;
using namespace std::chrono_literals;

// Logger
void log(const std::string& msg) {
    std::cout << "[CPP_STREAMER] " << msg << std::endl;
}

// OpenH264 Encoder Wrapper
class H264Encoder {
public:
    H264Encoder(int width, int height, float fps) : width_(width), height_(height), fps_(fps) {
        int rv = WelsCreateSVCEncoder(&encoder_);
        if (rv != 0 || !encoder_) {
            throw std::runtime_error("Failed to create OpenH264 encoder");
        }

        SEncParamExt param;
        encoder_->GetDefaultParams(&param);
        
        param.iUsageType = CAMERA_VIDEO_REAL_TIME;
        param.fMaxFrameRate = fps;
        param.iPicWidth = width;
        param.iPicHeight = height;
        param.iTargetBitrate = 500000; // 500 kbps
        param.iRCMode = RC_BITRATE_MODE;
        param.bEnableFrameSkip = false; // Don't skip frames
        
        // Configure Slicing
        param.sSpatialLayers[0].iVideoWidth = width;
        param.sSpatialLayers[0].iVideoHeight = height;
        param.sSpatialLayers[0].fFrameRate = fps;
        param.sSpatialLayers[0].iSpatialBitrate = 500000;
        param.sSpatialLayers[0].uiProfileIdc = PRO_BASELINE; // Force Baseline
        // Revert Slice Mode to allow libdatachannel to handle fragmentation (FU-A)
        // This ensures single NAL unit per frame (usually) or clean AU, so timestamps are consistent.
        // param.sSpatialLayers[0].sSliceArgument.uiSliceMode = SM_SIZELIMITED_SLICE;
        // param.sSpatialLayers[0].sSliceArgument.uiSliceSizeConstraint = 1200; // Bytes 

        rv = encoder_->InitializeExt(&param);
        if (rv != 0) {
            throw std::runtime_error("Failed to initialize OpenH264 encoder");
        }
    }

    ~H264Encoder() {
        if (encoder_) {
            encoder_->Uninitialize();
            WelsDestroySVCEncoder(encoder_);
        }
    }

    // Returns byte vector containing Annex B NALUs
    std::vector<std::byte> encode(const cv::Mat& frame, bool force_idr = false) {
        // Convert BGR to YUV420
        cv::Mat yuv;
        cv::cvtColor(frame, yuv, cv::COLOR_BGR2YUV_I420);

        SFrameBSInfo info;
        memset(&info, 0, sizeof(SFrameBSInfo));
        SSourcePicture pic;
        memset(&pic, 0, sizeof(SSourcePicture));
        pic.iColorFormat = videoFormatI420;
        pic.iPicWidth = width_;
        pic.iPicHeight = height_;
        pic.iStride[0] = width_;
        pic.iStride[1] = width_ / 2;
        pic.iStride[2] = width_ / 2;
        pic.pData[0] = yuv.data;
        pic.pData[1] = pic.pData[0] + width_ * height_;
        pic.pData[2] = pic.pData[1] + (width_ * height_) / 4;
        
        if (force_idr) {
             encoder_->ForceIntraFrame(true);
        }

        int rv = encoder_->EncodeFrame(&pic, &info);
        if (rv != 0) {
            return {};
        }

        if (info.eFrameType == videoFrameTypeSkip) {
            return {};
        }

        // Flatten output NALs
        std::vector<std::byte> result;
        for (int i = 0; i < info.iLayerNum; ++i) {
            const SLayerBSInfo& layer = info.sLayerInfo[i];
            int size = 0;
            for (int j = 0; j < layer.iNalCount; ++j) {
                size += layer.pNalLengthInByte[j];
            }
            if (size > 0) {
                auto old_size = result.size();
                result.resize(old_size + size);
                memcpy(result.data() + old_size, layer.pBsBuf, size);
            }
        }
        return result;
    }

private:
    ISVCEncoder* encoder_ = nullptr;
    int width_;
    int height_;
    float fps_;
};

// Main Application
int main() {
    // Configuration
    const int WIDTH = 640;
    const int HEIGHT = 480;
    const int FPS = 30;
    const int PORT = 8770;

    // --- State ---
    // We maintain a list of active PeerConnections
    struct PeerContext {
        std::shared_ptr<rtc::PeerConnection> pc;
        std::shared_ptr<rtc::Track> track;
        std::shared_ptr<rtc::RtpPacketizationConfig> rtpConfig;
        std::string stream_id;
    };
    
    std::vector<std::shared_ptr<PeerContext>> peers;
    std::mutex peers_mutex;

    // --- Video Capture & Encoding Thread ---
    std::atomic<bool> running{true};
    
    std::thread video_thread([&]() {
        log("Starting Video Capture Thread...");
        try {
            H264Encoder encoder_normal(WIDTH, HEIGHT, FPS);
            H264Encoder encoder_inverted(WIDTH, HEIGHT, FPS);
            
            // dummy frame generation
            int frame_counter = 0;
            cv::Mat frame(HEIGHT, WIDTH, CV_8UC3);
            cv::Mat inverted_frame;
            
            while (running) {
                auto start_time = std::chrono::steady_clock::now();

                // Generate Dummy Frame
                frame = cv::Scalar(50, 50, 50); // Gray background
                std::string text = "Frame: " + std::to_string(frame_counter);
                cv::putText(frame, text, cv::Point(50, 240), cv::FONT_HERSHEY_SIMPLEX, 2.0, cv::Scalar(255, 255, 255), 3);
                
                // Color bar
                int bar_width = 20;
                int x = (frame_counter * 10) % (WIDTH - bar_width);
                cv::rectangle(frame, cv::Rect(x, 100, bar_width, 100), cv::Scalar(0, 255, 0), -1);

                // Prepare Inverted
                cv::bitwise_not(frame, inverted_frame);
                
                // Encode
                bool force_idr = (frame_counter % 30) == 0;
                frame_counter++;

                std::vector<std::byte> data_normal;
                std::vector<std::byte> data_inverted;

                data_normal = encoder_normal.encode(frame, force_idr);
                data_inverted = encoder_inverted.encode(inverted_frame, force_idr);
                
                // RTP Timestamp (90kHz clock)
                // 30 FPS = 3000 ticks per frame
                // static uint32_t rtp_timestamp = 0;
                // rtp_timestamp += 3000;

                // Distribute
                {
                    std::lock_guard<std::mutex> lock(peers_mutex);
                    // Remove closed peers
                    peers.erase(std::remove_if(peers.begin(), peers.end(), 
                        [](const auto& ctx) { return ctx->pc->state() == rtc::PeerConnection::State::Closed; }), 
                        peers.end());

                    for (const auto& ctx : peers) {
                        if (ctx->track && ctx->pc->state() == rtc::PeerConnection::State::Connected) {
                            // Note: try/catch in case send fails
                            try {
                                if (ctx->stream_id.find("Inverted") != std::string::npos) {
                                    if (!data_inverted.empty()) {
                                        ctx->rtpConfig->timestamp += 3000;
                                        ctx->track->send(data_inverted.data(), data_inverted.size());
                                    }
                                } else {
                                    if (!data_normal.empty()) {
                                        ctx->rtpConfig->timestamp += 3000;
                                        ctx->track->send(data_normal.data(), data_normal.size());
                                    }
                                }
                            } catch (...) {
                                // ignore
                            }
                        }
                    }
                }

                auto end_time = std::chrono::steady_clock::now();
                auto elapsed = std::chrono::duration_cast<std::chrono::milliseconds>(end_time - start_time);
                auto sleep_time = std::chrono::milliseconds(1000 / FPS) - elapsed;
                if (sleep_time.count() > 0) {
                    std::this_thread::sleep_for(sleep_time);
                }
            }
        } catch (const std::exception& e) {
            log(std::string("Video Thread Error: ") + e.what());
        }
    });

    // --- WebSocket Signaling Server ---
    rtc::WebSocketServer::Configuration ws_config;
    ws_config.port = PORT;
    
    rtc::WebSocketServer server(ws_config);
    
    server.onClient([&](std::shared_ptr<rtc::WebSocket> ws) {
        log("Client connected");
        
        ws->onMessage([ws, &peers, &peers_mutex](rtc::message_variant message) {
            if (!std::holds_alternative<std::string>(message)) return;
            
            try {
                auto msg = json::parse(std::get<std::string>(message));
                std::string type = msg.value("type", "");

                if (type == "get-video-streams") {
                    json response = {
                        {"type", "video-streams-list"},
                        {"streams", {"Webcam (Normal)", "Webcam (Inverted)"}}
                    };
                    ws->send(response.dump());
                } else if (type == "video-offer") {
                    std::string sdp = msg.value("sdp", "");
                    std::string stream_id = msg.value("streamId", "Webcam (Normal)");
                    
                    log("Received Offer for " + stream_id);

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
                            log("Detected H264 Payload Type: " + std::to_string(payloadType));
                        } else {
                             log("No H264 payload type found in offer, defaulting to 96");
                        }
                        
                        // Extract MID (Simple first match optimization)
                        std::regex mid_regex("a=mid:([^\\r\\n]+)");
                        if (std::regex_search(sdp, match, mid_regex) && match.size() > 1) {
                            mid = match.str(1);
                             log("Detected MID: " + mid);
                        }
                        
                    } catch (...) {
                         log("Error parsing SDP");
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
                        log("PC State: " + std::to_string(static_cast<int>(state)));
                    });

                    pc->onGatheringStateChange([](rtc::PeerConnection::GatheringState state) {
                         log("Gathering State: " + std::to_string(static_cast<int>(state)));
                    });

                    // ICE Candidates (Trickle ICE)
                    pc->onLocalCandidate([ws](const rtc::Candidate& candidate) {
                         json response = {
                             {"type", "video-candidate"},
                             {"candidate", {
                                 {"candidate", std::string(candidate)},
                                 {"sdpMid", candidate.mid()}, 
                                 {"sdpMLineIndex", 0} 
                             }}
                         };
                         ws->send(response.dump());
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
                         
                         log("Generated Answer SDP:\n" + sdp_answer);
                         json response = {
                             {"type", "video-answer"},
                             {"sdp", sdp_answer}
                         };
                         ws->send(response.dump());
                         log("Sent Answer");
                    }

                    
                    // Add to peers
                    {
                        std::lock_guard<std::mutex> lock(peers_mutex);
                        peers.push_back(context);
                    }
                } else if (type == "video-candidate") {
                    // Handle remote candidates
                    /*
                    if (msg.contains("candidate")) {
                         auto c = msg["candidate"];
                         std::string cand = c.value("candidate", "");
                         std::string mid = c.value("sdpMid", "");
                         pc->addRemoteCandidate(rtc::Candidate(cand, mid));
                    }
                    */
                    // Simplified: We don't track the PC for this connection easily here 
                    // without mapping it. Since we are send-only and usually can connect 
                    // via host/stun without remote candidates (if we are public/local), 
                    // we skip this for now. But for robustness we should implement it.
                    // However, to implement it, we need to map ws -> pc.
                    // For now, let's assume one PC per WS for simplicity or just ignore if it works locally.
                }
                
            } catch (const std::exception& e) {
                log(std::string("Signaling Error: ") + e.what());
            }
        });
    });

    log("Server listening on port " + std::to_string(PORT));
    
    // Main thread just waits
    while(running) {
        std::this_thread::sleep_for(1s);
    }
    
    video_thread.join();
    server.stop();
    return 0;
}
