import type { VideoSample } from 'mediabunny';
import { hasMixedColors, MIXED_COLOR_FIX } from './colorCheck';
import { createCompositor, type Compositor, type SceneItem } from './compositor';
import { createDeepContext, getRange, type Range } from './preciseColor';
import type { Planes, SoftPicture } from './softDecoder';
import type { StripCell } from './strips';
import type { Clip } from './types';

const VERTEX = `#version 300 es
in vec2 corner;
uniform vec2 size;
uniform int turn;
uniform bool isCopy;
uniform vec4 part;
out vec2 place;
void main() {
  place = corner;
  if (turn == 90) { place = vec2(corner.y, 1.0 - corner.x); }
  if (turn == 180) { place = 1.0 - corner; }
  if (turn == 270) { place = vec2(1.0 - corner.y, corner.x); }
  // Copies are stored upside down
  if (isCopy) { place.y = 1.0 - place.y; }
  place = part.xy + place * part.zw;
  gl_Position = vec4((corner * 2.0 - 1.0) * size * vec2(1.0, -1.0), 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec2 place;
uniform sampler2D picture;
uniform bool isNarrow;
uniform bool isMixed;
uniform mat3 mixedFix;
uniform int range;
out vec4 color;
const vec3 LIGHT = vec3(0.2126, 0.7152, 0.0722);
const mat3 TO_WIDE = mat3(0.6274039, 0.0690973, 0.0163914, 0.3292830, 0.9195404, 0.0880133, 0.0433131, 0.0113623, 0.8955953);
vec3 toLight(vec3 rgb) {
  vec3 size = abs(rgb);
  return sign(rgb) * mix(pow((size + 0.055) / 1.055, vec3(2.4)), size / 12.92, lessThanEqual(size, vec3(0.04045)));
}
vec3 fromLight(vec3 rgb) {
  vec3 size = abs(rgb);
  return sign(rgb) * mix(1.055 * pow(size, vec3(1.0 / 2.4)) - 0.055, size * 12.92, lessThanEqual(size, vec3(0.0031308)));
}
/** Takes back what the browser did, so these are the numbers the camera wrote. */
vec3 undo(vec3 rgb) {
  vec3 wide = TO_WIDE * toLight(rgb);
  if (range == 1) { wide = fromLight(wide); }
  float bright = dot(wide, LIGHT);
  // Browsers divide by 256 where it should be 255
  vec3 codes = vec3(64.0 + 876.0 * bright, 512.0 + 896.0 * (wide.b - bright) / 1.8556, 512.0 + 896.0 * (wide.r - bright) / 1.5748) * (256.0 / 255.0);
  vec3 parts = range == 1 ? (codes - vec3(0.0, 512.0, 512.0)) / 1023.0 : (codes - vec3(64.0, 512.0, 512.0)) / vec3(876.0, 896.0, 896.0);
  return clamp(vec3(parts.x + 1.5748 * parts.z, parts.x - 0.1873243 * parts.y - 0.4681243 * parts.z, parts.x + 1.8556 * parts.y), 0.0, 1.0);
}
void main() {
  vec3 rgb = texture(picture, place).rgb;
  if (range > 0) { rgb = undo(rgb); }
  if (isMixed) { rgb = clamp(mixedFix * rgb, 0.0, 1.0); }
  if (isNarrow) {
    // From 0 to 255 into 16 to 235, where color itself has a little more room than brightness
    float light = dot(rgb, LIGHT);
    rgb = (16.0 + 219.0 * light + 224.0 * (rgb - light)) / 255.0;
  }
  color = vec4(rgb, 1.0);
}`;

const PLANES_VERTEX = `#version 300 es
void main() {
  gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4.0 - 1.0, 0.0, 1.0);
}`;

/** Turns the numbers a camera wrote into red, green and blue, without the browser in between. */
const PLANES_FRAGMENT = `#version 300 es
precision highp float;
precision highp usampler2D;
uniform usampler2D light;
uniform usampler2D blue;
uniform usampler2D red;
uniform vec4 spot;
uniform vec3 none;
uniform vec3 reach;
uniform vec2 weights;
out vec4 color;
/** Integers can't be mixed by the graphics chip, so this does it. */
float read(usampler2D plane, vec2 at) {
  ivec2 last = textureSize(plane, 0) - 1;
  vec2 low = floor(at);
  vec2 part = at - low;
  ivec2 a = clamp(ivec2(low), ivec2(0), last);
  ivec2 b = min(a + 1, last);
  float top = mix(float(texelFetch(plane, a, 0).r), float(texelFetch(plane, ivec2(b.x, a.y), 0).r), part.x);
  if (part.y == 0.0) { return top; }
  return mix(top, mix(float(texelFetch(plane, ivec2(a.x, b.y), 0).r), float(texelFetch(plane, b, 0).r), part.x), part.y);
}
void main() {
  vec2 pixel = floor(gl_FragCoord.xy);
  vec2 at = pixel * spot.xy + spot.zw;
  vec3 parts = vec3(float(texelFetch(light, ivec2(pixel), 0).r), read(blue, at), read(red, at));
  parts = (parts - none) / reach;
  float r = parts.x + 2.0 * (1.0 - weights.x) * parts.z;
  float b = parts.x + 2.0 * (1.0 - weights.y) * parts.y;
  color = vec4(clamp(vec3(r, (parts.x - weights.x * r - weights.y * b) / (1.0 - weights.x - weights.y), b), 0.0, 1.0), 1.0);
}`;

