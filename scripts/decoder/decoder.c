#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <emscripten.h>
#include "libavcodec/avcodec.h"
#include "libavutil/pixdesc.h"

#define API EMSCRIPTEN_KEEPALIVE

static AVCodecContext *context;
static AVFrame *frame;
/** The picture before, which waits until it's known how long it shows. */
static AVFrame *kept;
static AVPacket *packet;

/** The kept picture stays, because the last one is still used after this. */
API void close_decoder(void) {
  avcodec_free_context(&context);
  av_frame_free(&frame);
  av_packet_free(&packet);
}

API int open_decoder(int is_hevc, const uint8_t *settings, int size, int threads) {
  const AVCodec *codec = avcodec_find_decoder(is_hevc ? AV_CODEC_ID_HEVC : AV_CODEC_ID_H264);
  close_decoder();
  av_frame_free(&kept);
  context = avcodec_alloc_context3(codec);
  frame = av_frame_alloc();
  kept = av_frame_alloc();
  packet = av_packet_alloc();
  if (!context || !frame || !kept || !packet) {
    return -1;
  }
  if (size > 0) {
    context->extradata = av_mallocz(size + AV_INPUT_BUFFER_PADDING_SIZE);
    if (!context->extradata) {
      return -1;
    }
    memcpy(context->extradata, settings, size);
    context->extradata_size = size;
  }
  context->thread_count = threads;
  context->thread_type = FF_THREAD_FRAME | FF_THREAD_SLICE;
  return avcodec_open2(context, codec, NULL);
}

/** Without data, the last pictures come out. */
API int send_packet(const uint8_t *data, int size, double microseconds) {
  if (size == 0) {
    return avcodec_send_packet(context, NULL);
  }
  if (av_new_packet(packet, size) < 0) {
    return -1;
  }
  memcpy(packet->data, data, size);
  packet->pts = (int64_t)microseconds;
  const int result = avcodec_send_packet(context, packet);
  av_packet_unref(packet);
  return result;
}

/** 1 for a picture, 0 when it needs more packets, and below that when it's over or broken. */
API int receive_picture(void) {
  const int result = avcodec_receive_frame(context, frame);
  return result == 0 ? 1 : result == AVERROR(EAGAIN) ? 0 : result == AVERROR_EOF ? -1 : -2;
}

API double get_microseconds(void) { return (double)frame->pts; }
API int get_width(void) { return frame->width; }
API int get_height(void) { return frame->height; }

/** Averages blocks of pixels. The rows are added up first, since the processor does eight of those at once. */
static void shrink(const uint8_t *from, int line, int across, int down, int width, int height, int is_deep, float scale, float offset, uint16_t *sums, uint8_t *to) {
  const int full = width * across;
  for (int y = 0; y < height; y++) {
    memset(sums, 0, full * sizeof(uint16_t));
    for (int row = 0; row < down; row++) {
      const uint8_t *start = from + (size_t)(y * down + row) * line;
      if (is_deep) {
        const uint16_t *values = (const uint16_t *)start;
        for (int x = 0; x < full; x++) {
          sums[x] += values[x];
        }
      } else {
        for (int x = 0; x < full; x++) {
          sums[x] += start[x];
        }
      }
    }
    for (int x = 0; x < width; x++) {
      int sum = 0;
      for (int step = 0; step < across; step++) {
        sum += sums[x * across + step];
      }
      const float value = sum * scale + offset;
      to[x] = value < 0 ? 0 : value > 255 ? 255 : (uint8_t)value;
    }
    to += width;
  }
}

