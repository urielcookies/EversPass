import type { LutTable } from './cube';
import { readRuns, type Mask, type Point } from './behind';
import { getViewTransform, type View } from './framing';
import { CURVE_STEPS, getCurveTable } from './grade';
import type { LookValues } from './looks';
import type { Clip, Crop, Curves, Grade, Place, StepArea } from './types';

const VERTEX = `#version 300 es
in vec2 corner;
uniform mat3 toFrame;
uniform vec4 part;
uniform bool isUpsideDown;
uniform mat3 steady;
out vec2 place;
out vec2 inWhole;
out vec2 onFrame;
void main() {
  vec2 at = (steady * vec3(corner, 1.0)).xy;
  inWhole = at;
  vec2 inPicture = isUpsideDown ? vec2(at.x, 1.0 - at.y) : at;
  place = part.xy + inPicture * part.zw;
  vec2 position = (toFrame * vec3(corner - 0.5, 1.0)).xy;
  onFrame = position;
  gl_Position = vec4(position * vec2(2.0, -2.0) + vec2(-1.0, 1.0), 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
#define CURVE_STEPS ${CURVE_STEPS}
precision highp float;
precision highp sampler3D;
in vec2 place;
in vec2 inWhole;
in vec2 onFrame;
uniform sampler2D picture;
uniform float opacity;
uniform float light;
uniform float ratio;
uniform bool isNarrow;
uniform bool hasLook;
uniform float exposure;
uniform float contrast;
uniform float saturation;
uniform float warmth;
uniform float fade;
uniform float vignette;
uniform float grain;
uniform float seed;
uniform vec3 shadows;
uniform vec3 highlights;
uniform bool hasColor;
uniform bool isOnTheWay;
uniform bool isLog;
uniform float clean;
uniform vec3 gains;
uniform vec4 tone;
uniform float depth;
uniform vec3 dark;
uniform vec3 middle;
uniform vec3 bright;
uniform bool hasCurves;
uniform sampler2D curves;
uniform float matchSteps;
uniform float matchStrength;
uniform vec3 matchFrom;
uniform vec3 matchTo;
uniform sampler3D match;
uniform float cameraSteps;
uniform float cameraStrength;
uniform vec3 cameraFrom;
uniform vec3 cameraTo;
uniform sampler3D camera;
uniform float tableSteps;
uniform float tableStrength;
uniform vec3 tableFrom;
uniform vec3 tableTo;
uniform sampler3D table;
uniform float flash;
uniform vec2 blur;
uniform vec2 soft;
uniform int reveal;
uniform float revealed;
uniform float split;
uniform float torn;
uniform float glow;
uniform float leak;
uniform float aged;
uniform float tape;
uniform float bars;
uniform float seconds;
uniform bool hasMask;
uniform bool isLit;
uniform sampler2D mask;
/** Colors change everywhere with 0, only inside of the mask with 1, and only around it with 2. */
uniform int area;
uniform float areaSoft;
uniform vec4 areaPart;
uniform bool isAreaUpsideDown;
uniform vec4 inside;
/** What is left of the picture, from left, top, right and bottom. */
uniform vec4 crop;
out vec4 color;
const vec3 LIGHT = vec3(0.2126, 0.7152, 0.0722);
float random(vec2 at) {
  return fract(sin(dot(at, vec2(12.9898, 78.233)) + seed) * 43758.5453);
}
vec3 lookUp(sampler3D from, vec3 rgb, float steps, vec3 low, vec3 high) {
  vec3 at = clamp((rgb - low) / (high - low), 0.0, 1.0);
  return texture(from, (at * (steps - 1.0) + 0.5) / steps).rgb;
}
vec3 logToLight(vec3 rgb) {
  return mix((rgb * 1023.0 - 95.0) * 0.01125 / 76.2102946929, exp2((rgb * 1023.0 - 420.0) / 261.5 * 3.3219281) * 0.19 - 0.01, greaterThanEqual(rgb, vec3(0.1673609)));
}
vec3 lightToLog(vec3 light) {
  return mix(light * 76.2102946929 / 0.01125 + 95.0, 420.0 + log2(max(light + 0.01, 1e-6) / 0.19) * 0.30103 * 261.5, greaterThanEqual(light, vec3(0.01125))) / 1023.0;
}
/** Averages what looks alike around a point, so edges stay sharp. Grain is mostly in the color, so color gets more. */
vec3 takeOutGrain(vec3 rgb) {
  vec2 pixel = 1.0 / vec2(textureSize(picture, 0));
  float brightness = dot(rgb, LIGHT);
  float light = brightness;
  float lightWeight = 1.0;
  vec3 tint = rgb - brightness;
  float tintWeight = 1.0;
  for (int down = -3; down <= 3; down += 1) {
    for (int across = -3; across <= 3; across += 1) {
      if (down == 0 && across == 0) { continue; }
      vec2 away = vec2(float(across), float(down));
      vec3 near = texture(picture, place + away * pixel).rgb;
      float nearLight = dot(near, LIGHT);
      float apart = nearLight - brightness;
      float distant = dot(away, away);
      float alike = exp(-apart * apart / (2.0 * 0.022 * 0.022 * clean * clean) - distant / 5.0);
      light += nearLight * alike;
      lightWeight += alike;
      vec3 nearTint = near - nearLight;
      vec3 other = nearTint - (rgb - brightness);
      float same = exp(-apart * apart / (2.0 * 0.05 * 0.05) - dot(other, other) / (2.0 * 0.08 * 0.08) - distant / 12.0);
      tint += nearTint * same;
      tintWeight += same;
    }
  }
  return light / lightWeight + mix(rgb - brightness, tint / tintWeight, min(1.0, clean * 1.5));
}
vec3 bend(vec3 rgb, float steepness) {
  const float MIDDLE = 0.42;
  vec3 low = MIDDLE * pow(rgb / MIDDLE, vec3(steepness));
  vec3 high = 1.0 - (1.0 - MIDDLE) * pow((1.0 - rgb) / (1.0 - MIDDLE), vec3(steepness));
  return mix(low, high, greaterThan(rgb, vec3(MIDDLE)));
}
vec3 grade(vec3 rgb) {
  if (matchStrength > 0.0) { rgb = mix(rgb, lookUp(match, rgb, matchSteps, matchFrom, matchTo), matchStrength); }
  if (gains != vec3(1.0)) {
    if (isLog) {
      rgb = clamp(lightToLog(logToLight(rgb) * gains), 0.0, 1.0);
    } else {
      vec3 light = pow(rgb, vec3(2.2)) * gains;
      // What gets too bright rolls off, instead of being cut off
      vec3 over = max(light - 0.7, 0.0);
      light = min(light, 0.7) + 0.3 * over / (over + 0.3);
      rgb = pow(light, vec3(1.0 / 2.2));
    }
  }
  if (cameraStrength > 0.0) { rgb = mix(rgb, lookUp(camera, rgb, cameraSteps, cameraFrom, cameraTo), cameraStrength); }
  rgb = clamp(rgb, 0.0, 1.0);
  float before = dot(rgb, LIGHT);
  float low = 1.0 - before;
  float after = before + tone.y * 0.3 * before * before * before + tone.z * 1.6 * before * low * low * low;
  rgb *= max(after, 0.0) / max(before, 1e-4);
  rgb = rgb + dark * 0.35 * (1.0 - rgb);
  rgb *= 1.0 + bright * 0.5;
  rgb = pow(clamp(rgb, 0.0, 1.0), exp2(-middle));
  if (tone.x != 0.0) { rgb = bend(rgb, exp2(tone.x)); }
  if (hasCurves) {
    vec3 at = (clamp(rgb, 0.0, 1.0) * float(CURVE_STEPS - 1) + 0.5) / float(CURVE_STEPS);
    rgb = vec3(texture(curves, vec2(at.r, 0.5)).r, texture(curves, vec2(at.g, 0.5)).g, texture(curves, vec2(at.b, 0.5)).b);
  }
  float brightness = dot(rgb, LIGHT);
  rgb = clamp(mix(vec3(brightness), rgb, 1.0 + depth), 0.0, 1.0);
  if (tableStrength > 0.0) { rgb = mix(rgb, lookUp(table, rgb, tableSteps, tableFrom, tableTo), tableStrength); }
  return rgb;
}
vec3 develop(vec3 rgb) {
  rgb *= exp2(exposure);
  rgb *= vec3(1.0 + 0.35 * warmth, 1.0 + 0.04 * warmth, 1.0 - 0.35 * warmth);
  // An S curve around the middle, so nothing gets cut off at the ends
  vec3 curved = rgb * rgb * (3.0 - 2.0 * min(rgb, 1.0));
  rgb = contrast >= 0.0 ? mix(rgb, curved, contrast) : mix(rgb, vec3(0.45), -contrast * 0.6);
  float brightness = dot(rgb, LIGHT);
  rgb = mix(vec3(brightness), rgb, 1.0 + saturation);
  float bright = smoothstep(0.0, 1.0, brightness);
  rgb += shadows * (1.0 - bright) + highlights * bright;
  rgb = rgb * (1.0 - 0.35 * fade) + 0.12 * fade;
  vec2 fromMiddle = (onFrame - 0.5) * vec2(min(1.0, ratio), min(1.0, 1.0 / ratio)) * 2.0;
  rgb *= 1.0 - vignette * smoothstep(0.35, 1.35, length(fromMiddle));
  rgb += (random(floor(onFrame * vec2(960.0 * ratio, 960.0))) - 0.5) * 0.14 * grain * (1.0 - 0.6 * bright);
  return clamp(rgb, 0.0, 1.0);
}
float still(float at) {
  return fract(sin(at * 127.1) * 43758.5453);
}
vec4 pick(vec2 at) {
  return texture(picture, clamp(at, inside.xy, inside.zw));
}
/** Points on a spiral, so every distance from the middle gets its share. */
vec4 around(vec2 at, vec2 reach) {
  // Without their alpha, the empty places around letters would make them darker
  vec4 first = pick(at);
  vec4 sum = vec4(first.rgb * first.a, first.a);
  float turn = random(gl_FragCoord.xy) * 0.6;
  for (int index = 1; index < 40; index += 1) {
    float far = sqrt(float(index) / 40.0);
    float angle = float(index) * 2.3999632 + turn;
    vec4 one = pick(at + vec2(cos(angle), sin(angle)) * far * reach);
    sum += vec4(one.rgb * one.a, one.a);
  }
  return vec4(sum.rgb / max(sum.a, 0.0001), sum.a / 40.0);
}
vec4 along(vec2 at, vec2 way) {
  vec4 sum = vec4(0.0);
  for (int index = 0; index < 24; index += 1) {
    sum += pick(at + way * ((float(index) + random(gl_FragCoord.xy)) / 24.0 - 0.5));
  }
  return sum / 24.0;
}
vec4 look(vec2 at) {
  if (soft.x > 0.0) { return around(at, soft); }
  if (blur != vec2(0.0)) { return along(at, blur); }
  return pick(at);
}
vec4 readPicture() {
  vec2 at = place;
  vec2 size = inside.zw - inside.xy;
  float moment = floor(seconds * 14.0);
  if (torn > 0.0) {
    float stripe = floor(onFrame.y * 22.0);
    float moves = step(0.62, still(stripe + moment * 7.0));
    at.x += moves * (still(stripe * 3.0 + moment) - 0.5) * 0.16 * torn * size.x;
  }
  if (tape > 0.0) {
    at.x += (sin(onFrame.y * 34.0 + seconds * 5.0) * 0.0007 + (still(floor(onFrame.y * 240.0) + moment) - 0.5) * 0.0022) * tape * size.x;
    // The line where a worn tape loses its picture for a moment
    float line = fract(seconds * 0.13);
    at.x += smoothstep(0.018, 0.0, abs(onFrame.y - line)) * 0.02 * tape * size.x;
  }
  vec4 texel = look(at);
  if (split > 0.0) {
    float apart = split * 0.009 * size.x;
    texel.r = look(at + vec2(apart, 0.0)).r;
    texel.b = look(at - vec2(apart, 0.0)).b;
  }
  return texel;
}
vec3 decorate(vec3 rgb) {
  if (tape > 0.0) {
    float brightness = dot(rgb, LIGHT);
    rgb = mix(vec3(brightness), rgb, 1.0 - 0.25 * tape) * vec3(1.02, 1.0, 1.03) * (1.0 - 0.12 * tape) + 0.045 * tape;
    rgb *= 1.0 - 0.09 * tape * (0.5 + 0.5 * sin(onFrame.y * 480.0 * 3.14159));
    rgb += (random(floor(onFrame * vec2(420.0 * ratio, 420.0))) - 0.5) * 0.11 * tape;
  }
  if (aged > 0.0) {
    float moment = floor(seconds * 18.0);
    float brightness = dot(rgb, LIGHT);
    rgb = mix(rgb, vec3(brightness) * vec3(1.08, 0.98, 0.80) + vec3(0.035, 0.022, 0.0), 0.75 * aged);
    rgb += (random(floor(onFrame * vec2(700.0 * ratio, 700.0)) + moment) - 0.5) * 0.16 * aged;
    float scratch = still(floor(moment / 5.0) + 3.0);
    float isThere = step(0.55, still(floor(moment / 5.0) + 9.0));
    rgb += isThere * smoothstep(0.0011, 0.0, abs(onFrame.x - scratch - 0.001 * sin(onFrame.y * 9.0 + moment))) * 0.28 * aged;
    vec2 speck = vec2(still(moment + 1.0), still(moment + 2.0));
    float dust = length((onFrame - speck) * vec2(ratio, 1.0)) - 0.0035 * still(moment + 5.0);
    rgb *= 1.0 - smoothstep(0.0015, 0.0, dust) * 0.8 * aged;
    vec2 edge = (onFrame - 0.5) * 2.0;
    rgb *= 1.0 - 0.5 * aged * smoothstep(0.55, 1.5, length(edge));
  }
  if (leak > 0.0) {
    float drift = 0.5 + 0.5 * sin(seconds * 0.55);
    vec2 from = (onFrame - vec2(mix(1.02, 0.86, drift), 0.12 + 0.35 * sin(seconds * 0.31))) * vec2(1.0, 0.62);
    vec2 other = (onFrame - vec2(-0.06, 0.92 - 0.2 * drift)) * vec2(1.0, 0.8);
    vec3 warm = vec3(1.0, 0.42, 0.12) * exp(-dot(from, from) * 7.0) + vec3(1.0, 0.2, 0.22) * 0.65 * exp(-dot(other, other) * 9.0);
    vec3 added = warm * leak * (0.75 + 0.25 * sin(seconds * 1.7));
    rgb = 1.0 - (1.0 - clamp(rgb, 0.0, 1.0)) * (1.0 - clamp(added, 0.0, 1.0));
  }
  return rgb;
}
/** How much of the color work a place gets. */
float getShare() {
  vec2 at = (place - areaPart.xy) / areaPart.zw;
  if (isAreaUpsideDown) { at.y = 1.0 - at.y; }
  float share = texture(mask, at).r;
  if (areaSoft > 0.0) {
    vec2 size = vec2(textureSize(mask, 0));
    vec2 reach = vec2(size.y / size.x, 1.0) * areaSoft;
    float turn = random(gl_FragCoord.xy) * 0.6;
    for (int index = 1; index < 40; index += 1) {
      float angle = float(index) * 2.3999632 + turn;
      share += texture(mask, at + vec2(cos(angle), sin(angle)) * sqrt(float(index) / 40.0) * reach).r;
    }
    share /= 40.0;
  }
  return area == 1 ? share : 1.0 - share;
}
void main() {
  if (reveal == 1 && onFrame.x > revealed * 1.06) { discard; }
  if (reveal == 2 && length((onFrame - 0.5) * vec2(ratio, 1.0)) > revealed * length(vec2(ratio, 1.0)) * 0.51) { discard; }
  if (inWhole.x < crop.x || inWhole.y < crop.y || inWhole.x > crop.z || inWhole.y > crop.w) { discard; }
  float seen = hasMask ? texture(mask, inWhole).r : 1.0;
  if (seen == 0.0) { discard; }
  vec4 texel = readPicture();
  vec3 rgb = clean > 0.0 && soft.x == 0.0 && blur == vec2(0.0) && split == 0.0 && torn == 0.0 && tape == 0.0 ? takeOutGrain(texel.rgb) : texel.rgb;
  vec3 asBefore = rgb;
  if (hasColor) { rgb = grade(rgb); }
  if (hasLook) { rgb = develop(rgb); }
  if (area != 0) { rgb = mix(asBefore, rgb, getShare()); }
  if (glow > 0.0) {
    vec3 halo = around(place, vec2(float(textureSize(picture, 0).y) / float(textureSize(picture, 0).x), 1.0) * 0.035 * (inside.w - inside.y)).rgb;
    if (hasColor) { halo = grade(halo); }
    if (hasLook) { halo = develop(halo); }
    halo *= smoothstep(0.12, 0.85, dot(halo, LIGHT));
    rgb = mix(rgb, 1.0 - (1.0 - rgb * 0.96) * (1.0 - halo), glow);
  }
  rgb = clamp(decorate(rgb), 0.0, 1.0);
  rgb = mix(rgb, vec3(1.0), flash);
  // Skies would show steps in eight bits, and half a step of noise hides them
  if ((hasColor || soft.x > 0.0) && !isOnTheWay) { rgb += (random(gl_FragCoord.xy) + random(gl_FragCoord.yx + 0.5) - 1.0) / 255.0; }
  if (bars > 0.0 && abs(onFrame.y - 0.5) > 0.5 - 0.2 * bars) { rgb = vec3(0.0); }
  if (isLit) { rgb = mix(rgb, vec3(0.05, 0.65, 0.95), 0.5); }
  rgb *= light;
  if (isNarrow) {
    // From 0 to 255 into 16 to 235, where color itself has a little more room than brightness
    float brightness = dot(rgb, LIGHT);
    rgb = (16.0 + 219.0 * brightness + 224.0 * (rgb - brightness)) / 255.0;
  }
  float edge = reveal == 1 ? smoothstep(revealed * 1.06, revealed * 1.06 - 0.05, onFrame.x) : 1.0;
  color = vec4(rgb, texel.a * opacity * edge * seen);
}`;

