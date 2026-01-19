cmake_minimum_required(VERSION 3.15)
project(test_stream_cam CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

find_package(LibDataChannel REQUIRED)
find_package(OpenCV REQUIRED)
find_package(openh264 REQUIRED)
find_package(nlohmann_json REQUIRED)

add_executable(test_stream_cam 
    main.cpp 
    Streamer.cpp 
    Streamer.hpp 
    H264Encoder.hpp
)

target_link_libraries(test_stream_cam PRIVATE 
    LibDataChannel::LibDataChannel
    opencv::opencv
    openh264::openh264
    nlohmann_json::nlohmann_json
)
