#pragma once
extern "C" {
#include <libavcodec/avcodec.h>
#include <libavformat/avformat.h>
#include <libavutil/hwcontext.h>
#include <libavutil/imgutils.h>
}
#include <cmath>
#include <cstring>
#include <iostream>
#include <memory>
#include <stdexcept>
#include <string>
#include <vector>

inline void check(int rc, const char *op) {
    if (rc < 0) {
        char message[AV_ERROR_MAX_STRING_SIZE]{};
        av_strerror(rc, message, sizeof(message));
        throw std::runtime_error(std::string(op) + ": " + message);
    }
}
struct FrameDelete {
    void operator()(AVFrame *p) const { av_frame_free(&p); }
};
using Frame = std::unique_ptr<AVFrame, FrameDelete>;
inline Frame frame() {
    Frame p(av_frame_alloc());
    if (!p)
        throw std::bad_alloc();
    return p;
}
inline AVPixelFormat cuda_format(AVCodecContext *, const AVPixelFormat *formats) {
    for (; *formats != AV_PIX_FMT_NONE; ++formats)
        if (*formats == AV_PIX_FMT_CUDA)
            return *formats;
    return AV_PIX_FMT_NONE;
}

// One instance lives in a single-attempt subprocess. Decode in presentation order.
struct Reader {
    AVFormatContext *input = nullptr;
    AVCodecContext *codec = nullptr;
    AVStream *video = nullptr;
    int index;
    AVRational rate;
    Reader(const char *path, AVBufferRef *device = nullptr) {
        AVDictionary *options = nullptr;
        av_dict_set(&options, "protocol_whitelist", "file", 0);
        auto rc = avformat_open_input(&input, path, av_find_input_format("mov"), &options);
        av_dict_free(&options);
        check(rc, "open MP4");
        check(avformat_find_stream_info(input, nullptr), "probe MP4");
        index = av_find_best_stream(input, AVMEDIA_TYPE_VIDEO, -1, -1, nullptr, 0);
        check(index, "find video");
        video = input->streams[index];
        auto *par = video->codecpar;
        if (par->codec_id != AV_CODEC_ID_H264 && par->codec_id != AV_CODEC_ID_HEVC)
            throw std::runtime_error("UNSUPPORTED_CODEC");
        const auto w = par->width, h = par->height;
        if (!((w == 1280 && h == 720) || (w == 1920 && h == 1080) || (w == 2560 && h == 1440) ||
              (w == 3840 && h == 2160)))
            throw std::runtime_error("UNSUPPORTED_GEOMETRY");
        rate = av_guess_frame_rate(input, video, nullptr);
        if (av_cmp_q(rate, {30, 1}) && av_cmp_q(rate, {30000, 1001}) && av_cmp_q(rate, {60, 1}) &&
            av_cmp_q(rate, {60000, 1001}))
            throw std::runtime_error("UNSUPPORTED_RATE");
        const auto *decoder = avcodec_find_decoder(par->codec_id);
        if (!decoder)
            throw std::runtime_error("DECODER_UNAVAILABLE");
        codec = avcodec_alloc_context3(decoder);
        if (!codec)
            throw std::bad_alloc();
        check(avcodec_parameters_to_context(codec, par), "decoder parameters");
        codec->pkt_timebase = video->time_base;
        if (device) {
            codec->hw_device_ctx = av_buffer_ref(device);
            codec->get_format = cuda_format;
            codec->extra_hw_frames = 8;
        }
        check(avcodec_open2(codec, decoder, nullptr), "decoder");
    }
    ~Reader() {
        avcodec_free_context(&codec);
        avformat_close_input(&input);
    }
    template <class Callback> void read(Callback visit) {
        AVPacket *packet = av_packet_alloc();
        if (!packet)
            throw std::bad_alloc();
        auto decoded = frame();
        auto drain = [&]() {
            int rc;
            while ((rc = avcodec_receive_frame(codec, decoded.get())) >= 0) {
                visit(decoded.get());
                av_frame_unref(decoded.get());
            }
            if (rc != AVERROR_EOF && rc != AVERROR(EAGAIN))
                check(rc, "decode frame");
        };
        int rc;
        while ((rc = av_read_frame(input, packet)) >= 0) {
            if (packet->stream_index == index) {
                check(avcodec_send_packet(codec, packet), "submit packet");
                drain();
            }
            av_packet_unref(packet);
        }
        av_packet_free(&packet);
        if (rc != AVERROR_EOF)
            check(rc, "read packet");
        check(avcodec_send_packet(codec, nullptr), "flush decoder");
        drain();
    }
};
