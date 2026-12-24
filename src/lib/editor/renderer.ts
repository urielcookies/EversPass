import type { SplitLine } from './crop';
import { isRawImage, type EditorImage } from './rawDecoder';
import { VERTEX_SHADER, createFragmentShader } from './shaders';
import { bakeCurves, isStraight } from './curve';
import {
  DEFAULT_ADJUSTMENTS,
  getMixerKeys,
  MIXER_COLORS,
  type AdjustmentKey,
  type Adjustments,
  type Curves,
  type MixerKey,
} from './types';

const UNIFORMS: Record<Exclude<AdjustmentKey, MixerKey>, { name: string; scale: number }> = {
  exposure: { name: 'uExposure', scale: 1 },
  contrast: { name: 'uContrast', scale: 0.01 },
  highlights: { name: 'uHighlights', scale: 0.01 },
  shadows: { name: 'uShadows', scale: 0.01 },
  whites: { name: 'uWhites', scale: 0.01 },
  blacks: { name: 'uBlacks', scale: 0.01 },
  temperature: { name: 'uTemperature', scale: 0.01 },
  tint: { name: 'uTint', scale: 0.01 },
  vibrance: { name: 'uVibrance', scale: 0.01 },
  saturation: { name: 'uSaturation', scale: 0.01 },
};

const UNIFORM_KEYS = Object.keys(UNIFORMS) as (keyof typeof UNIFORMS)[];
const MIXER_KEYS = MIXER_COLORS.flatMap(getMixerKeys);
const CURVE_UNIT = 1;
const POSITION = 0;
const NO_SPLIT: SplitLine = { x: 0, y: 0, limit: 1 };

export interface Region {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface ImageProgram {
  program: WebGLProgram;
  gain: WebGLUniformLocation | null;
  split: WebGLUniformLocation | null;
  markLost: WebGLUniformLocation | null;
  hasMixer: WebGLUniformLocation | null;
  mixer: WebGLUniformLocation | null;
  hasCurve: WebGLUniformLocation | null;
  adjustments: { key: AdjustmentKey; scale: number; location: WebGLUniformLocation | null }[];
}

export interface EditorRenderer {
  /** A region is only read from RAW images; crop bitmaps before passing them in. */
  setImage: (image: EditorImage, region?: Region) => void;
  /** With a split, the side of the line it keeps shows the unedited photo. */
  render: (adjustments: Adjustments, split?: SplitLine | null, isMarkingLost?: boolean) => void;
  dispose: () => void;
}

const compileShader = (gl: WebGL2RenderingContext, type: GLenum, source: string): WebGLShader => {
  const shader = gl.createShader(type);
  if (!shader) {
    throw new Error('Could not create a shader.');
  }

  gl.shaderSource(shader, source);
  gl.compileShader(shader);

  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    throw new Error(`Shader failed to compile: ${gl.getShaderInfoLog(shader) ?? 'unknown error'}`);
  }

  return shader;
};

const createProgram = (gl: WebGL2RenderingContext, isRaw: boolean): WebGLProgram => {
  const program = gl.createProgram();
  if (!program) {
    throw new Error('Could not create a shader program.');
  }

  const vertex = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
  const fragment = compileShader(gl, gl.FRAGMENT_SHADER, createFragmentShader(isRaw));
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.bindAttribLocation(program, POSITION, 'aPosition');
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(`Shader failed to link: ${gl.getProgramInfoLog(program) ?? 'unknown error'}`);
  }

  return program;
};

