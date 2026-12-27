import type { Lut } from './cube';
import { CURVE_STEPS, getCurveTable } from './grade';
import type { LookValues } from './looks';
import type { Clip, Curves, Grade, Place } from './types';

const VERTEX = `#version 300 es
in vec2 corner;
uniform mat3 toFrame;
uniform vec4 part;
uniform bool isUpsideDown;
uniform mat3 steady;
out vec2 place;
out vec2 onFrame;
void main() {
  vec2 at = (steady * vec3(corner, 1.0)).xy;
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
void main() {
  vec4 texel = texture(picture, place);
  vec3 rgb = clean > 0.0 ? takeOutGrain(texel.rgb) : texel.rgb;
  if (hasColor) { rgb = grade(rgb); }
  if (hasLook) { rgb = develop(rgb); }
  // Skies would show steps in eight bits, and half a step of noise hides them
  if (hasColor) { rgb += (random(gl_FragCoord.xy) + random(gl_FragCoord.yx + 0.5) - 1.0) / 255.0; }
  rgb *= light;
  if (isNarrow) {
    // From 0 to 255 into 16 to 235, where color itself has a little more room than brightness
    float brightness = dot(rgb, LIGHT);
    rgb = (16.0 + 219.0 * brightness + 224.0 * (rgb - brightness)) / 255.0;
  }
  color = vec4(rgb, texel.a * opacity);
}`;

/** What happens to a clip's colors before its look. */
export interface ItemColor {
  /** The numbers are log, so light is changed the way a camera would. */
  isLog: boolean;
  camera?: { lut: Lut; strength: number };
  grade?: Grade;
  table?: { lut: Lut; strength: number };
}

/** One picture of a frame, from the bottom to the top. */
export interface SceneItem {
  texture: WebGLTexture;
  width: number;
  height: number;
  /** Pictures made by the graphics chip are stored upside down. */
  isUpsideDown?: boolean;
  /** Only a part of the picture, as x, y, width and height from 0 to 1. */
  part?: readonly [number, number, number, number];
  /** Fills or fits the frame, unless it has a place of its own. */
  fit?: Clip['fit'];
  place?: Place;
  zoom?: number;
  opacity?: number;
  look?: LookValues | null;
  color?: ItemColor | null;
  /** Which part of the picture shows, to take away shaking. */
  steady?: Float32Array | null;
}

const NUMBERS = ['exposure', 'contrast', 'saturation', 'warmth', 'fade', 'vignette', 'grain'] as const;
const WHOLE = [0, 0, 1, 1] as const;
const NOTHING = [0, 0, 0] as const;
const AS_IT_IS = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
/** Every kind of table needs a place of its own on the graphics chip. */
const [CAMERA_UNIT, TABLE_UNIT, CURVES_UNIT] = [1, 2, 3];

/** How much light each color gets. Warmth and tint keep the picture as bright as it was. */
const getGains = ({ exposure = 0, warmth = 0, tint = 0 }: Grade): [number, number, number] => {
  const gains = [2 ** (warmth * 0.7), 2 ** (-tint * 0.4), 2 ** (-warmth * 0.7)];
  const scale = 2 ** exposure / (0.2126 * gains[0] + 0.7152 * gains[1] + 0.0722 * gains[2]);
  return [gains[0] * scale, gains[1] * scale, gains[2] * scale];
};

/** Where a picture's corners go, column by column. */
const getTransform = ({ width, height, part = WHOLE, fit = 'fill', place, zoom = 1 }: SceneItem, ratio: number): Float32Array => {
  const shape = (width * part[2]) / (height * part[3]) / ratio;
  if (place) {
    const angle = (place.turn * Math.PI) / 180;
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const [across, down] = [place.size * zoom, (place.size * zoom) / shape];
    // Turning happens in real distances, where the frame's sides aren't equally long
    return new Float32Array([across * cos, across * sin * ratio, 0, (-down * sin) / ratio, down * cos, 0, place.x, place.y, 1]);
  }
  const isWide = shape > 1 === (fit === 'fill');
  return new Float32Array([(isWide ? shape : 1) * zoom, 0, 0, 0, (isWide ? 1 : 1 / shape) * zoom, 0, 0.5, 0.5, 1]);
};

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
  const tables = new Map<Lut, WebGLTexture>();
  let curves: { of: Curves; texture: WebGLTexture } | null = null;
  const setUp = (kind: number) => {
    [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R].forEach((key) => gl.texParameteri(kind, key, gl.CLAMP_TO_EDGE));
    [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER].forEach((key) => gl.texParameteri(kind, key, gl.LINEAR));
  };
  const useLut = (unit: number, name: 'camera' | 'table', used: ItemColor['camera']) => {
    gl.uniform1f(at(`${name}Strength`), used?.strength ?? 0);
    if (!used) {
      return;
    }
    const { lut } = used;
    const { size, values, from, to } = lut;
    const known = tables.get(lut);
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
      tables.set(lut, texture);
    }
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
  const useColor = (color: ItemColor | null | undefined) => {
    gl.uniform1i(at('hasColor'), color ? 1 : 0);
    gl.uniform1f(at('clean'), color?.grade?.clean ?? 0);
    if (!color) {
      return;
    }
    const { grade = {}, camera, table, isLog } = color;
    gl.uniform1i(at('isLog'), isLog ? 1 : 0);
    const [red, green, blue] = grade.exposure || grade.warmth || grade.tint ? getGains(grade) : [1, 1, 1];
    gl.uniform3f(at('gains'), red, green, blue);
    gl.uniform4f(at('tone'), grade.contrast ?? 0, grade.highlights ?? 0, grade.shadows ?? 0, 0);
    gl.uniform1f(at('depth'), grade.saturation ?? 0);
    gl.uniform3f(at('dark'), ...(grade.dark ?? NOTHING));
    gl.uniform3f(at('middle'), ...(grade.middle ?? NOTHING));
    gl.uniform3f(at('bright'), ...(grade.bright ?? NOTHING));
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
      gl.uniform1f(at('light'), light);
      gl.uniform1f(at('ratio'), ratio);
      gl.uniform1f(at('seed'), seed % 97);
      gl.uniform1i(at('camera'), CAMERA_UNIT);
      gl.uniform1i(at('table'), TABLE_UNIT);
      gl.uniform1i(at('curves'), CURVES_UNIT);
      items.forEach((item) => {
        const { texture, part = WHOLE, isUpsideDown = false, opacity = 1, place, look, color, steady } = item;
        useColor(color);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.uniformMatrix3fv(at('toFrame'), false, getTransform(item, ratio));
        gl.uniform4f(at('part'), part[0], part[1], part[2], part[3]);
        gl.uniformMatrix3fv(at('steady'), false, steady ?? AS_IT_IS);
        gl.uniform1i(at('isUpsideDown'), isUpsideDown ? 1 : 0);
        gl.uniform1f(at('opacity'), opacity * (place?.opacity ?? 1));
        gl.uniform1i(at('hasLook'), look ? 1 : 0);
        if (look) {
          NUMBERS.forEach((name) => gl.uniform1f(at(name), look[name]));
          gl.uniform3f(at('shadows'), ...look.shadows);
          gl.uniform3f(at('highlights'), ...look.highlights);
        }
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      });
      gl.disable(gl.BLEND);
      gl.useProgram(painterProgram);
      gl.bindBuffer(gl.ARRAY_BUFFER, painterCorners);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    },
  };
};
