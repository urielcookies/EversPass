import { isEqual } from 'lodash-es';
import type { CameraLook } from './cameraMatch';
import { getCropSize, getRotation, type Dimensions, type SplitLine } from './crop';
import { createBrushRaster, hasBlur, hasMaskEffect, hasMaskEffects, hasMaskSharpness, hasSmooth, isPainted, MAX_MASKS, type BrushRaster } from './masks';
import type { LutTable } from '@/lib/videoEditor/cube';
import { isRawImage, type EditorImage } from './rawDecoder';
import {
  createDetailLoadShader,
  createFragmentShader,
  BLUR_SHADER,
  BLUR_SMOOTH_SHADER,
  DETAIL_DENOISE_SHADER,
  DETAIL_FINISH_SHADER,
  VERTEX_SHADER,
  type PhotoSource,
} from './shaders';
import type { Patch } from './spots';
import { bakeCurves, isStraight } from './curve';
import type { Backdrop } from './backdrop';
import type { GlowMap } from './glow';
import { findPhotoLut } from './photoLuts';
import type { SkinMap } from './skin';
import type { Surroundings } from './surroundings';
import {
  DEFAULT_ADJUSTMENTS,
  DETAIL_KEYS,
  EFFECT_KEYS,
  FULL_CROP,
  GRADE_ZONES,
  getMixerKeys,
  MASK_KEYS,
  MIXER_COLORS,
  type AdjustmentKey,
  type Adjustments,
  type BrushMask,
  type Crop,
  type Curves,
  type DetailKey,
  type EffectKey,
  type GradeKey,
  type GrainKey,
  type Mask,
  type MaskExtraKey,
  type MaskKind,
  type MixerKey,
} from './types';

type UniformKey = Exclude<AdjustmentKey, MixerKey | GradeKey | DetailKey | EffectKey | GrainKey | 'glow' | 'lutStrength'>;

const UNIFORMS: Record<UniformKey, { name: string; scale: number }> = {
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
  vignette: { name: 'uVignette', scale: 0.01 },
};

const UNIFORM_KEYS = Object.keys(UNIFORMS) as (keyof typeof UNIFORMS)[];
const MIXER_KEYS = MIXER_COLORS.flatMap(getMixerKeys);
const CURVE_UNIT = 1;
const DETAIL_UNIT = 2;
const SMOOTH_UNIT = 3;
const KEPT_UNIT = 4;
const BRUSH_UNIT = 5;
const AROUND_UNIT = 6;
const BACKDROP_UNIT = 7;
const BLUR_UNIT = 8;
const BLUR_WORK_UNIT = 9;
const SKIN_UNIT = 10;
const GLOW_UNIT = 11;
const LUT_UNIT = 12;
/** At full strength, how much of the light is scattered. */
const MAX_GLOW = 0.45;
/** At full strength, how far a point spreads, as a share of the longest side. */
const BLUR_REACH = 0.035;
const MASK_KIND_IDS: Record<MaskKind, number> = { linear: 0, radial: 1, brush: 2, object: 2, color: 3, brightness: 4 };
/** How different a color can be from the picked one, at each end of the slider. */
const MIN_COLOR_REACH = 0.015;
const MAX_COLOR_REACH = 0.2;
/** How far a tint goes at full strength. */
const MAX_TINT = 0.13;

/** At full strength, how far grain moves a middle tone. */
const MAX_GRAIN = 0.16;
/** How many grains fit along the photo's longest side, from the finest to the coarsest. */
const FINE_GRAINS = 2000;
const COARSE_GRAINS = 550;

/** How far, in pixels, the detail step looks around each pixel. Pieces of a photo need this much extra on each side. */
export const DETAIL_REACH = 40;
// Worked out in pieces, so the extra memory stays small even for a large photo.
const DETAIL_TILE = 1024;
const WORK_SIZE = DETAIL_TILE + DETAIL_REACH * 2;
/** How strong noise still is at each level, compared with the photo's own. Color noise comes in larger blotches. */
const NOISE_LEVELS = [
  { brightness: 0.8, color: 0.8 },
  { brightness: 0.55, color: 0.8 },
  { brightness: 0.35, color: 0.7 },
  { brightness: 0.2, color: 0.6 },
  { brightness: 0.1, color: 0.5 },
];
const MAX_NOISE = 0.14;
const MAX_COLOR_NOISE = 0.22;
const MAX_SHARPNESS = 2.5;
const POSITION = 0;
const NO_PATCHES: Patch[] = [];
const NO_SPLIT: SplitLine = { x: 0, y: 0, limit: 1 };