const createProgram = (gl: WebGL2RenderingContext): WebGLProgram => {
  const program = gl.createProgram();
  [
    { type: gl.VERTEX_SHADER, source: VERTEX },
    { type: gl.FRAGMENT_SHADER, source: FRAGMENT },
  ].forEach(({ type, source }) => {
    const shader = gl.createShader(type);
    if (!shader) {
      return;
    }
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  });
  // Where the drawing of layers expects it too
  gl.bindAttribLocation(program, 0, 'corner');
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
    throw new Error(gl.getProgramInfoLog(program) ?? 'The video preview could not start.');
  }
  return program;
};

interface PlaneMixer {
  /** Leaves the picture as the texture to draw with. */
  mix: (planes: Planes) => void;
}

/** Turns brightness and color planes into a usual picture on the graphics chip, with ten bits. */
const createPlaneMixer = (gl: WebGL2RenderingContext): PlaneMixer => {
  const program = gl.createProgram();
  [
    { type: gl.VERTEX_SHADER, text: PLANES_VERTEX },
    { type: gl.FRAGMENT_SHADER, text: PLANES_FRAGMENT },
  ].forEach(({ type, text }) => {
    const shader = gl.createShader(type);
    if (shader) {
      gl.shaderSource(shader, text);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
  });
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
    throw new Error(gl.getProgramInfoLog(program) ?? 'The colors could not be mixed.');
  }
  const at = (name: string) => gl.getUniformLocation(program, name);
  const createTexture = (filter: number): WebGLTexture => {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T].forEach((key) => gl.texParameteri(gl.TEXTURE_2D, key, gl.CLAMP_TO_EDGE));
    [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER].forEach((key) => gl.texParameteri(gl.TEXTURE_2D, key, filter));
    return texture;
  };
  const inputs = ['light', 'blue', 'red'].map((name, index) => ({ name, unit: PLANES_UNIT + index, texture: createTexture(gl.NEAREST), width: 0, height: 0 }));
  const result = { texture: createTexture(gl.LINEAR), width: 0, height: 0 };
  const framebuffer = gl.createFramebuffer();

  return {
    mix: ({ data, width, height, color, depth, scale, isFullRange, matrix }) => {
      const before: WebGLProgram | null = gl.getParameter(gl.CURRENT_PROGRAM);
      gl.useProgram(program);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 2);
      let place = 0;
      inputs.forEach((input, index) => {
        const [w, h] = index === 0 ? [width, height] : [color.width, color.height];
        gl.activeTexture(gl.TEXTURE0 + input.unit);
        gl.bindTexture(gl.TEXTURE_2D, input.texture);
        const values = new Uint16Array(data, place, w * h);
        if (input.width === w && input.height === h) {
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RED_INTEGER, gl.UNSIGNED_SHORT, values);
        } else {
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16UI, w, h, 0, gl.RED_INTEGER, gl.UNSIGNED_SHORT, values);
          Object.assign(input, { width: w, height: h });
        }
        gl.uniform1i(at(input.name), input.unit);
        place += values.byteLength;
      });
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, result.texture);
      if (result.width !== width || result.height !== height) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB10_A2, width, height, 0, gl.RGBA, gl.UNSIGNED_INT_2_10_10_10_REV, null);
        Object.assign(result, { width, height });
      }
      const middle = 2 ** (depth - 1) * scale;
      const step = 2 ** (depth - 8) * scale;
      const most = (2 ** depth - 1) * scale;
      gl.uniform4f(at('spot'), ...color.step, ...color.start);
      gl.uniform3f(at('none'), isFullRange ? 0 : 16 * step, middle, middle);
      gl.uniform3f(at('reach'), ...((isFullRange ? [most, most, most] : [219 * step, 224 * step, 224 * step]) as [number, number, number]));
      gl.uniform2f(at('weights'), ...getWeights(matrix));
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, result.texture, 0);
      gl.viewport(0, 0, width, height);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.useProgram(before);
    },
  };
};