/** Color work that fits into one go, in the order of these fields. */
export interface ColorStage {
  /** The numbers are log, so light is changed the way a camera would. */
  isLog: boolean;
  /** Makes it look like another camera filmed it. */
  match?: { lut: LutTable; strength: number };
  camera?: { lut: LutTable; strength: number };
  grade?: Grade;
  table?: { lut: LutTable; strength: number };
  look?: LookValues;
  /** Changes only a part of the picture. These never come last, because the last ones are drawn right into the frame. */
  only?: StepArea;
  /** The outline of that part in this picture. */
  mask?: Mask;
}

/** What happens to a clip's colors before its look. */
export interface ItemColor extends ColorStage {
  /** Takes away grain before anything else, from 0 to 1. */
  clean?: number;
  /** What didn't fit has to be done first, each on what the one before it made. */
  before?: ColorStage[];
}

/** One picture of a frame, from the bottom to the top. */
export interface SceneItem extends ItemMotion {
  texture: WebGLTexture;
  width: number;
  height: number;
  /** Pictures made by the graphics chip are stored upside down. */
  isUpsideDown?: boolean;
  /** Only a part of the picture, as x, y, width and height from 0 to 1. */
  part?: readonly [number, number, number, number];
  /** Fills or fits the frame, unless it has a place of its own. */
  fit?: Clip['fit'];
  /** Where it was moved to in the frame. */
  view?: View;
  place?: Place;
  look?: LookValues | null;
  color?: ItemColor | null;
  /** Which part of the picture shows, to take away shaking. */
  steady?: Float32Array | null;
  /** The same picture, large and blurred, is behind it. */
  hasBackdrop?: boolean;
  /** Only this part of the picture shows. */
  mask?: Mask;
  /** How much of it is gone at every side. */
  crop?: Crop;
  /** Someone is choosing it right now. */
  isLit?: boolean;
}