export interface Region {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface WorkTarget {
  framebuffer: WebGLFramebuffer;
  smooth: WebGLTexture;
  kept: WebGLTexture;
}

interface ImageProgram {
  program: WebGLProgram;
  masks: ReturnType<typeof findMaskUniforms> | null;
  gain: WebGLUniformLocation | null;
  split: WebGLUniformLocation | null;
  markLost: WebGLUniformLocation | null;
  hasLook: WebGLUniformLocation | null;
  lookColor: WebGLUniformLocation | null;
  lookTone: WebGLUniformLocation | null;
  hasEffects: WebGLUniformLocation | null;
  effects: WebGLUniformLocation | null;
  cropPlace: WebGLUniformLocation | null;
  cropHalf: WebGLUniformLocation | null;
  hasGrade: WebGLUniformLocation | null;
  grade: WebGLUniformLocation | null;
  hasMixer: WebGLUniformLocation | null;
  mixer: WebGLUniformLocation | null;
  hasCurve: WebGLUniformLocation | null;
  glow: WebGLUniformLocation | null;
  lut: Record<'strength' | 'steps' | 'from' | 'to', WebGLUniformLocation | null>;
  piece: WebGLUniformLocation | null;
  aspect: WebGLUniformLocation | null;
  grain: WebGLUniformLocation | null;
  adjustments: { key: AdjustmentKey; scale: number; location: WebGLUniformLocation | null }[];
}

export interface RenderOptions {
  split?: SplitLine | null;
  isMarkingLost?: boolean;
  /** Tints the area this mask covers. */
  shownMaskId?: string | null;
  /** Needed whenever hasEffects says so. */
  around?: Surroundings | null;
  /** Needed whenever a mask has blur. */
  backdrop?: Backdrop | null;
  /** Needed whenever a mask evens out skin. */
  skin?: SkinMap | null;
  /** Needed whenever the photo glows. */
  glow?: GlowMap | null;
  /** What a vignette frames. The whole photo when left out. */
  crop?: Crop;
}

export interface EditorRenderer {
  /**
   * A region is only read from RAW images; crop bitmaps to it before passing them in.
   * Photo is the size of the whole photo that the region is a piece of.
   * Scale is the size of these pixels compared with the full photo's, so noise reduction and
   * sharpening look the same at any size. At 0 they are left out.
   */
  setImage: (image: EditorImage, scale: number, region?: Region, photo?: Dimensions) => void;
  /** Draws these over the photo itself, before any adjustments. Replaces the ones from before. */
  setPatches: (patches: Patch[]) => void;
  /** With a split, the side of the line it keeps shows the unedited photo. */
  render: (adjustments: Adjustments, masks?: Mask[], options?: RenderOptions) => void;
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

export const hasDetail = (adjustments: Adjustments, masks: Mask[] = []): boolean =>
  DETAIL_KEYS.some((key) => adjustments[key] > 0) || masks.some(hasMaskSharpness);

/** Whether a photo can only be drawn right with its surroundings. */
export const hasEffects = (adjustments: Adjustments, masks: Mask[] = []): boolean =>
  EFFECT_KEYS.some((key) => adjustments[key] !== 0) || masks.some(hasMaskEffects);

const createProgram = (gl: WebGL2RenderingContext, source: string): WebGLProgram => {
  const program = gl.createProgram();
  if (!program) {
    throw new Error('Could not create a shader program.');
  }

  const vertex = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
  const fragment = compileShader(gl, gl.FRAGMENT_SHADER, source);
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

const createTexture = (gl: WebGL2RenderingContext, unit: number): WebGLTexture => {
  const texture = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.activeTexture(gl.TEXTURE0);
  return texture;
};

/** Reduces noise and sharpens before any other step. The result only changes with its own sliders. */
const createDetailStep = (gl: WebGL2RenderingContext, isRaw: boolean) => {
  const createStep = (source: string) => {
    const program = createProgram(gl, source);
    const find = (name: string) => gl.getUniformLocation(program, name);
    gl.useProgram(program);
    gl.uniform1i(find('uImage'), 0);
    gl.uniform1i(find('uSmooth'), SMOOTH_UNIT);
    gl.uniform1i(find('uKept'), KEPT_UNIT);
    return { program, find };
  };
  const load = createStep(createDetailLoadShader(isRaw));
  const denoise = createStep(DETAIL_DENOISE_SHADER);
  const finish = createStep(DETAIL_FINISH_SHADER);

  const createWorkTexture = (attachment: GLenum): WebGLTexture => {
    const texture = createTexture(gl, SMOOTH_UNIT);
    gl.activeTexture(gl.TEXTURE0 + SMOOTH_UNIT);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, WORK_SIZE, WORK_SIZE);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, attachment, gl.TEXTURE_2D, texture, 0);
    return texture;
  };
  const targets = [0, 1].map((): WorkTarget => {
    const framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    const smooth = createWorkTexture(gl.COLOR_ATTACHMENT0);
    const kept = createWorkTexture(gl.COLOR_ATTACHMENT1);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    return { framebuffer, smooth, kept };
  });

  const result = createTexture(gl, DETAIL_UNIT);
  const resultFramebuffer = gl.createFramebuffer();
  let resultSize = { width: 0, height: 0 };

  const drawInto = (target: WorkTarget): void => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
    gl.viewport(0, 0, WORK_SIZE, WORK_SIZE);
  };
  const readFrom = (target: WorkTarget): void => {
    gl.activeTexture(gl.TEXTURE0 + SMOOTH_UNIT);
    gl.bindTexture(gl.TEXTURE_2D, target.smooth);
    gl.activeTexture(gl.TEXTURE0 + KEPT_UNIT);
    gl.bindTexture(gl.TEXTURE_2D, target.kept);
  };