/** Writes the picture that many times smaller, as 8-bit 4:2:0 with values from 16 to 235. */
API int write_small(int times, int width, int height, uint8_t *to) {
  const AVPixFmtDescriptor *format = av_pix_fmt_desc_get(frame->format);
  if (!format || !(format->flags & AV_PIX_FMT_FLAG_PLANAR) || (format->flags & AV_PIX_FMT_FLAG_RGB) || format->nb_components < 3) {
    return -1;
  }
  uint16_t *sums = malloc((size_t)width * times * sizeof(uint16_t));
  if (!sums) {
    return -1;
  }
  const int depth = format->comp[0].depth;
  const int is_full = frame->color_range == AVCOL_RANGE_JPEG;
  const float most = is_full ? (float)((1 << depth) - 1) : (float)(1 << (depth - 8));
  const float middle = (float)(1 << (depth - 1));
  for (int plane = 0; plane < 3; plane++) {
    const int across = plane ? times * 2 >> format->log2_chroma_w : times;
    const int down = plane ? times * 2 >> format->log2_chroma_h : times;
    const float size = is_full ? (plane ? 224.0f : 219.0f) : 1.0f;
    const float offset = plane ? 128.5f - middle * size / most : is_full ? 16.5f : 0.5f;
    const int w = plane ? width / 2 : width;
    const int h = plane ? height / 2 : height;
    shrink(frame->data[plane], frame->linesize[plane], across, down, w, h, depth > 8, size / (most * across * down), offset, sums, to);
    to += (size_t)w * h;
  }
  free(sums);
  return 0;
}

API void keep_picture(void) {
  av_frame_unref(kept);
  av_frame_move_ref(kept, frame);
}

static const AVPixFmtDescriptor *get_planes(void) {
  const AVPixFmtDescriptor *format = av_pix_fmt_desc_get(kept->format);
  return format && (format->flags & AV_PIX_FMT_FLAG_PLANAR) && !(format->flags & AV_PIX_FMT_FLAG_RGB) && format->nb_components >= 3 ? format : NULL;
}

/** All of these are about the picture that was kept. */
API int get_kept_width(void) { return kept->width; }
API int get_kept_height(void) { return kept->height; }
API int get_depth(void) { return get_planes() ? get_planes()->comp[0].depth : 0; }
API int is_half_as_wide(void) { return get_planes()->log2_chroma_w; }
API int is_half_as_high(void) { return get_planes()->log2_chroma_h; }
API int is_full_range(void) { return kept->color_range == AVCOL_RANGE_JPEG; }
API int get_matrix(void) { return kept->colorspace; }
API const uint8_t *get_plane(int plane) { return kept->data[plane]; }
API int get_line(int plane) { return kept->linesize[plane]; }

/** Averages blocks of one plane. Averages fall between two values, so they come out 16 times larger to keep that. */
API int write_plane(int plane, int across, int down, int width, int height, uint16_t *to) {
  const int full = width * across;
  const int is_deep = get_depth() > 8;
  const float scale = 16.0f / (across * down);
  uint32_t *sums = malloc((size_t)full * sizeof(uint32_t));
  if (!sums) {
    return -1;
  }
  for (int y = 0; y < height; y++) {
    memset(sums, 0, (size_t)full * sizeof(uint32_t));
    for (int row = 0; row < down; row++) {
      const uint8_t *start = kept->data[plane] + (size_t)(y * down + row) * kept->linesize[plane];
      if (is_deep) {
        const uint16_t *values = (const uint16_t *)start;
        for (int x = 0; x < full; x++) {
          sums[x] += values[x];
        }
      } else {
        for (int x = 0; x < full; x++) {
          sums[x] += start[x];
        }
      }
    }
    if (across == 1) {
      for (int x = 0; x < width; x++) {
        to[x] = (uint16_t)(sums[x] * scale + 0.5f);
      }
    } else if (across == 2) {
      for (int x = 0; x < width; x++) {
        to[x] = (uint16_t)((sums[2 * x] + sums[2 * x + 1]) * scale + 0.5f);
      }
    } else {
      for (int x = 0; x < width; x++) {
        uint32_t sum = 0;
        for (int step = 0; step < across; step++) {
          sum += sums[x * across + step];
        }
        to[x] = (uint16_t)(sum * scale + 0.5f);
      }
    }
    to += width;
  }
  free(sums);
  return 0;
}