export const createRenderer = (canvas: HTMLCanvasElement): EditorRenderer => {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false });
  if (!gl) {
    throw new Error('This browser does not support WebGL2, which the editor needs.');
  }

  const vertices = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

  gl.enableVertexAttribArray(POSITION);
  gl.vertexAttribPointer(POSITION, 2, gl.FLOAT, false, 0, 0);

  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

  const curveTexture = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0 + CURVE_UNIT);
  gl.bindTexture(gl.TEXTURE_2D, curveTexture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.activeTexture(gl.TEXTURE0);
  let loadedCurves: Curves | null = null;

  const loadCurves = (curves: Curves): void => {
    if (curves === loadedCurves) {
      return;
    }
    const levels = bakeCurves(curves);
    gl.activeTexture(gl.TEXTURE0 + CURVE_UNIT);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, levels.length / 4, 1, 0, gl.RGBA, gl.FLOAT, levels);
    gl.activeTexture(gl.TEXTURE0);
    loadedCurves = curves;
  };

  const programs = new Map<boolean, ImageProgram>();
  let active: ImageProgram | null = null;

  const getProgram = (isRaw: boolean): ImageProgram => {
    const existing = programs.get(isRaw);
    if (existing) {
      return existing;
    }
    const program = createProgram(gl, isRaw);
    gl.useProgram(program);
    gl.uniform1i(gl.getUniformLocation(program, 'uCurve'), CURVE_UNIT);
    const created: ImageProgram = {
      program,
      gain: gl.getUniformLocation(program, 'uGain'),
      split: gl.getUniformLocation(program, 'uSplit'),
      markLost: gl.getUniformLocation(program, 'uMarkLost'),
      hasMixer: gl.getUniformLocation(program, 'uHasMixer'),
      mixer: gl.getUniformLocation(program, 'uMixer'),
      hasCurve: gl.getUniformLocation(program, 'uHasCurve'),
      adjustments: UNIFORM_KEYS.map((key) => ({
        key,
        scale: UNIFORMS[key].scale,
        location: gl.getUniformLocation(program, UNIFORMS[key].name),
      })),
    };
    programs.set(isRaw, created);
    return created;
  };

  const draw = (adjustments: Adjustments, split: SplitLine, isMarkingLost = false): void => {
    gl.uniform1i(active?.markLost ?? null, isMarkingLost ? 1 : 0);
    gl.uniform3f(active?.split ?? null, split.x, split.y, split.limit);
    active?.adjustments.forEach(({ key, scale, location }) => {
      gl.uniform1f(location, adjustments[key] * scale);
    });
    // Skipped when unused, so untouched photos stay exact and phones do less work.
    const hasMixer = MIXER_KEYS.some((key) => adjustments[key] !== 0);
    gl.uniform1i(active?.hasMixer ?? null, hasMixer ? 1 : 0);
    if (hasMixer) {
      gl.uniform3fv(active?.mixer ?? null, MIXER_KEYS.map((key) => adjustments[key] / 100));
    }
    const hasCurve = !isStraight(adjustments.curves);
    gl.uniform1i(active?.hasCurve ?? null, hasCurve ? 1 : 0);
    if (hasCurve) {
      loadCurves(adjustments.curves);
    }
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };

  return {
    setImage: (image, region) => {
      const { x, y, width, height } = region ?? { x: 0, y: 0, width: image.width, height: image.height };
      canvas.width = width;
      canvas.height = height;
      gl.viewport(0, 0, width, height);

      active = getProgram(isRawImage(image));
      gl.useProgram(active.program);

      if (isRawImage(image)) {
        gl.uniform1f(active.gain, image.gain);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 2);
        gl.pixelStorei(gl.UNPACK_ROW_LENGTH, image.width);
        gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, x);
        gl.pixelStorei(gl.UNPACK_SKIP_ROWS, y);
        gl.texImage2D(
          gl.TEXTURE_2D, 0, gl.RGB16UI, width, height, 0,
          gl.RGB_INTEGER, gl.UNSIGNED_SHORT, image.data,
        );
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
        gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
        gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
        gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
      } else {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
      }
    },
    render: (adjustments, split = null, isMarkingLost = false) => {
      draw(adjustments, NO_SPLIT, isMarkingLost);
      if (split) {
        draw(DEFAULT_ADJUSTMENTS, split);
      }
    },
    dispose: () => {
      gl.deleteTexture(texture);
      gl.deleteTexture(curveTexture);
      gl.deleteBuffer(vertices);
      programs.forEach(({ program }) => gl.deleteProgram(program));
    },
  };
};
