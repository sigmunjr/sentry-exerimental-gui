#pragma once

#include <vector>
#include <cstddef>
#include <opencv2/opencv.hpp>
#include <wels/codec_api.h>
#include <stdexcept>
#include <cstring>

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
