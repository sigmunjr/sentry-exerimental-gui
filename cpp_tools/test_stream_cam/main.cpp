#include <iostream>
#include <thread>
#include <atomic>
#include <vector>
#include <nlohmann/json.hpp>
#include <rtc/rtc.hpp>
#include <opencv2/opencv.hpp>
#include "Streamer.hpp"

using json = nlohmann::json;
using namespace std::chrono_literals;

// Logger
void log(const std::string& msg) {
    std::cout << "[CPP_APP] " << msg << std::endl;
}

int main(int argc, char* argv[]) {
    bool use_webcam = false;
    if (argc > 1) {
        std::string arg = argv[1];
        if (arg == "--webcam") {
            use_webcam = true;
        }
    }
    // Configuration
    const int WIDTH = 640;
    const int HEIGHT = 480;
    const int FPS = 30;
    const int PORT = 8770;

    std::vector<std::string> stream_names = {
        "Webcam (Normal)", 
        "Webcam (Inverted)"
    };

    // Initialize Streamer Library
    Streamer streamer(stream_names, WIDTH, HEIGHT, FPS);

    // --- Video Capture Thread ---
    std::atomic<bool> running{true};
    
    std::thread video_thread([&]() {
        log("Starting Video Capture Thread...");
        try {
            cv::VideoCapture cap;
            if (use_webcam) {
                cap.open(0);
                if (!cap.isOpened()) {
                    log("Failed to open webcam, falling back to dummy.");
                    use_webcam = false;
                } else {
                    cap.set(cv::CAP_PROP_FRAME_WIDTH, WIDTH);
                    cap.set(cv::CAP_PROP_FRAME_HEIGHT, HEIGHT);
                    cap.set(cv::CAP_PROP_FPS, FPS);
                }
            }

            // dummy frame generation
            int frame_counter = 0;
            cv::Mat frame(HEIGHT, WIDTH, CV_8UC3);
            cv::Mat inverted_frame;
            cv::Mat temp_frame;
            
            while (running) {
                auto start_time = std::chrono::steady_clock::now();

                if (use_webcam && cap.isOpened()) {
                    if (cap.read(temp_frame) && !temp_frame.empty()) {
                        cv::resize(temp_frame, frame, cv::Size(WIDTH, HEIGHT));
                    } else {
                        log("Failed to read frame from webcam");
                    }
                } else {
                    // Generate Dummy Frame
                    frame = cv::Scalar(50, 50, 50); // Gray background
                    std::string text = "Frame: " + std::to_string(frame_counter);
                    cv::putText(frame, text, cv::Point(50, 240), cv::FONT_HERSHEY_SIMPLEX, 2.0, cv::Scalar(255, 255, 255), 3);
                    
                    // Color bar
                    int bar_width = 20;
                    int x = (frame_counter * 10) % (WIDTH - bar_width);
                    cv::rectangle(frame, cv::Rect(x, 100, bar_width, 100), cv::Scalar(0, 255, 0), -1);
                }

                // Prepare Inverted
                cv::bitwise_not(frame, inverted_frame);
                
                frame_counter++;

                // Send frames to library (library handles timestamp generation if we omit it)
                // We could pass frame_counter as timestamp if it was 90kHz, but simpler to let library handle it
                streamer.send_frame("Webcam (Normal)", frame);
                streamer.send_frame("Webcam (Inverted)", inverted_frame);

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
        
        ws->onMessage([ws, &streamer, &stream_names](rtc::message_variant message) {
            if (!std::holds_alternative<std::string>(message)) return;
            
            try {
                auto msg = json::parse(std::get<std::string>(message));
                std::string type = msg.value("type", "");

                if (type == "get-video-streams") {
                    json response = {
                        {"type", "video-streams-list"},
                        {"streams", stream_names}
                    };
                    ws->send(response.dump());
                } else if (type == "video-offer") {
                    // Call library
                    streamer.handle_offer(msg, [ws](json reply) {
                        try {
                            if (ws) ws->send(reply.dump());
                        } catch (...) {
                            log("Error sending reply via websocket");
                        }
                    });
                } else if (type == "video-candidate") {
                    // Ignored in this simplified version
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
