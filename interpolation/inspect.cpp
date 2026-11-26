#include "media.hpp"
#include <algorithm>

#ifdef FORGE_CUDA
bool cuda_identical(uint8_t *const *, const int *, uint8_t *const *, const int *, int, int);
#endif

static bool identical(const AVFrame *a, const AVFrame *b) {
#ifdef FORGE_CUDA
    if (a->format == AV_PIX_FMT_CUDA)
        return cuda_identical(a->data, a->linesize, b->data, b->linesize, a->width, a->height);
#endif
    for (int plane = 0; plane < 3; ++plane) {
        const int width = a->width >> (plane != 0);
        const int height = a->height >> (plane != 0);
        for (int y = 0; y < height; ++y)
            if (std::memcmp(a->data[plane] + y * a->linesize[plane],
                            b->data[plane] + y * b->linesize[plane], width))
                return false;
    }
    return true;
}

int main(int argc, char **argv) try {
    AVBufferRef *device = nullptr;
    bool gpu = false, reference = false;
    if (argc < 2)
        throw std::runtime_error("expected [--cuda] [--reference] MP4");
    for (int i = 1; i < argc - 1; ++i) {
        if (std::string(argv[i]) == "--cuda")
            gpu = true;
        else if (std::string(argv[i]) == "--reference")
            reference = true;
        else
            throw std::runtime_error("unknown inspect option");
    }
    if (gpu) {
#ifdef FORGE_CUDA
        AVDictionary *opts = nullptr;
        av_dict_set(&opts, "primary_ctx", "1", 0);
        int rc = av_hwdevice_ctx_create(&device, AV_HWDEVICE_TYPE_CUDA, "0", opts, 0);
        av_dict_free(&opts);
        check(rc, "CUDA device");
#else
        throw std::runtime_error("CUDA_UNAVAILABLE");
#endif
    }
    Reader reader(argv[argc - 1], device);
    const bool paired = av_q2d(reader.rate) > 40;
    int count = 0, changed[2]{}, equal[2]{};
    int64_t origin = 0, last = 0;
    Frame previous;
    reader.read([&](AVFrame *f) {
#ifdef AV_FRAME_FLAG_INTERLACED
        if (f->flags & AV_FRAME_FLAG_INTERLACED)
            throw std::runtime_error("UNSUPPORTED_INTERLACED");
#else
        if (f->interlaced_frame)
            throw std::runtime_error("UNSUPPORTED_INTERLACED");
#endif
        if (f->color_trc == AVCOL_TRC_SMPTE2084 || f->color_trc == AVCOL_TRC_ARIB_STD_B67 ||
            av_frame_get_side_data(f, AV_FRAME_DATA_MASTERING_DISPLAY_METADATA))
            throw std::runtime_error("UNSUPPORTED_HDR");
        bool nv12 = device && f->hw_frames_ctx && f->format == AV_PIX_FMT_CUDA &&
                    reinterpret_cast<AVHWFramesContext *>(f->hw_frames_ctx->data)->sw_format ==
                        AV_PIX_FMT_NV12;
        if (!nv12 && f->format != AV_PIX_FMT_YUV420P && f->format != AV_PIX_FMT_YUVJ420P)
            throw std::runtime_error("UNSUPPORTED_PIXEL_FORMAT");
        if (f->width != reader.video->codecpar->width ||
            f->height != reader.video->codecpar->height)
            throw std::runtime_error("VARIABLE_GEOMETRY");
        if (f->colorspace != AVCOL_SPC_BT709 && f->colorspace != AVCOL_SPC_UNSPECIFIED &&
            f->colorspace != AVCOL_SPC_SMPTE170M && f->colorspace != AVCOL_SPC_BT470BG)
            throw std::runtime_error("UNSUPPORTED_COLOR_MATRIX");
        if (previous &&
            (previous->colorspace != f->colorspace || previous->color_range != f->color_range ||
             previous->color_trc != f->color_trc ||
             previous->color_primaries != f->color_primaries))
            throw std::runtime_error("VARIABLE_COLOR");
        const auto pts = f->best_effort_timestamp;
        if (pts == AV_NOPTS_VALUE)
            throw std::runtime_error("MISSING_PTS");
        if (!count)
            origin = pts;
        const auto expected = av_rescale_q(count, av_inv_q(reader.rate), reader.video->time_base);
        auto tolerance = std::min<int64_t>(
            1, av_rescale_q(1, av_inv_q(reader.rate), reader.video->time_base) / 4);
        if ((count && pts <= last) || std::abs(pts - origin - expected) > tolerance)
            throw std::runtime_error("VARIABLE_FRAME_RATE");
        if (previous && paired) {
            int parity = (count - 1) % 2;
            (identical(previous.get(), f) ? equal[parity] : changed[parity])++;
        }
        previous.reset(av_frame_clone(f));
        if (!previous)
            throw std::bad_alloc();
        last = pts;
        if (++count > std::round(300 * av_q2d(reader.rate)))
            throw std::runtime_error("DURATION_LIMIT");
    });
    if (!count)
        throw std::runtime_error("EMPTY_VIDEO");
    int phase = -1;
    if (reference) {
        if (!paired || !changed[0] || !changed[1])
            throw std::runtime_error("NEED_NATIVE_60_REFERENCE");
    } else if (paired) {
        if (changed[0] && changed[1])
            throw std::runtime_error(equal[0] || equal[1] ? "MIXED_CADENCE" : "GENUINE_60");
        if (std::max(changed[0], changed[1]) < 2)
            throw std::runtime_error("UNCERTAIN_CADENCE");
        phase = changed[0] ? 1 : 0;
    }
    std::cout << "{\"frames\":" << count << ",\"phase\":" << phase
              << ",\"rate_num\":" << reader.rate.num << ",\"rate_den\":" << reader.rate.den
              << ",\"width\":" << previous->width << ",\"height\":" << previous->height
              << ",\"first_pts\":" << origin << ",\"last_pts\":" << last
              << ",\"tb_num\":" << reader.video->time_base.num
              << ",\"tb_den\":" << reader.video->time_base.den << "}\n";
    av_buffer_unref(&device);
    return 0;
} catch (const std::exception &e) {
    std::cerr << e.what() << '\n';
    return 1;
}
