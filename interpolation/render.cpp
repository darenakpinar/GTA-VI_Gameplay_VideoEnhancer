// GPU process: libavcodec CUDA surfaces -> LibTorch CUDA -> h264_nvenc.
// FFmpeg and PyTorch share the device primary context. No frame crosses a pipe.
#include "media.hpp"
#include <ATen/cuda/CUDAEvent.h>
#include <algorithm>
#include <cstdlib>
#include <deque>
#include <chrono>
#include <iomanip>
#include <torch/cuda.h>
#include <torch/script.h>
#include <torch/csrc/jit/runtime/graph_executor.h>

using Clock = std::chrono::steady_clock;
using torch::Tensor;
static double elapsed(Clock::time_point start) {
    return std::chrono::duration<double>(Clock::now() - start).count();
}
static void sync_gpu() { torch::cuda::synchronize(0); }
static Tensor plane(AVFrame *f, int n) {
    return torch::from_blob(f->data[n], {int64_t(f->height >> (n != 0)), int64_t(f->width)},
                            {int64_t(f->linesize[n]), 1},
                            torch::TensorOptions().device(torch::kCUDA, 0).dtype(torch::kUInt8));
}
static AVBufferRef *nv12_pool(AVBufferRef *device, int width, int height) {
    auto *pool = av_hwframe_ctx_alloc(device);
    if (!pool)
        throw std::bad_alloc();
    auto *ctx = reinterpret_cast<AVHWFramesContext *>(pool->data);
    ctx->format = AV_PIX_FMT_CUDA;
    ctx->sw_format = AV_PIX_FMT_NV12;
    ctx->width = width;
    ctx->height = height;
    const int rc = av_hwframe_ctx_init(pool);
    if (rc < 0)
        av_buffer_unref(&pool);
    check(rc, "NV12 surface pool");
    return pool;
}
static void upscale_nv12(AVFrame *source, AVFrame *target) {
    // Scale luma and the two chroma channels separately to avoid mixing UV.
    auto y = plane(source, 0).unsqueeze(0).unsqueeze(0).to(torch::kFloat);
    auto luma = at::upsample_bicubic2d(y, {target->height, target->width}, false);
    plane(target, 0).copy_(luma.squeeze().round_().clamp_(0, 255));

    auto uv = plane(source, 1)
                  .reshape({source->height / 2, source->width / 2, 2})
                  .permute({2, 0, 1})
                  .unsqueeze(0)
                  .to(torch::kFloat);
    auto chroma = at::upsample_bicubic2d(uv, {target->height / 2, target->width / 2}, false);
    plane(target, 1).copy_(chroma.squeeze(0).permute({1, 2, 0})
                              .reshape({target->height / 2, target->width})
                              .round_().clamp_(0, 255));
}
// Check both NV12 planes. Two shots can have the same luma and very different colors.
static bool hard_cut(AVFrame *a, AVFrame *b) {
    auto change = [&](int n, int step) {
        auto rows = [&](AVFrame *f) { return plane(f, n).slice(0, 0, f->height, step); };
        auto left = rows(a), right = rows(b);
        if (n == 1) {
            // Keep both chroma channels of each sampled pair.
            left = left.reshape({left.size(0), a->width / 2, 2}).slice(1, 0, a->width / 2, step);
            right = right.reshape({right.size(0), b->width / 2, 2}).slice(1, 0, b->width / 2, step);
        } else {
            left = left.slice(1, 0, a->width, step);
            right = right.slice(1, 0, b->width, step);
        }
        return (left.to(torch::kFloat) - right).abs().mean();
    };
    return ((change(0, 8) > 45) | (change(1, 4) > 40)).item<bool>();
}
struct Color {
    bool full;
    double kr, kb;
    explicit Color(AVFrame *f) : full(f->color_range == AVCOL_RANGE_JPEG) {
        bool sd = f->colorspace == AVCOL_SPC_SMPTE170M || f->colorspace == AVCOL_SPC_BT470BG;
        kr = sd ? .299 : .2126;
        kb = sd ? .114 : .0722;
    }
    Tensor rgb(AVFrame *f) const {
        auto y = (plane(f, 0).to(torch::kFloat) - (full ? 0 : 16)) / (full ? 255 : 219);
        auto uv = (plane(f, 1)
                       .reshape({f->height / 2, f->width / 2, 2})
                       .permute({2, 0, 1})
                       .unsqueeze(0)
                       .to(torch::kFloat) -
                   128) /
                  (full ? 255 : 224);
        uv = at::upsample_bilinear2d(uv, {f->height, f->width}, false).squeeze(0);
        auto r = y + 2 * (1 - kr) * uv[1], b = y + 2 * (1 - kb) * uv[0];
        return torch::stack({r, (y - kr * r - kb * b) / (1 - kr - kb), b})
            .clamp_(0, 1)
            .unsqueeze(0);
    }
    void store(const Tensor &rgb, AVFrame *f) const {
        auto channels = rgb.squeeze(0).to(torch::kFloat);
        auto y = kr * channels[0] + (1 - kr - kb) * channels[1] + kb * channels[2];
        plane(f, 0).copy_((y * (full ? 255 : 219) + (full ? 0 : 16)).round().clamp_(0, 255));
        auto uv =
            torch::stack({(channels[2] - y) / (2 * (1 - kb)), (channels[0] - y) / (2 * (1 - kr))});
        uv = at::avg_pool2d(uv, {2, 2})
                 .permute({1, 2, 0})
                 .contiguous()
                 .reshape({f->height / 2, f->width});
        plane(f, 1).copy_((uv * (full ? 255 : 224) + 128).round().clamp_(0, 255));
    }
};
struct Writer {
    AVFormatContext *mp4 = nullptr;
    AVCodecContext *encoder = nullptr;
    AVStream *stream = nullptr;
    AVBufferRef *pool = nullptr;
    AVBufferRef *midpoint_pool = nullptr;
    bool upscale;
    bool legacy;
    struct Submission {
        Frame source, output;
        at::cuda::CUDAEvent ready;
    };
    std::deque<Submission> submissions;
    int64_t written = 0;
    Writer(const char *path, AVFrame *first, AVRational rate, AVBufferRef *device, int cq,
           int width, int height, bool baseline) : upscale(width != first->width || height != first->height), legacy(baseline) {
        pool = nv12_pool(device, width, height);
        midpoint_pool = upscale ? nv12_pool(device, first->width, first->height) : av_buffer_ref(pool);
        if (!midpoint_pool)
            throw std::bad_alloc();
        check(avformat_alloc_output_context2(&mp4, nullptr, "mp4", path), "MP4 muxer");
        const auto *codec = avcodec_find_encoder_by_name("h264_nvenc");
        if (!codec)
            throw std::runtime_error("NVENC_UNAVAILABLE");
        encoder = avcodec_alloc_context3(codec);
        stream = avformat_new_stream(mp4, nullptr);
        if (!encoder || !stream)
            throw std::bad_alloc();
        encoder->width = width;
        encoder->height = height;
        encoder->sample_aspect_ratio = first->sample_aspect_ratio;
        encoder->color_range = first->color_range;
        encoder->colorspace = first->colorspace;
        encoder->color_primaries = first->color_primaries;
        encoder->color_trc = first->color_trc;
        encoder->chroma_sample_location = first->chroma_location;
        encoder->pix_fmt = AV_PIX_FMT_CUDA;
        encoder->sw_pix_fmt = AV_PIX_FMT_NV12;
        encoder->hw_frames_ctx = av_buffer_ref(pool);
        encoder->time_base = av_inv_q(rate);
        encoder->framerate = rate;
        encoder->max_b_frames = 0;
        encoder->gop_size = 120;
        encoder->flags |= AV_CODEC_FLAG_GLOBAL_HEADER;
        AVDictionary *opts = nullptr;
        av_dict_set(&opts, "preset", "p5", 0);
        av_dict_set(&opts, "rc", "constqp", 0);
        av_dict_set_int(&opts, "qp", cq, 0);
        auto rc = avcodec_open2(encoder, codec, &opts);
        av_dict_free(&opts);
        check(rc, "open NVENC");
        check(avcodec_parameters_from_context(stream->codecpar, encoder), "encoder parameters");
        stream->time_base = encoder->time_base;
        stream->avg_frame_rate = rate;
        check(avio_open(&mp4->pb, path, AVIO_FLAG_WRITE), "open output");
        check(avformat_write_header(mp4, nullptr), "write MP4 header");
    }
    void send(AVFrame *f) {
        if (!f) {
            while (!submissions.empty()) submit_next();
            submit(nullptr);
            return;
        }
        Frame source(av_frame_clone(f));
        if (!source) throw std::bad_alloc();
        Frame output;
        if (upscale) {
            output = frame();
            check(av_hwframe_get_buffer(pool, output.get(), 0), "allocate upscale frame");
            check(av_frame_copy_props(output.get(), f), "copy frame properties");
            upscale_nv12(f, output.get());
        }
        auto *surface = output ? output.get() : source.get();
        surface->pts = written++;
        surface->pict_type = AV_PICTURE_TYPE_NONE;
        if (legacy) {
            if (upscale) sync_gpu();
            submit(surface);
            return;
        }
        // Retain both external allocations until their producer stream finishes.
        submissions.emplace_back();
        auto &entry = submissions.back();
        entry.source = std::move(source);
        entry.output = std::move(output);
        entry.ready.record();
        if (submissions.size() >= 2) submit_next();
    }
    void submit_next() {
        auto &entry = submissions.front();
        entry.ready.synchronize();
        submit(entry.output ? entry.output.get() : entry.source.get());
        submissions.pop_front();
    }
    void submit(AVFrame *f) {
        check(avcodec_send_frame(encoder, f), "NVENC submit");
        AVPacket *packet = av_packet_alloc();
        if (!packet)
            throw std::bad_alloc();
        int rc;
        while ((rc = avcodec_receive_packet(encoder, packet)) >= 0) {
            packet->stream_index = stream->index;
            packet->duration = 1;
            av_packet_rescale_ts(packet, encoder->time_base, stream->time_base);
            check(av_interleaved_write_frame(mp4, packet), "mux video");
        }
        av_packet_free(&packet);
        if (rc != AVERROR(EAGAIN) && rc != AVERROR_EOF)
            check(rc, "NVENC packet");
    }
    ~Writer() {
        avcodec_free_context(&encoder);
        av_buffer_unref(&midpoint_pool);
        av_buffer_unref(&pool);
        if (mp4) {
            avio_closep(&mp4->pb);
            avformat_free_context(mp4);
        }
    }
};
int main(int argc, char **argv) try {
    if (argc < 7 || argc > 9)
        throw std::runtime_error("expected input output package phase frame-count qp [upscale-factor | width height]");
    const int scale = argc == 8 ? std::stoi(argv[7]) : 1;
    if (scale != 1 && scale != 2)
        throw std::runtime_error("UNSUPPORTED_UPSCALE_FACTOR");
    AVBufferRef *gpu = nullptr;
    AVDictionary *opts = nullptr;
    av_dict_set(&opts, "primary_ctx", "1", 0);
    int rc = av_hwdevice_ctx_create(&gpu, AV_HWDEVICE_TYPE_CUDA, "0", opts, 0);
    av_dict_free(&opts);
    check(rc, "CUDA primary context");
    c10::InferenceMode inference;
    at::globalContext().setDeterministicCuDNN(true);
    at::globalContext().setBenchmarkCuDNN(false);
    torch::jit::setGraphExecutorOptimize(std::string(argv[3]).find("trt-fp16") != std::string::npos);
    auto network = torch::jit::load(argv[3], torch::Device(torch::kCUDA, 0));
    network.eval();
    const char *mode = std::getenv("FORGE_RENDER_BATCH");
    const int batch = mode ? std::stoi(mode) : 1;
    if (batch != 0 && batch != 1 && batch != 2 && batch != 4)
        throw std::runtime_error("UNSUPPORTED_RENDER_BATCH");
    Reader reader(argv[1], gpu);
    const int source_width = reader.codec->width, source_height = reader.codec->height;
    const int width = argc == 9 ? std::stoi(argv[7]) : source_width * scale;
    const int height = argc == 9 ? std::stoi(argv[8]) : source_height * scale;
    const bool allowed_source = (source_width == 1280 && source_height == 720) ||
                                (source_width == 1920 && source_height == 1080);
    const bool allowed_target = (width == 2560 && height == 1440) || (width == 3840 && height == 2160);
    if ((scale == 2 && source_width != 1280) ||
        ((width != source_width || height != source_height) && !(allowed_source && allowed_target)))
        throw std::runtime_error("UNSUPPORTED_UPSCALE_GEOMETRY");
    const int phase = std::stoi(argv[4]), expected = std::stoi(argv[5]), qp = std::stoi(argv[6]);
    const auto rate = phase < 0 ? av_mul_q(reader.rate, {2, 1}) : reader.rate;
    std::unique_ptr<Writer> writer;
    Frame prev;
    Tensor prev_rgb;
    int count = 0, cuts = 0;
    double infer_seconds = 0, encode_seconds = 0;
    const auto start = Clock::now();
    struct Pair { Frame original; Tensor left, right; };
    std::vector<Pair> pending;
    int batches = 0;
    auto flush = [&]() {
        if (pending.empty()) return;
        auto t = Clock::now();
        Tensor predictions;
        if (batch > 1 && int(pending.size()) == batch) {
            std::vector<Tensor> left, right;
            for (const auto &pair : pending) {
                left.push_back(pair.left);
                right.push_back(pair.right);
            }
            auto inputs = torch::cat(left);
            predictions = network.forward({inputs, torch::cat(right)}).toTensor();
            if (predictions.sizes() != inputs.sizes())
                throw std::runtime_error("BAD_MODEL_OUTPUT");
            ++batches;
        }
        for (size_t i = 0; i < pending.size(); ++i) {
            auto &pair = pending[i];
            auto prediction = predictions.defined() ? predictions.narrow(0, i, 1)
                : network.forward({pair.left, pair.right}).toTensor();
            if (prediction.sizes() != pair.right.sizes())
                throw std::runtime_error("BAD_MODEL_OUTPUT");
            auto middle = frame();
            check(av_hwframe_get_buffer(writer->midpoint_pool, middle.get(), 0), "allocate midpoint");
            Color(pair.original.get()).store(prediction, middle.get());
            infer_seconds += elapsed(t);
            t = Clock::now();
            writer->send(middle.get());
            writer->send(pair.original.get());
            encode_seconds += elapsed(t);
            t = Clock::now();
        }
        pending.clear();
    };
    reader.read([&](AVFrame *f) {
        int index = count++;
        if (phase >= 0 && index && index % 2 != phase)
            return;
        if (f->format != AV_PIX_FMT_CUDA || !f->hw_frames_ctx ||
            reinterpret_cast<AVHWFramesContext *>(f->hw_frames_ctx->data)->sw_format !=
                AV_PIX_FMT_NV12)
            throw std::runtime_error("NVDEC_NV12_REQUIRED");
        if (!writer)
            writer = std::make_unique<Writer>(argv[2], f, rate, gpu, qp, width, height, batch == 0);
        auto t = Clock::now();
        Color color(f);
        auto current = color.rgb(f);
        const int target = phase < 0 ? index * 2 : index;
        Frame middle;
        if (prev && writer->written + 2 * int(pending.size()) < target) {
            if (hard_cut(prev.get(), f)) {
                infer_seconds += elapsed(t);
                flush();
                t = Clock::now();
                middle.reset(av_frame_clone(prev.get()));
                if (!middle) throw std::bad_alloc();
                ++cuts;
            } else if (batch > 1) {
                Frame original(av_frame_clone(f));
                Frame next(av_frame_clone(f));
                if (!original || !next) throw std::bad_alloc();
                pending.push_back({std::move(original), prev_rgb, current});
                prev = std::move(next);
                prev_rgb = current;
                infer_seconds += elapsed(t);
                if (int(pending.size()) == batch) flush();
                return;
            } else {
                middle = frame();
                check(av_hwframe_get_buffer(writer->midpoint_pool, middle.get(), 0),
                      "allocate midpoint");
                auto prediction = network.forward({prev_rgb, current}).toTensor();
                if (prediction.sizes() != current.sizes())
                    throw std::runtime_error("BAD_MODEL_OUTPUT");
                color.store(prediction, middle.get());
            }
        }
        if (batch == 0) sync_gpu();
        infer_seconds += elapsed(t);
        t = Clock::now();
        if (middle)
            writer->send(middle.get());
        auto original = Frame(av_frame_clone(f));
        if (!original)
            throw std::bad_alloc();
        writer->send(original.get());
        prev = std::move(original);
        prev_rgb = current;
        encode_seconds += elapsed(t);
    });
    flush();
    if (!writer || count != expected)
        throw std::runtime_error("DECODE_COUNT_MISMATCH");
    auto t = Clock::now();
    auto total = phase < 0 ? 2 * count : count;
    while (writer->written < total)
        writer->send(prev.get());
    writer->send(nullptr);
    check(av_write_trailer(writer->mp4), "finish MP4");
    sync_gpu();
    encode_seconds += elapsed(t);
    const auto decode_seconds = std::max(0., elapsed(start) - infer_seconds - encode_seconds);
    std::cout << "{\"output_frames\":" << writer->written << ",\"cut_holds\":" << cuts
              << ",\"full_batches\":" << batches << ",\"inference_seconds\":" << infer_seconds
              << ",\"encode_mux_seconds\":" << encode_seconds
              << ",\"decode_and_overhead_seconds\":" << decode_seconds << "}\n";
    av_buffer_unref(&gpu);
    return 0;
} catch (const std::exception &e) {
    std::cerr << e.what() << '\n';
    return 1;
}