/** What transitions and effects do to a picture. Distances are parts of the frame. */
export interface ItemMotion {
  opacity?: number;
  zoom?: number;
  /** Moves it across and down. */
  shift?: readonly [number, number];
  /** How bright it is, where 1 is normal, and how much of it is white. */
  light?: number;
  flash?: number;
  /** Blurs along one direction, like a quick move, or all around. */
  blur?: readonly [number, number];
  soft?: number;
  /** Only a part of it shows yet. */
  reveal?: { kind: 'side' | 'circle'; part: number };
  /** The rest go from 0 to 1: red and blue apart, moved stripes, a glow, warm light from the side, old film, a tape and bars above and below. */
  split?: number;
  torn?: number;
  glow?: number;
  leak?: number;
  aged?: number;
  tape?: number;
  bars?: number;
  /** For what moves by itself. */
  seconds?: number;
}

const NUMBERS = ['exposure', 'contrast', 'saturation', 'warmth', 'fade', 'vignette', 'grain'] as const;
const EXTRAS = ['flash', 'split', 'torn', 'glow', 'leak', 'aged', 'tape', 'bars', 'seconds'] as const;
const WHOLE = [0, 0, 1, 1] as const;
const NOTHING = [0, 0, 0] as const;
const AS_IT_IS = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
/** Every kind of table needs a place of its own on the graphics chip. */
const [CAMERA_UNIT, TABLE_UNIT, CURVES_UNIT] = [1, 2, 3];
/** After the three that the painter uses for our own decoder. */
const MATCH_UNIT = 7;
const MASK_UNIT = 8;
const PASSING_TABLES = 8;
/** How far a very soft edge goes, as a part of the picture's height. */
const SOFTEST_AREA = 0.12;