/** A picture kept on the graphics chip, small enough for the preview. */
export interface PictureCopy {
  texture: WebGLTexture;
  width: number;
  height: number;
  /** Seconds into the file. */
  timestamp: number;
  /** Keeps ten bits, for log. */
  isDeep?: boolean;
}

export type Picture = VideoSample | SoftPicture;

/** How much red and blue weigh in the brightness, by the number files have for it. Without one, it's BT.709. */
const getWeights = (matrix: number): [number, number] => (matrix === 9 || matrix === 10 ? [0.2627, 0.0593] : matrix === 5 || matrix === 6 ? [0.299, 0.114] : [0.2126, 0.0722]);

export interface Painter {
  paint: (sample: Picture, fit: Clip['fit']) => void;
  /** Copies a picture, so the original can go back to the decoder. Phones stop decoding when too many are kept. */
  copy: (sample: Picture, longestSide?: number, hasRightColors?: boolean, zoom?: number) => PictureCopy;
  paintCopy: (copy: PictureCopy, fit: Clip['fit']) => void;
  /** Puts several pictures of one moment together, and gives their places back. */
  mix: (parts: { copy: PictureCopy; weight: number }[]) => PictureCopy | null;
  release: (copy: PictureCopy) => void;
  /** Draws one of the timeline's small pictures, which are always ready. */
  paintCell: (cell: StripCell, fit: Clip['fit']) => void;
  /** Draws several pictures at once, with looks, titles and everything else. */
  compose: (items: SceneItem[], light: number, seed: number) => void;
  /** Gets that ready, which takes a moment the first time. */
  prepareScene: () => void;
  /** Puts a photo or a title on the graphics chip. */
  load: (picture: TexImageSource, width: number, height: number) => PictureCopy;
  /** For pictures that were loaded, which aren't used again for something else. */
  forget: (copy: PictureCopy) => void;
  /** Whether a picture is still there. Phones can take the graphics chip away. */
  holds: (copy: PictureCopy) => boolean;
  getSize: () => { width: number; height: number };
  clear: () => void;
  /** Gives the graphics chip back, since pages can only use it a few times at once. */
  dispose: () => void;
}

/** After the ones that looks and LUTs use. */
const PLANES_UNIT = 4;
/** Shrinking by more than this skips pixels, unless smaller versions are made first. */
const MAX_SHRINK = 2.05;
const MAX_SPARES = 12;

/**
 * Draws video on a canvas with the graphics chip. Fine drawing is slower, for the finished video.
 * Narrow is for browsers that would save the wrong range of colors.
 */