  return {
    render: (adjustments: Adjustments, isMaskSharp: boolean, gain: number, scale: number, width: number, height: number): void => {
      // Levels smaller than one of these pixels were already averaged away when the photo was shrunk.
      const levels = NOISE_LEVELS.map((level, index) => ({ ...level, step: 2 ** index * scale })).filter(
        ({ step }) => step >= 0.7,
      );
      const noise = (adjustments.noiseReduction / 100) ** 1.5 * MAX_NOISE;
      const colorNoise = (adjustments.colorNoiseReduction / 100) ** 1.5 * MAX_COLOR_NOISE;
      const isDenoising = noise > 0 || colorNoise > 0;

      gl.activeTexture(gl.TEXTURE0 + DETAIL_UNIT);
      gl.bindTexture(gl.TEXTURE_2D, result);
      gl.bindFramebuffer(gl.FRAMEBUFFER, resultFramebuffer);
      if (resultSize.width !== width || resultSize.height !== height) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.HALF_FLOAT, null);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, result, 0);
        resultSize = { width, height };
      }

      for (let top = 0; top < height; top += DETAIL_TILE) {
        for (let left = 0; left < width; left += DETAIL_TILE) {
          let [source, target] = targets;
          drawInto(source);
          gl.useProgram(load.program);
          gl.uniform1f(load.find('uGain'), gain);
          gl.uniform2i(load.find('uOrigin'), left - DETAIL_REACH, top - DETAIL_REACH);
          gl.clearBufferfv(gl.COLOR, 1, [0, 0, 0, 0]);
          // The shader only fills the first of the two textures.
          gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.NONE]);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
          gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);

          if (isDenoising) {
            gl.useProgram(denoise.program);
            levels.forEach(({ step, brightness, color }) => {
              readFrom(source);
              drawInto(target);
              gl.uniform1i(denoise.find('uStep'), Math.max(1, Math.round(step)));
              gl.uniform2f(denoise.find('uNoise'), noise * brightness, colorNoise * color);
              gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
              [source, target] = [target, source];
            });
          }

          readFrom(source);
          gl.bindFramebuffer(gl.FRAMEBUFFER, resultFramebuffer);
          gl.viewport(left, top, Math.min(DETAIL_TILE, width - left), Math.min(DETAIL_TILE, height - top));
          gl.useProgram(finish.program);
          gl.uniform2i(finish.find('uOffset'), DETAIL_REACH - left, DETAIL_REACH - top);
          gl.uniform1f(finish.find('uSharpness'), (adjustments.sharpness / 100) * MAX_SHARPNESS);
          gl.uniform1f(finish.find('uMaskSharpness'), isMaskSharp ? MAX_SHARPNESS : 0);
          gl.uniform1f(finish.find('uRadius'), Math.max(scale, 0.05));
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }
      }
      gl.activeTexture(gl.TEXTURE0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    },
    dispose: (): void => {
      targets.forEach(({ framebuffer, smooth, kept }) => {
        gl.deleteFramebuffer(framebuffer);
        gl.deleteTexture(smooth);
        gl.deleteTexture(kept);
      });
      gl.deleteFramebuffer(resultFramebuffer);
      gl.deleteTexture(result);
      [load, denoise, finish].forEach(({ program }) => gl.deleteProgram(program));
    },
  };
};

const findMaskUniforms = (gl: WebGL2RenderingContext, program: WebGLProgram) => {
  const find = (name: string) => gl.getUniformLocation(program, name);
  return {
    base: find('uBase'),
    count: find('uMaskCount'),
    amounts: find('uMaskAmounts'),
    shapes: find('uMaskShapes'),
    info: find('uMaskInfo'),
    shown: find('uShownMask'),
    hasBlur: find('uHasBlur'),
    hasSkin: find('uHasSkin'),
  };
};

/** Padded to twenty, because the GPU reads them in groups of four. */
const getAmounts = ({
  adjustments,
  blur = 0,
  smooth = 0,
  clarity = 0,
  texture = 0,
  dehaze = 0,
  sharpness = 0,
  newHue = 0,
  newColor = 0,
}: Pick<Mask, 'adjustments' | MaskExtraKey>): number[] => [
  ...MASK_KEYS.map((key) => adjustments[key] * UNIFORMS[key].scale),
  ...[blur, smooth, clarity, texture, dehaze, sharpness].map((value) => value / 100),
  // As a direction, so two masks on top of each other meet in the middle
  (Math.cos((newHue * Math.PI) / 180) * newColor) / 100,
  (Math.sin((newHue * Math.PI) / 180) * newColor) / 100,
  newColor / 100,
  0,
];

