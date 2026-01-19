#pragma once

#include <string>
#include <vector>
#include <memory>
#include <functional>
#include <optional>
#include <mutex>
#include <unordered_map>
#include <opencv2/opencv.hpp>
#include <nlohmann/json.hpp>
#include <rtc/rtc.hpp>

// Forward declarations
class H264Encoder;

class Streamer {
public:
    using SignalCallback = std::function<void(nlohmann::json message)>;

    /**
     * @brief Construct a new Streamer object
     * 
     * @param stream_ids List of stream identifiers (names) that this streamer supports
     * @param width Video width
     * @param height Video height
     * @param fps Video FPS
     */
    Streamer(const std::vector<std::string>& stream_ids, int width, int height, int fps);
    ~Streamer();

    /**
     * @brief Handle a video offer message
     * 
     * @param offer_msg The parsed JSON message containing "sdp" and "streamId"
     * @param callback Callback to send answer/candidates back to the signaler
     */
    void handle_offer(const nlohmann::json& offer_msg, SignalCallback callback);

    /**
     * @brief Send a frame to a specific stream
     * 
     * @param stream_id The stream identifier
     * @param frame The image frame
     * @param timestamp Optional timestamp (90kHz clock). If not provided, it will be generated.
     */
    void send_frame(const std::string& stream_id, const cv::Mat& frame, std::optional<uint32_t> timestamp = std::nullopt);

private:
    struct PeerContext {
        std::shared_ptr<rtc::PeerConnection> pc;
        std::shared_ptr<rtc::Track> track;
        std::shared_ptr<rtc::RtpPacketizationConfig> rtpConfig;
        std::string stream_id;
    };

    int width_;
    int height_;
    int fps_;
    
    // One encoder per stream ID
    std::unordered_map<std::string, std::unique_ptr<H264Encoder>> encoders_;
    
    // Internal timestamp tracking per stream (if manual timestamp is used)
    std::unordered_map<std::string, uint32_t> stream_timestamps_;

    std::vector<std::shared_ptr<PeerContext>> peers_;
    std::mutex peers_mutex_;
};
