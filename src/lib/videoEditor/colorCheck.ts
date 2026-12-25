import {
  ALL_FORMATS,
  BufferSource,
  BufferTarget,
  CanvasSource,
  Input,
  Mp4OutputFormat,
  Output,
  VideoSampleSink,
  type VideoEncodingConfig,
} from 'mediabunny';

type Rgb = readonly [number, number, number];

/** One green picture, in the colors nearly every video uses. */
const TEST_CONFIG = {
  codec: 'avc1.64101f',
  codedWidth: 1280,
  codedHeight: 720,
  colorSpace: { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false },
} as const;
const TEST_DESCRIPTION = 'AWQQH//hABpnZBAfrLgKALdgLUCAgFAAAAMAEAAAAwPAQAEABmjuAjLIsP34+AA=';
const TEST_PICTURE =
  'AAAA2WWIhAS//u6CvgUrWh8KrpyyhXhc+OqC9NDfFdX+m9QuIxhx5LcAAAMAAAMAAAMAAAMAB4TQt2xyav6DuEgAAAMAAA+wAAlwAA4wACGAAFXAAR8ABFQAE6AAWQACOAAL4ABeAAIgABEAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAA/c=';
const TEST_GREEN: Rgb = [0, 191, 0];
/** The same green when a decoder mixes up the older standard with this one. */
const MIXED_GREEN: Rgb = [15, 223, 5];
const TOLERANCE = 10;
const GIVE_UP_MS = 3_000;

/** Computers where some browsers were found to mix them up. Everything else was right when it was tested. */
const canBeWrong = /^(Linux (x86_64|i686)|Win)/.test(navigator.platform);

const isClose = (color: Rgb, other: Rgb): boolean => color.every((value, index) => Math.abs(value - other[index]) <= TOLERANCE);

const toBytes = (text: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0));

/** The middle of a picture, read the same way the preview draws it. */
const readColor = (frame: VideoFrame): Rgb | null => {
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) {
    return null;
  }
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, frame);
  gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer());
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  const pixel = new Uint8Array(4);
  gl.readPixels(frame.displayWidth >> 1, frame.displayHeight >> 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return [pixel[0], pixel[1], pixel[2]];
};

const decodeTest = (): Promise<Rgb | null> =>
  new Promise((resolve) => {
    const timer = window.setTimeout(() => resolve(null), GIVE_UP_MS);
    const finish = (color: Rgb | null) => {
      window.clearTimeout(timer);
      resolve(color);
    };
    const decoder = new VideoDecoder({
      output: (frame) => {
        finish(readColor(frame));
        frame.close();
      },
      error: () => finish(null),
    });
    decoder.configure({ ...TEST_CONFIG, description: toBytes(TEST_DESCRIPTION) });
    decoder.decode(new EncodedVideoChunk({ type: 'key', timestamp: 0, data: toBytes(TEST_PICTURE) }));
    void decoder
      .flush()
      .catch(() => finish(null))
      .finally(() => decoder.state !== 'closed' && decoder.close());
  });

let isMixedUp = false;
let checking: Promise<boolean> | null = null;

/** Whether this browser shows videos in the wrong colors. It's checked once. */
export const checkColors = (): Promise<boolean> => {
  checking ??= (canBeWrong ? decodeTest() : Promise.resolve(null))
    .then((color) => {
      isMixedUp = color !== null && isClose(color, MIXED_GREEN);
      return isMixedUp;
    })
    .catch(() => false);
  return checking;
};

/** Whether these pictures came out in the wrong colors. */
export const hasMixedColors = (matrix: string | null): boolean => isMixedUp && (matrix === null || matrix === 'bt709' || matrix === 'rgb');

/** Turns mixed up colors into the right ones, column by column. */
export const MIXED_COLOR_FIX = new Float32Array([
  1.0864, 0.09655, -0.01411,
  -0.07235, 0.84505, -0.02769,
  -0.01405, 0.0584, 1.0418,
]);

/** Whether this browser saves a video in other colors than the canvas has. Firefox does. */
export const savesMixedColors = async (config: VideoEncodingConfig): Promise<boolean> => {
  if (!/Firefox\//.test(navigator.userAgent)) {
    return false;
  }
  const canvas = document.createElement('canvas');
  Object.assign(canvas, { width: TEST_CONFIG.codedWidth, height: TEST_CONFIG.codedHeight });
  const context = canvas.getContext('2d');
  if (!context) {
    return false;
  }
  context.fillStyle = `rgb(${TEST_GREEN.join()})`;
  context.fillRect(0, 0, canvas.width, canvas.height);
  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat(), target });
  const pictures = new CanvasSource(canvas, config);
  output.addVideoTrack(pictures);
  try {
    await output.start();
    await pictures.add(0, 1 / 30);
    await output.finalize();
    const input = new Input({ formats: ALL_FORMATS, source: new BufferSource(target.buffer ?? new ArrayBuffer(0)) });
    const track = await input.getPrimaryVideoTrack();
    const sample = track && (await new VideoSampleSink(track).getSample(0));
    const frame = sample?.toVideoFrame();
    const color = frame ? readColor(frame) : null;
    frame?.close();
    sample?.close();
    input.dispose();
    return color !== null && !isClose(color, TEST_GREEN);
  } catch {
    await output.cancel().catch(() => undefined);
    return false;
  }
};