/** Holds what was painted by each brush mask, one layer per mask. */
const createBrushLayers = (gl: WebGL2RenderingContext) => {
  const texture = gl.createTexture();
  let rasters = new Map<string, BrushRaster>();
  let order: string[] = [];
  let photoKey = '';

  gl.activeTexture(gl.TEXTURE0 + BRUSH_UNIT);
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.R8, 1, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, null);
  gl.activeTexture(gl.TEXTURE0);

  return {
    update: (masks: BrushMask[], photo: Dimensions): void => {
      if (masks.length === 0) {
        return;
      }
      const nextKey = `${photo.width}x${photo.height}`;
      if (nextKey !== photoKey) {
        rasters.clear();
        photoKey = nextKey;
      }
      const ids = masks.map(({ id }) => id);
      const isNewOrder = !isEqual(ids, order) || ids.some((id) => !rasters.has(id));
      rasters = new Map(ids.map((id) => [id, rasters.get(id) ?? createBrushRaster(photo)]));
      order = ids;

      gl.activeTexture(gl.TEXTURE0 + BRUSH_UNIT);
      masks.forEach(({ id, strokes, edge }, layer) => {
        const raster = rasters.get(id);
        if (!raster) {
          return;
        }
        const hasChanged = raster.update(strokes, edge);
        const { canvas } = raster;
        if (isNewOrder && layer === 0) {
          gl.texImage3D(
            gl.TEXTURE_2D_ARRAY, 0, gl.R8, canvas.width, canvas.height, masks.length, 0,
            gl.RED, gl.UNSIGNED_BYTE, null,
          );
        }
        if (hasChanged || isNewOrder) {
          gl.texSubImage3D(
            gl.TEXTURE_2D_ARRAY, 0, 0, 0, layer, canvas.width, canvas.height, 1,
            gl.RED, gl.UNSIGNED_BYTE, canvas,
          );
        }
      });
      gl.activeTexture(gl.TEXTURE0);
    },
    dispose: (): void => {
      gl.deleteTexture(texture);
      rasters.clear();
    },
  };
};

/** Makes a small copy of the photo where everything that should be is out of focus. */
const createBlurStep = (gl: WebGL2RenderingContext) => {
  const createStep = (source: string) => {
    const program = createProgram(gl, source);
    gl.useProgram(program);
    gl.uniform1i(gl.getUniformLocation(program, 'uCover'), BLUR_WORK_UNIT);
    return { program, reach: gl.getUniformLocation(program, 'uReach') };
  };
  const spread = createStep(BLUR_SHADER);
  const smooth = createStep(BLUR_SMOOTH_SHADER);
  const source = createTexture(gl, BACKDROP_UNIT);
  const createTarget = (unit: number) => {
    const texture = createTexture(gl, unit);
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.activeTexture(gl.TEXTURE0);
    return { texture, framebuffer: gl.createFramebuffer() };
  };
  const cover = createTarget(BLUR_WORK_UNIT);
  const rough = createTarget(BLUR_WORK_UNIT);
  const result = createTarget(BLUR_UNIT);
  const targets = [cover, rough, result];
  let loaded: Backdrop | null = null;
  let size = '';
  let blurred: Mask[] | null = null;

  const load = (backdrop: Backdrop): void => {
    const { width, height, data } = backdrop;
    if (backdrop === loaded) {
      return;
    }
    gl.activeTexture(gl.TEXTURE0 + BACKDROP_UNIT);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.FLOAT, data);
    if (size !== `${width}x${height}`) {
      gl.activeTexture(gl.TEXTURE0 + BLUR_WORK_UNIT);
      targets.forEach(({ texture, framebuffer }) => {
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.HALF_FLOAT, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      });
      size = `${width}x${height}`;
    }
    gl.activeTexture(gl.TEXTURE0);
    loaded = backdrop;
  };

  return {
    isReady: (masks: Mask[], backdrop: Backdrop): boolean => masks === blurred && backdrop === loaded,
    render: (masks: Mask[], backdrop: Backdrop, prepareCover: () => void): void => {
      load(backdrop);
      const { width, height } = backdrop;
      const longEdge = Math.max(width, height);
      // Anything can be there while the one that is drawn into is still read from
      gl.activeTexture(gl.TEXTURE0 + BLUR_UNIT);
      gl.bindTexture(gl.TEXTURE_2D, null);
      const drawInto = (target: typeof cover, from: typeof cover | null): void => {
        gl.activeTexture(gl.TEXTURE0 + BLUR_WORK_UNIT);
        gl.bindTexture(gl.TEXTURE_2D, from?.texture ?? null);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      };
      gl.viewport(0, 0, width, height);
      prepareCover();
      drawInto(cover, null);
      [
        { step: spread, from: cover, to: rough },
        { step: smooth, from: rough, to: result },
      ].forEach(({ step, from, to }) => {
        gl.useProgram(step.program);
        gl.uniform2f(step.reach, (BLUR_REACH * longEdge) / width, (BLUR_REACH * longEdge) / height);
        drawInto(to, from);
      });
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.activeTexture(gl.TEXTURE0 + BLUR_UNIT);
      gl.bindTexture(gl.TEXTURE_2D, result.texture);
      gl.activeTexture(gl.TEXTURE0);
      blurred = masks;
    },
    dispose: (): void => {
      gl.deleteTexture(source);
      targets.forEach(({ texture, framebuffer }) => {
        gl.deleteTexture(texture);
        gl.deleteFramebuffer(framebuffer);
      });
      [spread, smooth].forEach(({ program }) => gl.deleteProgram(program));
    },
  };
};