/** How much light each color gets. Warmth and tint keep the picture as bright as it was. */
const getGains = ({ exposure = 0, warmth = 0, tint = 0 }: Grade): [number, number, number] => {
  const gains = [2 ** (warmth * 0.7), 2 ** (-tint * 0.4), 2 ** (-warmth * 0.7)];
  const scale = 2 ** exposure / (0.2126 * gains[0] + 0.7152 * gains[1] + 0.0722 * gains[2]);
  return [gains[0] * scale, gains[1] * scale, gains[2] * scale];
};

/** Where a picture's corners go, column by column. */
const placePicture = ({ width, height, part = WHOLE, fit = 'fill', view, place, zoom = 1 }: SceneItem, ratio: number): Float32Array => {
  const shape = (width * part[2]) / (height * part[3]) / ratio;
  if (place) {
    const angle = (place.turn * Math.PI) / 180;
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const [across, down] = [place.size * zoom, (place.size * zoom) / shape];
    // Turning happens in real distances, where the frame's sides aren't equally long
    return new Float32Array([across * cos, across * sin * ratio, 0, (-down * sin) / ratio, down * cos, 0, place.x, place.y, 1]);
  }
  if (view) {
    return getViewTransform(shape * ratio, ratio, fit, view, zoom);
  }
  const isWide = shape > 1 === (fit === 'fill');
  return new Float32Array([(isWide ? shape : 1) * zoom, 0, 0, 0, (isWide ? 1 : 1 / shape) * zoom, 0, 0.5, 0.5, 1]);
};

