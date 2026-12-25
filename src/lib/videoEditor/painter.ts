import type { VideoSample } from 'mediabunny';
import type { Clip } from './types';

const VERTEX = `#version 300 es
in vec2 corner;
uniform vec2 size;
uniform int turn;
out vec2 place;
void main() {
  place = corner;
  if (turn == 90) { place = vec2(corner.y, 1.0 - corner.x); }
  if (turn == 180) { place = 1.0 - corner; }
  if (turn == 270) { place = vec2(1.0 - corner.y, corner.x); }
  gl_Position = vec4((corner * 2.0 - 1.0) * size * vec2(1.0, -1.0), 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec2 place;
uniform sampler2D picture;
out vec4 color;
void main() {
  color = vec4(texture(picture, place).rgb, 1.0);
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
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
    throw new Error(gl.getProgramInfoLog(program) ?? 'The video preview could not start.');
  }
  return program;
};

export interface Painter {
  paint: (sample: VideoSample, fit: Clip['fit']) => void;
  clear: () => void;
  /** Gives the graphics chip back, since pages can only use it a few times at once. */
  dispose: () => void;
}

/** Shrinking by more than this skips pixels, unless smaller versions are made first. */
const MAX_SHRINK = 2.05;

/** Draws video on a canvas with the graphics chip. Fine drawing is slower, for the finished video. */
export const createPainter = (canvas: HTMLCanvasElement | OffscreenCanvas, isFine = false): Painter => {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, preserveDrawingBuffer: true });
  if (!gl) {
    throw new Error('This browser does not support WebGL2, which the editor needs.');
  }
  let size: WebGLUniformLocation | null = null;
  let turn: WebGLUniformLocation | null = null;

  const prepare = () => {
    const program = createProgram(gl);
    gl.useProgram(program);
    size = gl.getUniformLocation(program, 'size');
    turn = gl.getUniformLocation(program, 'turn');

    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    const corner = gl.getAttribLocation(program, 'corner');
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);

    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T].forEach((key) => gl.texParameteri(gl.TEXTURE_2D, key, gl.CLAMP_TO_EDGE));
    [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER].forEach((key) => gl.texParameteri(gl.TEXTURE_2D, key, gl.LINEAR));
  };
  prepare();
  // Phones take the graphics chip away from pages in the background
  canvas.addEventListener('webglcontextlost', (event) => event.preventDefault());
  canvas.addEventListener('webglcontextrestored', prepare);

  const clear = () => {
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
  };

  const paint: Painter['paint'] = (sample, fit) => {
    clear();
    const frame = sample.toVideoFrame();
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, frame);
    frame.close();
    const shrink = Math.min(sample.displayWidth / canvas.width, sample.displayHeight / canvas.height);
    const isShrunk = isFine && shrink > MAX_SHRINK;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, isShrunk ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    if (isShrunk) {
      gl.generateMipmap(gl.TEXTURE_2D);
    }
    const ratio = sample.displayWidth / sample.displayHeight / (canvas.width / canvas.height);
    const isWider = ratio > 1;
    // Filling makes the short side reach the edges, and fitting the long one
    if (isWider === (fit === 'fill')) {
      gl.uniform2f(size, ratio, 1);
    } else {
      gl.uniform2f(size, 1, 1 / ratio);
    }
    gl.uniform1i(turn, sample.rotation);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };

  const dispose = () => {
    canvas.removeEventListener('webglcontextrestored', prepare);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  };

  return { paint, clear, dispose };
};