export const createRenderer = (canvas: HTMLCanvasElement): EditorRenderer => {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false });
  if (!gl) {
    throw new Error('This browser does not support WebGL2, which the editor needs.');
  }
  // Lets the detail step keep more precision than a screen does.
  const canUseDetail =
    gl.getExtension('EXT_color_buffer_float') !== null || gl.getExtension('EXT_color_buffer_half_float') !== null;

  const vertices = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

  gl.enableVertexAttribArray(POSITION);
  gl.vertexAttribPointer(POSITION, 2, gl.FLOAT, false, 0, 0);

  const texture = createTexture(gl, 0);
  const curveTexture = createTexture(gl, CURVE_UNIT);
  let loadedCurves: Curves | null = null;
  let aroundTexture: WebGLTexture | null = null;
  let loadedAround: Surroundings | null = null;
  let skinTexture: WebGLTexture | null = null;
  let loadedSkin: SkinMap | null = null;
  let glowTexture: WebGLTexture | null = null;
  let loadedGlow: GlowMap | null = null;
  let lutTexture: WebGLTexture | null = null;
  let loadedLut: LutTable | null = null;

  const loadAround = (around: Surroundings): void => {
    if (around === loadedAround) {
      return;
    }
    aroundTexture ??= createTexture(gl, AROUND_UNIT);
    gl.activeTexture(gl.TEXTURE0 + AROUND_UNIT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(
      gl.TEXTURE_2D, 0, gl.RGBA16F, around.width, around.height, 0, gl.RGBA, gl.FLOAT, around.data,
    );
    gl.activeTexture(gl.TEXTURE0);
    loadedAround = around;
  };

  const loadSkin = (skin: SkinMap): void => {
    if (skin === loadedSkin) {
      return;
    }
    skinTexture ??= createTexture(gl, SKIN_UNIT);
    gl.activeTexture(gl.TEXTURE0 + SKIN_UNIT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, skin.width, skin.height, 0, gl.RGBA, gl.FLOAT, skin.data);
    gl.activeTexture(gl.TEXTURE0);
    loadedSkin = skin;
  };

  const loadGlow = (glow: GlowMap): void => {
    if (glow === loadedGlow) {
      return;
    }
    glowTexture ??= createTexture(gl, GLOW_UNIT);
    gl.activeTexture(gl.TEXTURE0 + GLOW_UNIT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, glow.width, glow.height, 0, gl.RGBA, gl.FLOAT, glow.data);
    gl.activeTexture(gl.TEXTURE0);
    loadedGlow = glow;
  };

  const loadLut = (lut: LutTable): void => {
    if (lut === loadedLut) {
      return;
    }
    const { size, values } = lut;
    const colors = new Float32Array(size ** 3 * 4);
    for (let index = 0; index < size ** 3; index += 1) {
      colors.set(values.subarray(index * 3, index * 3 + 3), index * 4);
    }
    lutTexture ??= gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + LUT_UNIT);
    gl.bindTexture(gl.TEXTURE_3D, lutTexture);
    [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R].forEach((key) => gl.texParameteri(gl.TEXTURE_3D, key, gl.CLAMP_TO_EDGE));
    [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER].forEach((key) => gl.texParameteri(gl.TEXTURE_3D, key, gl.LINEAR));
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA16F, size, size, size, 0, gl.RGBA, gl.FLOAT, colors);
    gl.activeTexture(gl.TEXTURE0);
    loadedLut = lut;
  };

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

  const programs = new Map<string, ImageProgram>();
  let brushLayers: ReturnType<typeof createBrushLayers> | null = null;
  let blurStep: ReturnType<typeof createBlurStep> | null = null;
  const detailSteps = new Map<boolean, ReturnType<typeof createDetailStep>>();
  let isRaw = false;
  let gain = 1;
  let look: CameraLook | null = null;
  let photoScale = 0;
  let photoSize: Dimensions = { width: 1, height: 1 };
  let piece: Region = { x: 0, y: 0, width: 1, height: 1 };
  let patches = NO_PATCHES;
  /** The detail settings the kept result was made with; null when the photo has changed since. */
  let detailKey: string | null = null;

  const getProgram = (source: PhotoSource, hasMasks: boolean, isCover = false): ImageProgram => {
    const programKey = `${source}${hasMasks ? '-masks' : ''}${isCover ? '-cover' : ''}`;
    const existing = programs.get(programKey);
    if (existing) {
      return existing;
    }
    const program = createProgram(gl, createFragmentShader(source, hasMasks, isCover));
    gl.useProgram(program);
    gl.uniform1i(gl.getUniformLocation(program, 'uImage'), isCover ? BACKDROP_UNIT : source.startsWith('detail') ? DETAIL_UNIT : 0);
    gl.uniform1i(gl.getUniformLocation(program, 'uCurve'), CURVE_UNIT);
    gl.uniform1i(gl.getUniformLocation(program, 'uBrushes'), BRUSH_UNIT);
    gl.uniform1i(gl.getUniformLocation(program, 'uAround'), AROUND_UNIT);
    gl.uniform1i(gl.getUniformLocation(program, 'uBackdrop'), BLUR_UNIT);
    gl.uniform1i(gl.getUniformLocation(program, 'uSkin'), SKIN_UNIT);
    gl.uniform1i(gl.getUniformLocation(program, 'uGlowMap'), GLOW_UNIT);
    gl.uniform1i(gl.getUniformLocation(program, 'uLut'), LUT_UNIT);
    const created: ImageProgram = {
      program,
      masks: hasMasks ? findMaskUniforms(gl, program) : null,
      gain: gl.getUniformLocation(program, 'uGain'),
      split: gl.getUniformLocation(program, 'uSplit'),
      markLost: gl.getUniformLocation(program, 'uMarkLost'),
      hasLook: gl.getUniformLocation(program, 'uHasLook'),
      lookColor: gl.getUniformLocation(program, 'uLookColor'),
      lookTone: gl.getUniformLocation(program, 'uLookTone'),
      hasEffects: gl.getUniformLocation(program, 'uHasEffects'),
      effects: gl.getUniformLocation(program, 'uEffects'),
      cropPlace: gl.getUniformLocation(program, 'uCropPlace'),
      cropHalf: gl.getUniformLocation(program, 'uCropHalf'),
      hasGrade: gl.getUniformLocation(program, 'uHasGrade'),
      grade: gl.getUniformLocation(program, 'uGrade'),
      hasMixer: gl.getUniformLocation(program, 'uHasMixer'),
      mixer: gl.getUniformLocation(program, 'uMixer'),
      hasCurve: gl.getUniformLocation(program, 'uHasCurve'),
      glow: gl.getUniformLocation(program, 'uGlow'),
      lut: {
        strength: gl.getUniformLocation(program, 'uLutStrength'),
        steps: gl.getUniformLocation(program, 'uLutSteps'),
        from: gl.getUniformLocation(program, 'uLutFrom'),
        to: gl.getUniformLocation(program, 'uLutTo'),
      },
      piece: gl.getUniformLocation(program, 'uPiece'),
      aspect: gl.getUniformLocation(program, 'uAspect'),
      grain: gl.getUniformLocation(program, 'uGrain'),
      adjustments: UNIFORM_KEYS.map((key) => ({
        key,
        scale: UNIFORMS[key].scale,
        location: gl.getUniformLocation(program, UNIFORMS[key].name),
      })),
    };
    programs.set(programKey, created);
    return created;
  };

  const uploadPatches = (list: Patch[], version: 'healed' | 'original'): void => {
    gl.activeTexture(gl.TEXTURE0);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 2);
    list.forEach((patch) => {
      // Only the part inside the piece that is loaded.
      const left = Math.max(patch.x, piece.x);
      const top = Math.max(patch.y, piece.y);
      const width = Math.min(patch.x + patch.width, piece.x + piece.width) - left;
      const height = Math.min(patch.y + patch.height, piece.y + piece.height) - top;
      if (width <= 0 || height <= 0) {
        return;
      }
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, patch.width);
      gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, left - patch.x);
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, top - patch.y);
      gl.texSubImage2D(
        gl.TEXTURE_2D, 0, left - piece.x, top - piece.y, width, height,
        isRaw ? gl.RGB_INTEGER : gl.RGBA, isRaw ? gl.UNSIGNED_SHORT : gl.UNSIGNED_BYTE, patch[version],
      );
    });
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
  };

  const prepareDetail = (adjustments: Adjustments, masks: Mask[]): boolean => {
    if (!canUseDetail || photoScale <= 0 || !hasDetail(adjustments, masks)) {
      return false;
    }
    const isMaskSharp = masks.some(hasMaskSharpness);
    const key = [...DETAIL_KEYS.map((item) => adjustments[item]), isMaskSharp].join();
    if (key !== detailKey) {
      const step = detailSteps.get(isRaw) ?? createDetailStep(gl, isRaw);
      detailSteps.set(isRaw, step);
      step.render(adjustments, isMaskSharp, gain, photoScale, canvas.width, canvas.height);
      gl.viewport(0, 0, canvas.width, canvas.height);
      detailKey = key;
    }
    return true;
  };

  const sendGrain = ({ piece: pieceAt, aspect, grain }: ImageProgram, { grain: amount, grainSize }: Adjustments) => {
    const longEdge = Math.max(photoSize.width, photoSize.height);
    gl.uniform4f(
      pieceAt,
      piece.x / photoSize.width,
      piece.y / photoSize.height,
      piece.width / photoSize.width,
      piece.height / photoSize.height,
    );
    gl.uniform2f(aspect, photoSize.width / longEdge, photoSize.height / longEdge);
    // Small pictures of a photo leave it out, like sharpening.
    const strength = photoScale > 0 ? (amount / 100) * MAX_GRAIN : 0;
    const grains = FINE_GRAINS * (COARSE_GRAINS / FINE_GRAINS) ** (grainSize / 100);
    gl.uniform3f(grain, strength, grains, grains / longEdge);
  };

  const sendEffects = (
    { hasEffects: isOn, effects, cropPlace, cropHalf, hasGrade, grade }: ImageProgram,
    adjustments: Adjustments,
    masks: Mask[],
    around: Surroundings | null,
    crop: Crop,
  ): void => {
    const canUse = around !== null && hasEffects(adjustments, masks);
    gl.uniform1i(isOn, canUse ? 1 : 0);
    if (canUse) {
      loadAround(around);
      gl.uniform4fv(effects, [...EFFECT_KEYS.map((key) => adjustments[key] / 100), around.haze]);
    }
    if (adjustments.vignette !== 0) {
      const longEdge = Math.max(photoSize.width, photoSize.height);
      const size = getCropSize(crop, photoSize);
      const rotation = getRotation(crop);
      gl.uniform4f(
        cropPlace,
        (crop.centerX * photoSize.width) / longEdge,
        (crop.centerY * photoSize.height) / longEdge,
        Math.cos(rotation),
        Math.sin(rotation),
      );
      gl.uniform2f(cropHalf, size.width / longEdge / 2, size.height / longEdge / 2);
    }
    const isGraded = GRADE_ZONES.some((zone) => adjustments[`${zone}TintStrength`] !== 0);
    gl.uniform1i(hasGrade, isGraded ? 1 : 0);
    if (isGraded) {
      gl.uniform2fv(
        grade,
        GRADE_ZONES.flatMap((zone) => {
          const hue = (adjustments[`${zone}TintHue`] * Math.PI) / 180;
          const strength = (adjustments[`${zone}TintStrength`] / 100) * MAX_TINT;
          return [Math.cos(hue) * strength, Math.sin(hue) * strength];
        }),
      );
    }
  };

  const sendMasks = (
    uniforms: ReturnType<typeof findMaskUniforms>,
    adjustments: Adjustments,
    masks: Mask[],
    shownMaskId: string | null,
  ): void => {
    const brushes = masks.filter(isPainted);
    if (brushes.length > 0) {
      brushLayers ??= createBrushLayers(gl);
      brushLayers.update(brushes, photoSize);
    }

    const longEdge = Math.max(photoSize.width, photoSize.height);
    const aspectX = photoSize.width / longEdge;
    const aspectY = photoSize.height / longEdge;
    const shapes = masks.flatMap((mask) => {
      switch (mask.kind) {
        case 'linear':
          return [mask.start.x * aspectX, mask.start.y * aspectY, mask.end.x * aspectX, mask.end.y * aspectY];
        case 'radial':
          return [mask.center.x * aspectX, mask.center.y * aspectY, mask.radiusX, mask.radiusY];
        case 'brush':
        case 'object':
          return [0, 0, 0, 0];
        case 'color':
          return mask.color
            ? [...mask.color, MIN_COLOR_REACH + (MAX_COLOR_REACH - MIN_COLOR_REACH) * (mask.range / 100) ** 1.5]
            : [0, 0, 0, 0];
        case 'brightness':
          return [mask.darkest / 100, mask.brightest / 100, 0, 0];
      }
    });
    const info = masks.flatMap((mask) => [
      MASK_KIND_IDS[mask.kind],
      'softness' in mask ? mask.softness / 100 : 0,
      mask.isInverted ? 1 : 0,
      isPainted(mask) ? brushes.indexOf(mask) : 0,
    ]);

    gl.uniform4fv(uniforms.base, getAmounts({ adjustments }));
    gl.uniform1i(uniforms.count, masks.length);
    gl.uniform4fv(uniforms.amounts, masks.flatMap((mask) => getAmounts(mask)));
    gl.uniform4fv(uniforms.shapes, shapes);
    gl.uniform4fv(uniforms.info, info);
    gl.uniform1i(uniforms.shown, masks.findIndex(({ id }) => id === shownMaskId));
  };

  /** Blurs the background once, for every time the photo is drawn with the same masks. */
  const prepareBlur = (masks: Mask[], activeMasks: Mask[], backdrop: Backdrop | null): boolean => {
    if (!backdrop || !canUseDetail || !activeMasks.some(hasBlur)) {
      return false;
    }
    blurStep ??= createBlurStep(gl);
    if (blurStep.isReady(masks, backdrop)) {
      return true;
    }
    const cover = getProgram(isRaw ? 'detail-raw' : 'detail-bitmap', true, true);
    blurStep.render(masks, backdrop, () => {
      gl.useProgram(cover.program);
      gl.uniform1i(cover.hasLook, look ? 1 : 0);
      if (look) {
        gl.uniformMatrix3fv(cover.lookColor, false, look.matrix);
      }
      gl.uniform3f(cover.split, NO_SPLIT.x, NO_SPLIT.y, NO_SPLIT.limit);
      const longEdge = Math.max(photoSize.width, photoSize.height);
      gl.uniform4f(cover.piece, 0, 0, 1, 1);
      gl.uniform2f(cover.aspect, photoSize.width / longEdge, photoSize.height / longEdge);
      if (cover.masks) {
        sendMasks(cover.masks, DEFAULT_ADJUSTMENTS, activeMasks, null);
      }
    });
    gl.viewport(0, 0, canvas.width, canvas.height);
    return true;
  };

  const draw = (
    adjustments: Adjustments,
    masks: Mask[],
    { split, isMarkingLost = false, shownMaskId = null, around = null, backdrop = null, skin = null, glow = null, crop = FULL_CROP }: RenderOptions,
  ): void => {
    const { x, y, limit } = split ?? NO_SPLIT;
    // Masks that change nothing are left out, which also keeps photos without any exactly as they were.
    const activeMasks = masks
      .filter((mask) => mask.id === shownMaskId || hasMaskEffect(mask))
      .slice(0, MAX_MASKS);
    const isBlurred = prepareBlur(masks, activeMasks, backdrop);
    const source = isRaw ? 'raw' : 'bitmap';
    const active = getProgram(
      prepareDetail(adjustments, activeMasks) ? `detail-${source}` : source,
      activeMasks.length > 0,
    );
    gl.useProgram(active.program);
    gl.uniform1f(active.gain, gain);
    gl.uniform1i(active.hasLook, look ? 1 : 0);
    if (look) {
      gl.uniformMatrix3fv(active.lookColor, false, look.matrix);
      gl.uniform1fv(active.lookTone, look.tone);
    }
    gl.uniform1i(active.markLost, isMarkingLost ? 1 : 0);
    gl.uniform3f(active.split, x, y, limit);
    sendGrain(active, adjustments);
    sendEffects(active, adjustments, activeMasks, around, crop);
    if (active.masks) {
      sendMasks(active.masks, adjustments, activeMasks, shownMaskId);
      gl.uniform1i(active.masks.hasBlur, isBlurred ? 1 : 0);
      const isSmoothed = skin !== null && activeMasks.some(hasSmooth);
      gl.uniform1i(active.masks.hasSkin, isSmoothed ? 1 : 0);
      if (isSmoothed) {
        loadSkin(skin);
      }
    }
    active.adjustments.forEach(({ key, scale, location }) => {
      gl.uniform1f(location, adjustments[key] * scale);
    });
    // Skipped when unused, so untouched photos stay exact and phones do less work.
    const hasMixer = MIXER_KEYS.some((key) => adjustments[key] !== 0);
    gl.uniform1i(active.hasMixer, hasMixer ? 1 : 0);
    if (hasMixer) {
      gl.uniform3fv(active.mixer, MIXER_KEYS.map((key) => adjustments[key] / 100));
    }
    const hasCurve = !isStraight(adjustments.curves);
    gl.uniform1i(active.hasCurve, hasCurve ? 1 : 0);
    if (hasCurve) {
      loadCurves(adjustments.curves);
    }
    const isGlowing = glow !== null && adjustments.glow > 0;
    gl.uniform1f(active.glow, isGlowing ? (adjustments.glow / 100) * MAX_GLOW : 0);
    if (isGlowing) {
      loadGlow(glow);
    }
    const lut = adjustments.lutStrength > 0 ? findPhotoLut(adjustments.lut) : null;
    gl.uniform1f(active.lut.strength, lut ? adjustments.lutStrength / 100 : 0);
    if (lut) {
      loadLut(lut);
      gl.uniform1f(active.lut.steps, lut.size);
      gl.uniform3f(active.lut.from, ...lut.from);
      gl.uniform3f(active.lut.to, ...lut.to);
    }
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };

  return {
    setImage: (image, scale, region, photo = image) => {
      piece = region ?? { x: 0, y: 0, width: image.width, height: image.height };
      photoSize = { width: photo.width, height: photo.height };
      const { x, y, width, height } = piece;
      canvas.width = width;
      canvas.height = height;
      gl.viewport(0, 0, width, height);

      isRaw = isRawImage(image);
      look = isRawImage(image) ? image.look : null;
      photoScale = Math.min(1, scale);
      detailKey = null;
      patches = NO_PATCHES;
      gl.activeTexture(gl.TEXTURE0);

      if (isRawImage(image)) {
        gain = image.gain;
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
    setPatches: (next) => {
      if (next === patches || (next.length === 0 && patches.length === 0)) {
        return;
      }
      uploadPatches(patches.filter((patch) => !next.includes(patch)), 'original');
      uploadPatches(next, 'healed');
      patches = next;
      detailKey = null;
    },
    render: (adjustments, masks = [], { split, ...options } = {}) => {
      draw(adjustments, masks, options);
      if (split) {
        // The original side also shows what was removed.
        uploadPatches(patches, 'original');
        draw(DEFAULT_ADJUSTMENTS, [], { split });
        uploadPatches(patches, 'healed');
      }
    },
    dispose: () => {
      gl.deleteTexture(texture);
      gl.deleteTexture(curveTexture);
      gl.deleteTexture(aroundTexture);
      gl.deleteTexture(skinTexture);
      gl.deleteTexture(glowTexture);
      gl.deleteTexture(lutTexture);
      gl.deleteBuffer(vertices);
      programs.forEach(({ program }) => gl.deleteProgram(program));
      detailSteps.forEach((step) => step.dispose());
      brushLayers?.dispose();
      blurStep?.dispose();
    },
  };
};