export const createPainter = (canvas: HTMLCanvasElement | OffscreenCanvas, isFine = false, isNarrow = false): Painter => {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, preserveDrawingBuffer: true });
  if (!gl) {
    throw new Error('This browser does not support WebGL2, which the editor needs.');
  }
  let size: WebGLUniformLocation | null = null;
  let turn: WebGLUniformLocation | null = null;
  let isCopy: WebGLUniformLocation | null = null;
  let narrow: WebGLUniformLocation | null = null;
  let part: WebGLUniformLocation | null = null;
  let isMixed: WebGLUniformLocation | null = null;
  let range: WebGLUniformLocation | null = null;
  /** Where log pictures go first, because it's the only place that keeps all of their detail. */
  let deep: OffscreenCanvasRenderingContext2D | null = null;
  let strip: { bitmap: ImageBitmap; texture: WebGLTexture } | null = null;
  let source: WebGLTexture | null = null;
  let framebuffer: WebGLFramebuffer | null = null;
  /** Only made for pictures from our own decoder. */
  let mixer: PlaneMixer | null = null;
  /** Used again instead of making new ones for every picture. */
  let spares: PictureCopy[] = [];
  /** Only made when something needs it. */
  let compositor: Compositor | null = null;

  const createTexture = (): WebGLTexture => {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T].forEach((key) => gl.texParameteri(gl.TEXTURE_2D, key, gl.CLAMP_TO_EDGE));
    [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER].forEach((key) => gl.texParameteri(gl.TEXTURE_2D, key, gl.LINEAR));
    return texture;
  };

  const prepare = () => {
    const program = createProgram(gl);
    gl.useProgram(program);
    size = gl.getUniformLocation(program, 'size');
    turn = gl.getUniformLocation(program, 'turn');
    isCopy = gl.getUniformLocation(program, 'isCopy');
    part = gl.getUniformLocation(program, 'part');
    gl.uniform4f(part, 0, 0, 1, 1);
    narrow = gl.getUniformLocation(program, 'isNarrow');
    gl.uniform1i(narrow, isNarrow ? 1 : 0);
    isMixed = gl.getUniformLocation(program, 'isMixed');
    range = gl.getUniformLocation(program, 'range');
    gl.uniformMatrix3fv(gl.getUniformLocation(program, 'mixedFix'), false, MIXED_COLOR_FIX);
    strip = null;
    compositor = null;

    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    const corner = gl.getAttribLocation(program, 'corner');
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);

    source = createTexture();
    framebuffer = gl.createFramebuffer();
    mixer = null;
    spares = [];
  };
  prepare();
  // Phones take the graphics chip away from pages in the background
  canvas.addEventListener('webglcontextlost', (event) => event.preventDefault());
  canvas.addEventListener('webglcontextrestored', prepare);

  const clear = () => {
    gl.viewport(0, 0, canvas.width, canvas.height);
    const black = isNarrow ? 16 / 255 : 0;
    gl.clearColor(black, black, black, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
  };

  /** The scale is for pictures that will be drawn smaller, so there's less to move around. */
  const upload = (sample: VideoSample, isMixedUp: boolean, filmed: Range | null, scale = 1) => {
    const frame = sample.toVideoFrame();
    gl.bindTexture(gl.TEXTURE_2D, source);
    gl.uniform1i(range, filmed === null ? 0 : filmed === 'full' ? 1 : 2);
    const width = Math.max(1, Math.round(frame.displayWidth * scale));
    const height = Math.max(1, Math.round(frame.displayHeight * scale));
    if (filmed && (deep?.canvas.width !== width || deep.canvas.height !== height)) {
      deep = createDeepContext(width, height);
    }
    if (filmed && deep) {
      deep.drawImage(frame, 0, 0, width, height);
      gl.getExtension('EXT_color_buffer_float');
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, deep.canvas);
    } else if (isMixedUp) {
      // Mixed up colors go below zero, and usual textures would cut that off before it's put right
      gl.getExtension('EXT_color_buffer_float');
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, frame);
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, frame);
    }
    frame.close();
  };

  /** Filling makes the short side reach the edges, and fitting the long one. */
  const drawIn = (width: number, height: number, fit: Clip['fit']) => {
    const ratio = width / height / (canvas.width / canvas.height);
    if (ratio > 1 === (fit === 'fill')) {
      gl.uniform2f(size, ratio, 1);
    } else {
      gl.uniform2f(size, 1, 1 / ratio);
    }
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };

  const uploadPlanes = ({ planes }: SoftPicture) => {
    mixer ??= createPlaneMixer(gl);
    mixer.mix(planes);
    gl.uniform1i(range, 0);
  };

  const paint: Painter['paint'] = (sample, fit) => {
    clear();
    const isSoft = 'planes' in sample;
    const isMixedUp = !isSoft && hasMixedColors(sample.colorSpace.matrix);
    if (isSoft) {
      uploadPlanes(sample);
      gl.viewport(0, 0, canvas.width, canvas.height);
    } else {
      upload(sample, isMixedUp, getRange(sample));
    }
    const shrink = Math.min(sample.displayWidth / canvas.width, sample.displayHeight / canvas.height);
    const isShrunk = isFine && shrink > MAX_SHRINK;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, isShrunk ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    if (isShrunk) {
      gl.generateMipmap(gl.TEXTURE_2D);
    }
    gl.uniform1i(turn, sample.rotation);
    gl.uniform1i(isCopy, 0);
    gl.uniform1i(isMixed, isMixedUp ? 1 : 0);
    drawIn(sample.displayWidth, sample.displayHeight, fit);
    gl.uniform1i(isMixed, 0);
    gl.uniform1i(range, 0);
  };

  const copy: Painter['copy'] = (sample, longestSide = Infinity, hasRightColors = false, zoom = 1) => {
    // Large enough to cover the canvas, and never larger than the original
    const scale = Math.min(
      1,
      longestSide / Math.max(sample.displayWidth, sample.displayHeight),
      Math.max(canvas.width / sample.displayWidth, canvas.height / sample.displayHeight) * zoom,
    );
    const width = Math.max(1, Math.round(sample.displayWidth * scale));
    const height = Math.max(1, Math.round(sample.displayHeight * scale));
    const isSoft = 'planes' in sample;
    const filmed = isSoft ? null : getRange(sample);
    const isDeep = isSoft || filmed !== null;
    const spareIndex = spares.findIndex((spare) => spare.width === width && spare.height === height && (spare.isDeep ?? false) === isDeep);
    const [spare] = spareIndex < 0 ? [] : spares.splice(spareIndex, 1);
    const texture = spare?.texture ?? createTexture();
    if (!spare && isDeep) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB10_A2, width, height, 0, gl.RGBA, gl.UNSIGNED_INT_2_10_10_10_REV, null);
    } else if (!spare) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    }
    const isMixedUp = !isSoft && !hasRightColors && hasMixedColors(sample.colorSpace.matrix);
    if (isSoft) {
      uploadPlanes(sample);
    } else {
      upload(sample, isMixedUp, filmed, isFine ? 1 : scale);
    }
    const isShrunk = isFine && 1 / scale > MAX_SHRINK;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, isShrunk ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    if (isShrunk) {
      gl.generateMipmap(gl.TEXTURE_2D);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.viewport(0, 0, width, height);
    gl.uniform2f(size, 1, 1);
    gl.uniform1i(turn, sample.rotation);
    gl.uniform1i(isCopy, 0);
    gl.uniform1i(isMixed, isMixedUp ? 1 : 0);
    // Copies get their range when they're drawn on the video, and twice would make them gray
    gl.uniform1i(narrow, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.uniform1i(narrow, isNarrow ? 1 : 0);
    gl.uniform1i(isMixed, 0);
    gl.uniform1i(range, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { texture, width, height, timestamp: sample.timestamp, isDeep };
  };

  const paintCopy: Painter['paintCopy'] = (picture, fit) => {
    clear();
    gl.bindTexture(gl.TEXTURE_2D, picture.texture);
    gl.uniform1i(turn, 0);
    gl.uniform1i(isCopy, 1);
    drawIn(picture.width, picture.height, fit);
  };

  const mix: Painter['mix'] = (parts) => {
    const [first, ...others] = parts;
    if (!first) {
      return null;
    }
    let total = first.weight;
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, first.copy.texture, 0);
    gl.viewport(0, 0, first.copy.width, first.copy.height);
    gl.uniform2f(size, 1, 1);
    gl.uniform1i(turn, 0);
    gl.uniform1i(isCopy, 1);
    gl.uniform1i(narrow, 0);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA);
    others.forEach(({ copy: other, weight }) => {
      total += weight;
      gl.blendColor(0, 0, 0, weight / total);
      gl.bindTexture(gl.TEXTURE_2D, other.texture);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    });
    gl.disable(gl.BLEND);
    gl.uniform1i(narrow, isNarrow ? 1 : 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    others.forEach(({ copy: other }) => release(other));
    return first.copy;
  };

  const paintCell: Painter['paintCell'] = ({ bitmap, x, y, width, height }, fit) => {
    if (strip?.bitmap !== bitmap) {
      if (strip) {
        gl.deleteTexture(strip.texture);
      }
      strip = { bitmap, texture: createTexture() };
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
    }
    clear();
    gl.bindTexture(gl.TEXTURE_2D, strip.texture);
    gl.uniform1i(turn, 0);
    gl.uniform1i(isCopy, 0);
    // Half a pixel in, so the pictures beside it don't show at the edges
    gl.uniform4f(
      part,
      (x + 0.5) / bitmap.width,
      (y + 0.5) / bitmap.height,
      (width - 1) / bitmap.width,
      (height - 1) / bitmap.height,
    );
    drawIn(width, height, fit);
    gl.uniform4f(part, 0, 0, 1, 1);
  };

  const release: Painter['release'] = (picture) => {
    if (spares.length < MAX_SPARES) {
      spares.push(picture);
    } else {
      gl.deleteTexture(picture.texture);
    }
  };

  const compose: Painter['compose'] = (items, light, seed) => {
    clear();
    compositor ??= createCompositor(gl, isNarrow);
    compositor.draw(items, light, seed);
  };

  const prepareScene = () => {
    compositor ??= createCompositor(gl, isNarrow);
  };

  const load: Painter['load'] = (picture, width, height) => {
    const texture = createTexture();
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, picture);
    // Photos are often much larger than the video
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.generateMipmap(gl.TEXTURE_2D);
    return { texture, width, height, timestamp: 0 };
  };

  const forget: Painter['forget'] = ({ texture }) => gl.deleteTexture(texture);

  const holds: Painter['holds'] = ({ texture }) => gl.isTexture(texture);
  const getSize = () => ({ width: canvas.width, height: canvas.height });

  const dispose = () => {
    canvas.removeEventListener('webglcontextrestored', prepare);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  };

  return { paint, copy, mix, paintCopy, paintCell, compose, prepareScene, load, forget, holds, getSize, release, clear, dispose };
};