const getTransform = (item: SceneItem, ratio: number): Float32Array => {
  const transform = placePicture(item, ratio);
  transform[6] += item.shift?.[0] ?? 0;
  transform[7] += item.shift?.[1] ?? 0;
  return transform;
};

/** Which place of its picture shows at a place of the frame. */
export const findInPicture = (item: Pick<SceneItem, 'width' | 'height' | 'fit' | 'view' | 'zoom' | 'shift' | 'steady'>, ratio: number, { x, y }: Point): Point => {
  const [a, b, , c, d, , left, top] = getTransform(item as SceneItem, ratio);
  const [across, down] = [x - left, y - top];
  const size = a * d - b * c;
  const corner = { x: (d * across - c * down) / size + 0.5, y: (a * down - b * across) / size + 0.5 };
  const steady = item.steady ?? AS_IT_IS;
  return { x: steady[0] * corner.x + steady[3] * corner.y + steady[6], y: steady[1] * corner.x + steady[4] * corner.y + steady[7] };
};

/** Unpacks one picture of a cutout. */
export const readMask = ({ cutout, index }: Mask): Uint8Array => {
  const { masks, starts, width, height } = cutout;
  const pixels = new Uint8Array(width * height);
  let to = 0;
  readRuns(masks, starts[index], starts[index + 1] ?? masks.length, (value, length) => {
    if (length === 1) {
      pixels[to] = value;
    } else {
      pixels.fill(value, to, to + length);
    }
    to += length;
  });
  return pixels;
};

/** The short side of what's behind a picture. It's so blurred that more pixels wouldn't show. */
const BACKDROP_SIZE = 90;

export interface Compositor {
  /** Draws a whole frame. Light goes from 0, which is black, to 1. */
  draw: (items: SceneItem[], light: number, seed: number) => void;
}

