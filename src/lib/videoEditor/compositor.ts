import type { LookValues } from './looks';
import type { Clip, Place } from './types';

const VERTEX = `#version 300 es
in vec2 corner;
uniform mat3 toFrame;
uniform vec4 part;
uniform bool isUpsideDown;
out vec2 place;
out vec2 onFrame;
void main() {
  vec2 inPicture = isUpsideDown ? vec2(corner.x, 1.0 - corner.y) : corner;
  place = part.xy + inPicture * part.zw;
  vec2 position = (toFrame * vec3(corner - 0.5, 1.0)).xy;
  onFrame = position;
  gl_Position = vec4(position * vec2(2.0, -2.0) + vec2(-1.0, 1.0), 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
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
out vec4 color;
const vec3 LIGHT = vec3(0.2126, 0.7152, 0.0722);
float random(vec2 at) {
  return fract(sin(dot(at, vec2(12.9898, 78.233)) + seed) * 43758.5453);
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
  vec3 rgb = hasLook ? develop(texel.rgb) : texel.rgb;
  rgb *= light;
  if (isNarrow) {
    // From 0 to 255 into 16 to 235, where color itself has a little more room than brightness
    float brightness = dot(rgb, LIGHT);
    rgb = (16.0 + 219.0 * brightness + 224.0 * (rgb - brightness)) / 255.0;
  }
  color = vec4(rgb, texel.a * opacity);
}`;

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
}

const NUMBERS = ['exposure', 'contrast', 'saturation', 'warmth', 'fade', 'vignette', 'grain'] as const;
const WHOLE = [0, 0, 1, 1] as const;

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
      items.forEach((item) => {
        const { texture, part = WHOLE, isUpsideDown = false, opacity = 1, place, look } = item;
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.uniformMatrix3fv(at('toFrame'), false, getTransform(item, ratio));
        gl.uniform4f(at('part'), part[0], part[1], part[2], part[3]);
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