/** Puts pictures, titles and looks together. It shares the graphics chip with the painter, and leaves everything as it was. */
export const createCompositor = (gl: WebGL2RenderingContext, isNarrow: boolean): Compositor => {
  const before: WebGLProgram | null = gl.getParameter(gl.CURRENT_PROGRAM);
  const program = gl.createProgram();
  [
    { type: gl.VERTEX_SHADER, source: VERTEX },
    { type: gl.FRAGMENT_SHADER, source: FRAGMENT },
  ].forEach(({ type, source }) => {
    const shader = gl.createShader(type);
    if (shader) {
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
  });
  // The painter's corners are in the first place too
  gl.bindAttribLocation(program, 0, 'corner');
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
    throw new Error(gl.getProgramInfoLog(program) ?? 'The video preview could not start.');
  }
  const places = new Map<string, WebGLUniformLocation | null>();
  const at = (name: string) => {
    const place = places.get(name) ?? gl.getUniformLocation(program, name);
    places.set(name, place);
    return place;
  };
  const tables = new Map<LutTable, WebGLTexture>();
  let curves: { of: Curves; texture: WebGLTexture } | null = null;
  const setUp = (kind: number) => {
    [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R].forEach((key) => gl.texParameteri(kind, key, gl.CLAMP_TO_EDGE));
    [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER].forEach((key) => gl.texParameteri(kind, key, gl.LINEAR));
  };
  const useLut = (unit: number, name: 'match' | 'camera' | 'table', used: ItemColor['match']) => {
    gl.uniform1f(at(`${name}Strength`), used?.strength ?? 0);
    if (!used) {
      return;
    }
    const { lut } = used;
    const { size, values, from, to } = lut;
    const known = tables.get(lut);
    if (lut.isPassing) {
      // The one that wasn't used for the longest time is the first one
      tables.delete(lut);
      const passing = [...tables.keys()].filter(({ isPassing }) => isPassing);
      passing.slice(0, Math.max(0, passing.length - PASSING_TABLES)).forEach((old) => {
        gl.deleteTexture(tables.get(old) ?? null);
        tables.delete(old);
      });
    }
    const texture = known ?? gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_3D, texture);
    if (!known) {
      const colors = new Float32Array(size ** 3 * 4);
      for (let index = 0; index < size ** 3; index += 1) {
        colors.set(values.subarray(index * 3, index * 3 + 3), index * 4);
      }
      gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA16F, size, size, size, 0, gl.RGBA, gl.FLOAT, colors);
      setUp(gl.TEXTURE_3D);
    }
    tables.set(lut, texture);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1f(at(`${name}Steps`), size);
    gl.uniform3f(at(`${name}From`), ...from);
    gl.uniform3f(at(`${name}To`), ...to);
  };
  const useCurves = (of: Curves | undefined) => {
    gl.uniform1i(at('hasCurves'), of ? 1 : 0);
    if (!of) {
      return;
    }
    gl.activeTexture(gl.TEXTURE0 + CURVES_UNIT);
    curves ??= { of, texture: gl.createTexture() };
    gl.bindTexture(gl.TEXTURE_2D, curves.texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, CURVE_STEPS, 1, 0, gl.RGBA, gl.FLOAT, getCurveTable(of));
    setUp(gl.TEXTURE_2D);
    gl.activeTexture(gl.TEXTURE0);
  };
  let mask: { of: Mask; texture: WebGLTexture } | null = null;
  const loadMask = (of: Mask) => {
    const isNew = mask?.of.cutout !== of.cutout || mask.of.index !== of.index;
    gl.activeTexture(gl.TEXTURE0 + MASK_UNIT);
    mask = { of, texture: mask?.texture ?? gl.createTexture() };
    gl.bindTexture(gl.TEXTURE_2D, mask.texture);
    if (isNew) {
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, of.cutout.width, of.cutout.height, 0, gl.RED, gl.UNSIGNED_BYTE, readMask(of));
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      setUp(gl.TEXTURE_2D);
    }
    gl.activeTexture(gl.TEXTURE0);
  };
  const useMask = (of: Mask | undefined) => {
    gl.uniform1i(at('hasMask'), of ? 1 : 0);
    if (of) {
      loadMask(of);
    }
  };
  /** The outline is for the filmed picture, which can be only a part of the texture. */
  const useArea = ({ only, mask: of }: ColorStage, { part = WHOLE, isUpsideDown = false }: SceneItem) => {
    gl.uniform1i(at('area'), of && only ? (only.isAround ? 2 : 1) : 0);
    if (of && only) {
      loadMask(of);
      gl.uniform1f(at('areaSoft'), only.softness * SOFTEST_AREA);
      gl.uniform4f(at('areaPart'), part[0], part[1], part[2], part[3]);
      gl.uniform1i(at('isAreaUpsideDown'), isUpsideDown ? 1 : 0);
    }
  };
  const useColor = (color: ItemColor | null | undefined) => {
    gl.uniform1i(at('hasColor'), color ? 1 : 0);
    gl.uniform1f(at('clean'), color?.clean ?? 0);
    if (!color) {
      return;
    }
    const { grade = {}, match, camera, table, isLog } = color;
    gl.uniform1i(at('isLog'), isLog ? 1 : 0);
    const [red, green, blue] = grade.exposure || grade.warmth || grade.tint ? getGains(grade) : [1, 1, 1];
    gl.uniform3f(at('gains'), red, green, blue);
    gl.uniform4f(at('tone'), grade.contrast ?? 0, grade.highlights ?? 0, grade.shadows ?? 0, 0);
    gl.uniform1f(at('depth'), grade.saturation ?? 0);
    gl.uniform3f(at('dark'), ...(grade.dark ?? NOTHING));
    gl.uniform3f(at('middle'), ...(grade.middle ?? NOTHING));
    gl.uniform3f(at('bright'), ...(grade.bright ?? NOTHING));
    useLut(MATCH_UNIT, 'match', match);
    useLut(CAMERA_UNIT, 'camera', camera);
    useLut(TABLE_UNIT, 'table', table);
    useCurves(grade.curves);
  };
  const corners = gl.createBuffer();
  const setCorners = () => {
    gl.bindBuffer(gl.ARRAY_BUFFER, corners);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  };
  const drawItem = (item: SceneItem, light: number, ratio: number) => {
    const { texture, width, height, part = WHOLE, isUpsideDown = false, opacity = 1, place, look, color, steady, blur, soft = 0, reveal } = item;
    useColor(color);
    useMask(item.mask);
    gl.uniform1i(at('isLit'), item.isLit ? 1 : 0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    const toFrame = getTransform(item, ratio);
    gl.uniformMatrix3fv(at('toFrame'), false, toFrame);
    gl.uniform4f(at('part'), part[0], part[1], part[2], part[3]);
    gl.uniform4f(at('inside'), part[0] + 0.5 / width, part[1] + 0.5 / height, part[0] + part[2] - 0.5 / width, part[1] + part[3] - 0.5 / height);
    const { crop } = item;
    // Without a crop, nothing at the very edge may get lost
    gl.uniform4f(at('crop'), crop?.left || -9, crop?.top || -9, crop?.right ? 1 - crop.right : 9, crop?.bottom ? 1 - crop.bottom : 9);
    gl.uniformMatrix3fv(at('steady'), false, steady ?? AS_IT_IS);
    gl.uniform1i(at('isUpsideDown'), isUpsideDown ? 1 : 0);
    gl.uniform1f(at('opacity'), opacity * (place?.opacity ?? 1));
    gl.uniform1f(at('light'), light * (item.light ?? 1));
    // Distances on the frame, as distances in the picture
    const [across, down] = [Math.hypot(toFrame[0], toFrame[1] / ratio), Math.hypot(toFrame[3] * ratio, toFrame[4])].map((size) => Math.max(size, 0.01));
    gl.uniform2f(at('blur'), ((blur?.[0] ?? 0) / across) * part[2], ((blur?.[1] ?? 0) / down) * part[3]);
    gl.uniform2f(at('soft'), (soft / ratio / across) * part[2], (soft / down) * part[3]);
    gl.uniform1i(at('reveal'), reveal ? (reveal.kind === 'side' ? 1 : 2) : 0);
    gl.uniform1f(at('revealed'), reveal?.part ?? 1);
    EXTRAS.forEach((name) => gl.uniform1f(at(name), item[name] ?? 0));
    gl.uniform1i(at('hasLook'), look ? 1 : 0);
    if (look) {
      NUMBERS.forEach((name) => gl.uniform1f(at(name), look[name]));
      gl.uniform3f(at('shadows'), ...look.shadows);
      gl.uniform3f(at('highlights'), ...look.highlights);
    }
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };
  let passes: { texture: WebGLTexture; framebuffer: WebGLFramebuffer; width: number; height: number }[] = [];
  const canKeepMore = Boolean(gl.getExtension('EXT_color_buffer_float') ?? gl.getExtension('EXT_color_buffer_half_float'));
  const getPass = (index: number, width: number, height: number) => {
    const known = passes[index];
    if (known?.width === width && known.height === height) {
      return known;
    }
    if (known) {
      gl.deleteTexture(known.texture);
      gl.deleteFramebuffer(known.framebuffer);
    }
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, canKeepMore ? gl.RGBA16F : gl.RGBA8, width, height);
    setUp(gl.TEXTURE_2D);
    const framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    passes[index] = { texture, framebuffer, width, height };
    return passes[index];
  };
  /** Does the color work that doesn't fit into the last go, on a copy of the whole picture. */
  const developFirst = (item: SceneItem, ratio: number): SceneItem => {
    const { color, width, height } = item;
    if (!color?.before?.length) {
      return item;
    }
    const target: WebGLFramebuffer | null = gl.getParameter(gl.FRAMEBUFFER_BINDING);
    const viewport: Int32Array = gl.getParameter(gl.VIEWPORT);
    const own = width / height;
    gl.disable(gl.BLEND);
    gl.uniform1i(at('isNarrow'), 0);
    gl.uniform1i(at('isOnTheWay'), 1);
    gl.uniform1f(at('ratio'), own);
    gl.viewport(0, 0, width, height);
    const texture = color.before.reduce((from, stage, index) => {
      const pass = getPass(index % 2, width, height);
      gl.bindFramebuffer(gl.FRAMEBUFFER, pass.framebuffer);
      useArea(stage, item);
      drawItem({ texture: from, width, height, isUpsideDown: true, color: { ...stage, clean: index === 0 ? color.clean : undefined }, look: stage.look }, 1, own);
      return pass.texture;
    }, item.texture);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.viewport(viewport[0], viewport[1], viewport[2], viewport[3]);
    gl.uniform1f(at('ratio'), ratio);
    gl.uniform1i(at('isOnTheWay'), 0);
    gl.uniform1i(at('area'), 0);
    gl.uniform1i(at('isNarrow'), isNarrow ? 1 : 0);
    gl.enable(gl.BLEND);
    return { ...item, texture, color: { ...color, before: undefined, clean: undefined } };
  };
  let small: { texture: WebGLTexture; framebuffer: WebGLFramebuffer; width: number; height: number }[] = [];
  const getSmall = (ratio: number) => {
    const width = Math.round(ratio > 1 ? BACKDROP_SIZE * ratio : BACKDROP_SIZE);
    const height = Math.round(ratio > 1 ? BACKDROP_SIZE : BACKDROP_SIZE / ratio);
    if (small[0]?.width !== width || small[0].height !== height) {
      small.forEach(({ texture, framebuffer }) => {
        gl.deleteTexture(texture);
        gl.deleteFramebuffer(framebuffer);
      });
      small = [0, 1].map(() => {
        const texture = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T].forEach((key) => gl.texParameteri(gl.TEXTURE_2D, key, gl.CLAMP_TO_EDGE));
        [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER].forEach((key) => gl.texParameteri(gl.TEXTURE_2D, key, gl.LINEAR));
        const framebuffer = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
        return { texture, framebuffer, width, height };
      });
    }
    return small;
  };
  /** The picture fills a tiny frame first, so a wide blur costs almost nothing. */
  const drawBackdrop = (item: SceneItem, light: number, ratio: number) => {
    const target: WebGLFramebuffer | null = gl.getParameter(gl.FRAMEBUFFER_BINDING);
    const viewport: Int32Array = gl.getParameter(gl.VIEWPORT);
    const [first, second] = getSmall(ratio);
    const { texture, width, height, part, isUpsideDown, look, color, steady, opacity, shift, reveal, flash, light: own = 1 } = item;
    gl.uniform1i(at('isNarrow'), 0);
    gl.viewport(0, 0, first.width, first.height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, first.framebuffer);
    drawItem({ texture, width, height, part, isUpsideDown, look, color, steady, fit: 'fill', zoom: 1.15, soft: 0.05 }, 1, ratio);
    const blurred = { width: first.width, height: first.height, isUpsideDown: true, fit: 'fill', soft: 0.09 } as const;
    gl.bindFramebuffer(gl.FRAMEBUFFER, second.framebuffer);
    drawItem({ ...blurred, texture: first.texture }, 1, ratio);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.viewport(viewport[0], viewport[1], viewport[2], viewport[3]);
    gl.uniform1i(at('isNarrow'), isNarrow ? 1 : 0);
    // A little darker, so the picture in front stays the main thing
    drawItem({ ...blurred, soft: 0.03, texture: second.texture, opacity, shift, reveal, flash, light: own * 0.72 }, light, ratio);
  };
  const oldCorners: WebGLBuffer | null = gl.getParameter(gl.ARRAY_BUFFER_BINDING);
  gl.bindBuffer(gl.ARRAY_BUFFER, corners);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, oldCorners);
  gl.useProgram(before);

  return {
    draw: (items, light, seed) => {
      const { width, height } = gl.canvas;
      const ratio = width / height;
      const painterProgram: WebGLProgram | null = gl.getParameter(gl.CURRENT_PROGRAM);
      const painterCorners: WebGLBuffer | null = gl.getParameter(gl.ARRAY_BUFFER_BINDING);
      gl.useProgram(program);
      setCorners();
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.uniform1i(at('isNarrow'), isNarrow ? 1 : 0);
      gl.uniform1f(at('ratio'), ratio);
      gl.uniform1f(at('seed'), seed % 97);
      gl.uniform1i(at('match'), MATCH_UNIT);
      gl.uniform1i(at('camera'), CAMERA_UNIT);
      gl.uniform1i(at('table'), TABLE_UNIT);
      gl.uniform1i(at('curves'), CURVES_UNIT);
      gl.uniform1i(at('mask'), MASK_UNIT);
      items.forEach((source) => {
        const item = developFirst(source, ratio);
        if (item.hasBackdrop) {
          drawBackdrop(item, light, ratio);
        }
        drawItem(item, light, ratio);
      });
      gl.disable(gl.BLEND);
      gl.useProgram(painterProgram);
      gl.bindBuffer(gl.ARRAY_BUFFER, painterCorners);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    },
  };
};
