export const VERTEX_SHADER = `#version 300 es
in vec2 aPosition;
out vec2 vUv;

void main() {
  vUv = vec2(aPosition.x * 0.5 + 0.5, 0.5 - aPosition.y * 0.5);
  gl_Position = vec4(aPosition, 0.0, 1.0);
}
`;

/** Where a shader reads the photo from: a normal picture, RAW sensor data, or what the detail step made of either. */
export type PhotoSource = 'bitmap' | 'raw' | 'detail-bitmap' | 'detail-raw';

const getSourceDefines = (source: PhotoSource): string =>
  [
    source === 'raw' || source === 'detail-raw' ? '#define RAW' : '',
    source === 'detail-bitmap' || source === 'detail-raw' ? '#define DETAIL' : '',
  ].join('\n');

const TO_LINEAR = `
vec3 toLinear(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}
`;

// Every step reads only its own pixel and a map of the whole photo, which is what lets export run in tiles without seams.
export const createFragmentShader = (source: PhotoSource, hasMasks: boolean, isCover = false): string => `#version 300 es
${getSourceDefines(source)}
${isCover ? '#define COVER' : ''}
${hasMasks ? '#define MASKS' : ''}
precision highp float;
precision highp sampler3D;

#if defined(RAW) && !defined(DETAIL)
uniform highp usampler2D uImage;
uniform float uGain;
#else
uniform sampler2D uImage;
#endif
#ifdef MASKS
// The same values as below, but worked out for each pixel from the photo's sliders and its masks.
float uExposure, uContrast, uHighlights, uShadows, uWhites, uBlacks, uTemperature, uTint, uVibrance, uSaturation;
uniform vec4 uBase[5];
uniform int uMaskCount;
/** Five for each mask, holding its sliders in the same order as uBase. */
uniform vec4 uMaskAmounts[40];
/** Linear: start and end. Radial: center and radius. Color: the color and its reach. Brightness: from and to. */
uniform vec4 uMaskShapes[8];
/** Kind (0 linear, 1 radial, 2 brush, 3 color, 4 brightness), softness, 1 when inverted, and the layer of a brush. */
uniform vec4 uMaskInfo[8];
uniform mediump sampler2DArray uBrushes;
uniform int uShownMask;
uniform int uLitMask;
uniform float uMaskLight;
/** The background out of focus, and how far out of focus it is there. */
uniform bool uHasBlur;
uniform sampler2D uBackdrop;
/** How far out of focus this pixel should be, and how much of it comes from the blurred background. */
float blurAmount;
float blurShare = 0.0;
/** Clarity, texture, dehaze and sharpness that masks add here. */
vec4 maskDetail;
/** Which way the new color lies, and how strong it is. */
vec3 newColor;
#else
uniform float uExposure;
uniform float uContrast;
uniform float uHighlights;
uniform float uShadows;
uniform float uWhites;
uniform float uBlacks;
uniform float uTemperature;
uniform float uTint;
uniform float uVibrance;
uniform float uSaturation;
#endif
#ifdef RAW
uniform bool uHasLook;
uniform mat3 uLookColor;
uniform float uLookTone[33];
#endif
/** Clarity, texture and dehaze, and the brightness that haze fades to. */
uniform bool uHasEffects;
uniform vec4 uEffects;
/** Brightness nearby, brightness further around, and how much is haze, for the whole photo. */
uniform highp sampler2D uAround;
uniform float uVignette;
/** The middle of the crop and which way it is turned, then half its size. */
uniform vec4 uCropPlace;
uniform vec2 uCropHalf;
uniform bool uHasGrade;
/** How far shadows, midtones and highlights move toward a color. */
uniform vec2 uGrade[3];
uniform bool uHasMixer;
uniform vec3 uMixer[8];
uniform bool uHasCurve;
uniform sampler2D uCurve;
/** The photo's light after it was scattered, and how much of the light is. */
uniform sampler2D uGlowMap;
uniform float uGlow;
/** A table of colors, how many steps it has, and what its first and last step stand for. */
uniform sampler3D uLut;
uniform float uLutStrength;
uniform float uLutSteps;
uniform vec3 uLutFrom;
uniform vec3 uLutTo;
uniform vec3 uSplit;
uniform bool uMarkLost;
/** Which part of the photo this is: its corner and its size, from 0 to 1. */
uniform vec4 uPiece;
/** Width and height as shares of the longest side. */
uniform vec2 uAspect;
/** How strong, how many grains fit along the longest side, and how many grains wide a pixel is. */
uniform vec3 uGrain;

in vec2 vUv;
out vec4 outColor;

const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);

${TO_LINEAR}
vec3 toSrgb(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}

vec3 whiteBalance(vec3 c) {
  vec3 gain = exp2(vec3(uTemperature * 0.4, -uTint * 0.3, -uTemperature * 0.4));
  return c * gain / dot(gain, LUMA);
}

float softShoulder(float p) {
  const float knee = 0.8;
  if (p <= knee) {
    return p;
  }
  return knee + (1.0 - knee) * (1.0 - exp(-(p - knee) / (1.0 - knee)));
}

#ifdef RAW
float readLookTone(float p) {
  float position = clamp(p, 0.0, 1.0) * 32.0;
  int index = min(int(position), 31);
  return mix(uLookTone[index], uLookTone[index + 1], position - float(index));
}
#endif

// Each step only ever rises with p, so stacked sliders cannot invert tones.
float toneCurve(float p) {
#ifdef RAW
  // RAW holds detail brighter than white; pull it back into range before the shoulder flattens it.
  float over = max(p - 0.5, 0.0);
  p = min(p, 0.5) + over / (1.0 + max(-uHighlights, 0.0) * 1.2 * over);
  p = softShoulder(p);
  p = mix(p, p * p * (3.0 - 2.0 * p), 0.3);
  if (uHasLook) {
    p = readLookTone(p);
  }
#else
  p = mix(p, softShoulder(p), smoothstep(0.0, 1.0, uExposure));
#endif

  float s = clamp(p, 0.0, 1.0);
  p += uShadows * 0.1 * 9.48 * s * pow(1.0 - s, 3.0);

  float h = clamp(p, 0.0, 1.0);
  p += uHighlights * 0.1 * 9.48 * pow(h, 3.0) * (1.0 - h);

  p *= 1.0 + uWhites * 0.2;

  float black = abs(uBlacks) * 0.12;
  p = uBlacks >= 0.0 ? mix(black, 1.0, p) : (p - black) / (1.0 - black);
  p = clamp(p, 0.0, 1.0);

  return uContrast >= 0.0
    ? mix(p, p * p * (3.0 - 2.0 * p), uContrast)
    : mix(p, 0.5 + (p - 0.5) * 0.5, -uContrast);
}

vec3 applyTone(vec3 c) {
  float luma = dot(c, LUMA);
  float target = pow(toneCurve(pow(luma, 1.0 / 2.2)), 2.2);
  vec3 scaled = c * (target / max(luma, 1e-5));

  // Near-black pixels have no usable color to scale, so lift them as neutral gray.
  return mix(vec3(target), scaled, smoothstep(0.0, 0.002, luma));
}

// Blends hard clipping with desaturation so bright colors neither shift hue nor turn flat white.
vec3 fitHighlights(vec3 c) {
  float peak = max(c.r, max(c.g, c.b));
  if (peak <= 1.0) {
    return c;
  }
  float luma = min(dot(c, LUMA), 1.0);
  vec3 desaturated = luma + (c - luma) * (1.0 - luma) / max(peak - luma, 1e-5);
  return mix(min(c, 1.0), clamp(desaturated, 0.0, 1.0), 0.5);
}

vec3 applySaturation(vec3 c) {
  float chroma = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
  float amount = max(0.0, 1.0 + uSaturation + uVibrance * 0.7 * (1.0 - chroma));
  return mix(vec3(dot(c, LUMA)), c, amount);
}

// Where red, orange, yellow, green, aqua, blue, purple and magenta sit on the OKLCH color wheel.
const float MIXER_HUES[8] = float[8](29.0, 60.0, 105.0, 142.0, 195.0, 253.0, 300.0, 345.0);

// Fades from each color's settings to the next one's, so no hard line appears between two colors.
vec3 mixerAt(float hue) {
  for (int i = 0; i < 8; i++) {
    int next = (i + 1) % 8;
    float gap = mod(MIXER_HUES[next] - MIXER_HUES[i], 360.0);
    float along = mod(hue - MIXER_HUES[i], 360.0);
    if (along < gap) {
      return mix(uMixer[i], uMixer[next], smoothstep(0.0, 1.0, along / gap));
    }
  }
  return uMixer[0];
}

vec3 toOklab(vec3 c) {
  vec3 lms = pow(max(vec3(
    dot(c, vec3(0.4122214708, 0.5363325363, 0.0514459929)),
    dot(c, vec3(0.2119034982, 0.6806995451, 0.1073969566)),
    dot(c, vec3(0.0883024619, 0.2817188376, 0.6299787005))
  ), 0.0), vec3(1.0 / 3.0));
  return vec3(
    dot(lms, vec3(0.2104542553, 0.7936177850, -0.0040720468)),
    dot(lms, vec3(1.9779984951, -2.4285922050, 0.4505937099)),
    dot(lms, vec3(0.0259040371, 0.7827717662, -0.8086757660))
  );
}

vec3 fromOklab(vec3 lab) {
  vec3 lms = vec3(
    dot(lab, vec3(1.0, 0.3963377774, 0.2158037573)),
    dot(lab, vec3(1.0, -0.1055613458, -0.0638541728)),
    dot(lab, vec3(1.0, -0.0894841775, -1.2914855480))
  );
  lms = lms * lms * lms;
  return vec3(
    dot(lms, vec3(4.0767416621, -3.3077115913, 0.2309699292)),
    dot(lms, vec3(-1.2684380046, 2.6097574011, -0.3413193965)),
    dot(lms, vec3(-0.0041960863, -0.7034186147, 1.7076147010))
  );
}

bool isOnScreen(vec3 c) {
  return min(c.r, min(c.g, c.b)) >= -0.0005 && max(c.r, max(c.g, c.b)) <= 1.0005;
}

vec3 applyMixer(vec3 c) {
  vec3 lab = toOklab(c);
  float chroma = length(lab.yz);
  // Grays have no hue to look up.
  if (chroma < 0.0005) {
    return c;
  }

  float hue = atan(lab.z, lab.y);
  vec3 change = mixerAt(degrees(hue));
  // Near-grays barely have a color, so they join in gradually instead of turning blotchy.
  change.xz *= smoothstep(0.0, 0.1, chroma);
  hue += radians(change.x * 30.0);
  chroma *= 1.0 + change.y;
  float lightness = clamp(lab.x * (1.0 + change.z * 0.35), 0.0, 1.0);

  vec2 direction = vec2(cos(hue), sin(hue));
  vec3 mixed = fromOklab(vec3(lightness, chroma * direction));
  if (!isOnScreen(mixed)) {
    // Too vivid for the screen, so it loses color until it fits. Mixing in gray keeps neighboring
    // colors smooth, but can leave a color paler than it started, which more saturation never should.
    vec3 gray = vec3(lightness * lightness * lightness);
    vec3 offset = mixed - gray;
    vec3 room = mix(gray, 1.0 - gray, step(0.0, offset)) / max(abs(offset), 1e-6);
    mixed = gray + offset * min(1.0, min(room.r, min(room.g, room.b)));

    if (change.y > 0.0) {
      float low = 0.0;
      float high = chroma;
      for (int i = 0; i < 10; i++) {
        float middle = (low + high) * 0.5;
        if (isOnScreen(fromOklab(vec3(lightness, middle * direction)))) {
          low = middle;
        } else {
          high = middle;
        }
      }
      vec3 strongest = fromOklab(vec3(lightness, low * direction));
      mixed = mix(mixed, strongest, smoothstep(0.0, 0.3, change.y));
    }
  }
  return clamp(mixed, 0.0, 1.0);
}

/** Tints dark, middle and bright tones separately. Pure black and white stay clean. */
vec3 applyGrade(vec3 c) {
  vec3 lab = toOklab(c);
  float shadows = 1.0 - smoothstep(0.15, 0.6, lab.x);
  float highlights = smoothstep(0.55, 0.95, lab.x);
  vec2 tint = uGrade[0] * shadows + uGrade[1] * (1.0 - shadows) * (1.0 - highlights) + uGrade[2] * highlights;
  tint *= smoothstep(0.0, 0.2, lab.x) * (1.0 - smoothstep(0.93, 1.0, lab.x));
  vec3 tinted = fromOklab(vec3(lab.x, lab.yz + tint));
  // Too vivid for the screen, so it loses color until it fits, and keeps its brightness.
  vec3 gray = vec3(lab.x * lab.x * lab.x);
  vec3 offset = tinted - gray;
  vec3 room = mix(gray, 1.0 - gray, step(0.0, offset)) / max(abs(offset), 1e-6);
  return clamp(gray + offset * min(1.0, min(room.r, min(room.g, room.b))), 0.0, 1.0);
}

/** Follows the crop, so it always frames what is left of the photo. */
vec3 applyVignette(vec3 c) {
  vec2 away = (uPiece.xy + vUv * uPiece.zw) * uAspect - uCropPlace.xy;
  away = vec2(away.x * uCropPlace.z - away.y * uCropPlace.w, away.x * uCropPlace.w + away.y * uCropPlace.z) / uCropHalf;
  float amount = uVignette * smoothstep(0.35, 1.45, length(away));
  return amount < 0.0 ? c * (1.0 + amount * 0.9) : mix(c, vec3(1.0), amount * 0.8);
}

/** Clarity, texture and dehaze for this pixel. */
vec3 effects;

float soften(float difference) {
  return difference / (1.0 + abs(difference) * 4.0);
}

vec3 applyEffects(vec3 c) {
  vec3 around = texture(uAround, uPiece.xy + vUv * uPiece.zw).rgb;
  float level = pow(max(dot(c, LUMA), 0.0), 1.0 / 2.2);
  float fine = soften(level - around.x);
  float wide = soften(around.x - around.y);
  // Going down stops short of turning detail inside out.
  float change =
    effects.x * (effects.x > 0.0 ? 1.1 : 0.7) * (wide + 0.35 * fine) +
    effects.y * (effects.y > 0.0 ? 1.4 : 0.75) * fine;
#ifdef MASKS
  // The map is of the sharp photo, and would bring its detail back.
  change *= 1.0 - blurShare;
#endif
  // Deep shadows hold noise, and the brightest parts have no room left.
  change *= mix(0.2, 1.0, smoothstep(0.02, 0.25, level) * (1.0 - smoothstep(0.75, 1.1, level)));
  c *= pow(clamp((level + change) / max(level, 1e-3), 0.0, 3.0), 2.2);

  if (effects.z > 0.0) {
    float veil = effects.z * 0.75 * around.z;
    c = max(c - veil * uEffects.w, 0.0) / (1.0 - veil);
  } else if (effects.z < 0.0) {
    c = mix(c, vec3(uEffects.w), -effects.z * 0.45);
  }
  return c;
}

vec3 applyLut(vec3 c) {
  vec3 share = clamp((c - uLutFrom) / (uLutTo - uLutFrom), 0.0, 1.0);
  vec3 found = texture(uLut, (share * (uLutSteps - 1.0) + 0.5) / uLutSteps).rgb;
  return clamp(mix(c, found, uLutStrength), 0.0, 1.0);
}

float readCurve(float value, int channel) {
  float position = value * float(textureSize(uCurve, 0).x - 1);
  int index = int(position);
  int last = textureSize(uCurve, 0).x - 1;
  return mix(
    texelFetch(uCurve, ivec2(index, 0), 0)[channel],
    texelFetch(uCurve, ivec2(min(index + 1, last), 0), 0)[channel],
    fract(position)
  );
}

// Whole numbers, because those come out the same on every GPU.
uvec3 grainRandom(ivec2 cell, uint layer) {
  uvec3 v = uvec3(uvec2(cell + 65536), layer) * 1664525u + 1013904223u;
  v.x += v.y * v.z;
  v.y += v.z * v.x;
  v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z;
  v.y += v.z * v.x;
  v.z += v.x * v.y;
  return v;
}

/** Soft dots scattered at random, some lighter and some darker, adding up where they overlap. */
float grainLayer(vec2 position, uint layer) {
  ivec2 cell = ivec2(floor(position));
  vec2 inside = position - vec2(cell);
  float total = 0.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec3 random = vec3(grainRandom(cell + ivec2(x, y), layer) >> 8u) / 16777216.0;
      vec2 away = vec2(x, y) + random.xy - inside;
      float near = max(1.0 - dot(away, away), 0.0);
      total += near * near * (random.z * 2.0 - 1.0);
    }
  }
  return total;
}

/** Tied to the photo and not to the screen, so it stays in place and downloads match. */
vec3 applyGrain(vec3 c) {
  vec2 position = (uPiece.xy + vUv * uPiece.zw) * uAspect * uGrain.y;
  // Three sizes, turned so their patterns never line up. A pixel wider than a grain shows several
  // blended together, which look fainter.
  vec3 blended = 1.0 / sqrt(1.0 + pow(uGrain.z * vec3(0.5, 1.0, 2.0), vec3(2.0)));
  float grain =
    0.55 * blended.x * grainLayer(mat2(0.8, 0.6, -0.6, 0.8) * position * 0.55, 1u) +
    0.8 * blended.y * grainLayer(mat2(0.28, 0.96, -0.96, 0.28) * position * 1.1, 2u) +
    0.8 * blended.z * grainLayer(mat2(0.96, -0.28, 0.28, 0.96) * position * 2.2, 3u);
  float luma = dot(c, LUMA);
  // Film has none in pure black and white, and most in between.
  float amount = uGrain.x * grain * sqrt(max(4.0 * luma * (1.0 - luma), 0.0));
  // Moving toward white or black keeps the color, and can't go past either.
  return amount > 0.0
    ? mix(c, vec3(1.0), min(amount / max(1.0 - luma, 1e-3), 1.0))
    : c * max(1.0 + amount / max(luma, 1e-3), 0.0);
}

vec3 readLinear() {
#if defined(DETAIL)
  return texture(uImage, vUv).rgb;
#elif defined(RAW)
  return vec3(texture(uImage, vUv).rgb) / 65535.0 * uGain;
#else
  vec4 texel = texture(uImage, vUv);
  // Bitmaps arrive premultiplied; adding the missing alpha places transparency on white.
  return toLinear(texel.rgb + (1.0 - texel.a));
#endif
}

vec3 applyLook(vec3 c) {
#ifdef RAW
  return uHasLook ? max(uLookColor * c, 0.0) : c;
#else
  return c;
#endif
}

#ifdef MASKS
/** Before any edits, so moving a slider never changes what a mask covers. */
vec3 photoColor;

/** Differences in hue count the most, then being paler, and least of all being darker or brighter. */
float colorDistance(vec3 lab, vec3 target) {
  float chroma = length(lab.yz) - length(target.yz);
  vec2 offset = lab.yz - target.yz;
  float hue = max(dot(offset, offset) - chroma * chroma, 0.0);
  float paler = chroma * (chroma < 0.0 ? 0.8 : 0.35);
  float lighter = (lab.x - target.x) * 0.2;
  return sqrt(hue + paler * paler + lighter * lighter);
}

/** How much a mask covers this pixel, from 0 to 1. */
float maskAt(int index) {
  vec4 info = uMaskInfo[index];
  vec4 shape = uMaskShapes[index];
  vec2 position = uPiece.xy + vUv * uPiece.zw;
  float share;
  if (info.x < 0.5) {
    vec2 across = shape.zw - shape.xy;
    share = 1.0 - smoothstep(0.0, 1.0, dot(position * uAspect - shape.xy, across) / max(dot(across, across), 1e-8));
  } else if (info.x < 1.5) {
    float distance = length((position * uAspect - shape.xy) / max(shape.zw, 1e-4));
    share = 1.0 - smoothstep(1.0 - max(info.y, 0.02), 1.0, distance);
  } else if (info.x > 3.5) {
    float level = pow(clamp(dot(photoColor, LUMA), 0.0, 1.0), 1.0 / 2.2);
    float fade = info.y * 0.3 + 0.004;
    // The ends of the scale have nothing past them to fade into.
    float above = shape.x <= 0.0 ? 1.0 : smoothstep(shape.x - fade, shape.x, level);
    float below = shape.y >= 1.0 ? 1.0 : 1.0 - smoothstep(shape.y, shape.y + fade, level);
    share = above * below;
  } else if (info.x > 2.5) {
    // Nothing is covered until a color is picked.
    share = shape.w <= 0.0
      ? 0.0
      : 1.0 - smoothstep(shape.w, shape.w * (1.0 + 1.5 * info.y) + 0.004, colorDistance(toOklab(photoColor), shape.xyz));
  } else {
    share = texture(uBrushes, vec3(position, info.w)).r;
  }
  return info.z > 0.5 ? 1.0 - share : share;
}

void applyMasks() {
  vec4 light = uBase[0];
  vec4 color = uBase[1];
  vec4 rest = uBase[2];
  maskDetail = uBase[3];
  newColor = uBase[4].xyz;
  for (int i = 0; i < uMaskCount; i++) {
    float share = maskAt(i);
    light += uMaskAmounts[i * 5] * share;
    color += uMaskAmounts[i * 5 + 1] * share;
    rest += uMaskAmounts[i * 5 + 2] * share;
    maskDetail += uMaskAmounts[i * 5 + 3] * share;
    newColor += uMaskAmounts[i * 5 + 4].xyz * share;
  }
  blurAmount = clamp(rest.z, 0.0, 1.0);
  uExposure = light.x;
  // Together they can't go further than a slider can on its own, or tones could flip.
  light = clamp(light, -1.0, 1.0);
  color = clamp(color, -1.0, 1.0);
  rest = clamp(rest, -1.0, 1.0);
  uContrast = light.y;
  uHighlights = light.z;
  uShadows = light.w;
  uWhites = color.x;
  uBlacks = color.y;
  uTemperature = color.z;
  uTint = color.w;
  uVibrance = rest.x;
  uSaturation = rest.y;
}
/** Gives a thing another color, and keeps its light and shade. */
vec3 applyNewColor(vec3 c) {
  float amount = clamp(newColor.z, 0.0, 1.0);
  vec3 lab = toOklab(c);
  // Shine and deep folds hardly have a color on real things either.
  float room = smoothstep(0.02, 0.35, lab.x) * (1.0 - smoothstep(0.8, 1.0, lab.x));
  vec2 direction = newColor.xy / max(length(newColor.xy), 1e-4);
  // Yellow things are bright. As dark as a blue one, they would be brown or olive.
  float yellow = max(dot(direction, vec2(cos(radians(108.0)), sin(radians(108.0)))), 0.0);
  float warm = yellow * yellow;
  // Only real yellow goes up this far, because orange and green can be dark.
  float pure = pow(yellow, 8.0);
  float lifted = lab.x + 0.75 * warm * amount * lab.x * (1.0 - lab.x);
  // Squared, or a soft edge would light up what lies around it.
  lab.x = mix(lifted, pow(max(lab.x, 0.0), 0.3), pure * min(amount * amount * 1.6, 1.0));
  room = mix(room, smoothstep(0.02, 0.35, lab.x) * (1.0 - smoothstep(0.93, 1.0, lab.x)), pure);
  // In the shade yellow turns toward orange, or it would look green.
  float turn = -radians(mix(24.0, 60.0, pure)) * warm * (1.0 - lab.x);
  direction = mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * direction;
  // The old color goes before the new one is all there, so no rim of it is left along a soft edge.
  vec2 rest = lab.yz * (1.0 - min(amount * 2.5, 1.0));
  vec3 painted = fromOklab(vec3(lab.x, rest + direction * 0.17 * room * amount));
  vec3 gray = vec3(lab.x * lab.x * lab.x);
  vec3 offset = painted - gray;
  vec3 space = mix(gray, 1.0 - gray, step(0.0, offset)) / max(abs(offset), 1e-6);
  return clamp(gray + offset * min(1.0, min(space.r, min(space.g, space.b))), 0.0, 1.0);
}
#endif

void main() {
  if (dot(uSplit.xy, vUv) >= uSplit.z) {
    discard;
  }

  vec3 c = readLinear();
#ifdef MASKS
  photoColor = applyLook(c);
  applyMasks();
#ifdef COVER
  outColor = vec4(c, blurAmount);
  return;
#endif
#ifdef DETAIL
  if (maskDetail.w > 0.0) {
    c = pow(max(pow(max(c, 0.0), vec3(1.0 / 2.2)) + texture(uImage, vUv).a * min(maskDetail.w, 1.0), 0.0), vec3(2.2));
  }
#endif
  if (uHasBlur) {
    // Every step it was drawn with turned it over, and there are three of them
    vec2 place = uPiece.xy + vUv * uPiece.zw;
    vec4 backdrop = texture(uBackdrop, vec2(place.x, 1.0 - place.y));
    blurShare = clamp(blurAmount / max(backdrop.a, 1e-3), 0.0, 1.0) * smoothstep(0.0, 0.05, backdrop.a);
    c = mix(c, backdrop.rgb, blurShare);
  }
#endif
  if (uGlow > 0.0) {
    vec3 scattered = texture(uGlowMap, uPiece.xy + vUv * uPiece.zw).rgb;
    float before = dot(c, LUMA);
    vec3 glowing = mix(c, scattered, uGlow);
    // Dark things in front of a bright sky keep most of their depth, or they would disappear in fog.
    float veil = max(dot(glowing, LUMA) - before, 0.0);
    c = mix(glowing, c, 0.6 * uGlow / 0.45 * smoothstep(0.0, 1.0, veil / max(before + veil, 1e-4)));
  }
  c = applyLook(c);
  effects = uEffects.xyz;
#ifdef MASKS
  effects = clamp(effects + maskDetail.xyz, -1.0, 1.0);
#endif
  if (uHasEffects) {
    c = applyEffects(c);
  }

  c = whiteBalance(c) * exp2(uExposure);
  c = fitHighlights(applyTone(c));
  if (uHasMixer) {
    c = applyMixer(c);
  }
  c = applySaturation(toSrgb(c));

  c = clamp(c, 0.0, 1.0);
#ifdef MASKS
  // After saturation too, so one thing can have a color in a black and white photo.
  if (newColor.z > 0.0) {
    c = clamp(toSrgb(applyNewColor(toLinear(c))), 0.0, 1.0);
  }
#endif
  // After saturation, so black and white photos can be tinted too.
  if (uHasGrade) {
    c = clamp(toSrgb(applyGrade(toLinear(c))), 0.0, 1.0);
  }
  if (uVignette != 0.0) {
    c = applyVignette(c);
  }
  if (uHasCurve) {
    c = vec3(readCurve(c.r, 0), readCurve(c.g, 1), readCurve(c.b, 2));
  }
  if (uLutStrength > 0.0) {
    c = applyLut(c);
  }
  if (uGrain.x > 0.0) {
    c = applyGrain(c);
  }
  if (uMarkLost) {
    // The same pixels the histogram counts: every channel rounds to 255 or to 0.
    if (min(c.r, min(c.g, c.b)) >= 254.5 / 255.0) {
      c = vec3(0.9, 0.1, 0.1);
    } else if (max(c.r, max(c.g, c.b)) < 0.5 / 255.0) {
      c = vec3(0.15, 0.35, 1.0);
    }
  }
#ifdef MASKS
  if (uShownMask >= 0) {
    c = mix(c, vec3(0.86, 0.12, 0.16), maskAt(uShownMask) * 0.55);
  }
  if (uLitMask >= 0) {
    c = mix(c, vec3(1.0), maskAt(uLitMask) * uMaskLight * 0.75);
  }
#endif

  outColor = vec4(c, 1.0);
}
`;

// A lens out of focus turns every point into a disc. The colors only come from the area that is blurred,
// or whoever stands in front of it would glow into it.

const BLUR_HEAD = `#version 300 es
precision highp float;
uniform highp sampler2D uCover;
/** How far the strongest blur reaches across and down, as shares of the photo. */
uniform vec2 uReach;
in vec2 vUv;
out vec4 outColor;

vec2 onDisc(int index, float count) {
  float angle = float(index) * 2.39996323;
  return vec2(cos(angle), sin(angle)) * sqrt((float(index) + 0.5) / count);
}
`;

export const BLUR_SHADER = `${BLUR_HEAD}
void main() {
  vec4 own = texture(uCover, vUv);
  // The same right up to the edge of the person, where only a part of each pixel is background.
  float most = own.a;
  for (int i = 0; i < 24; i++) {
    most = max(most, texture(uCover, vUv + onDisc(i, 24.0) * uReach * 0.5).a);
  }
  if (most < 0.002) {
    outColor = vec4(own.rgb, 0.0);
    return;
  }
  vec3 sum = vec3(0.0);
  float weights = 0.0;
  for (int i = 0; i < 96; i++) {
    vec4 near = texture(uCover, vUv + onDisc(i, 96.0) * uReach * most);
    float bright = clamp(dot(near.rgb, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.0);
    // Lights are brighter than a photo can show, so their discs stay bright.
    float weight = smoothstep(0.0, 1.0, near.a / most) * (1.0 + 1.5 * bright * bright * bright * bright);
    sum += near.rgb * weight;
    weights += weight;
  }
  outColor = vec4(weights > 1e-3 ? sum / weights : own.rgb, most);
}
`;

/** Takes the dots of the step before out. */
export const BLUR_SMOOTH_SHADER = `${BLUR_HEAD}
void main() {
  vec4 own = texture(uCover, vUv);
  vec3 sum = own.rgb * 1e-3;
  float weights = 1e-3;
  for (int i = 0; i < 20; i++) {
    vec4 near = texture(uCover, vUv + onDisc(i, 20.0) * uReach * own.a * 0.2);
    sum += near.rgb * near.a;
    weights += near.a;
  }
  outColor = vec4(sum / weights, own.a);
}
`;

// The detail step works on a separate brightness (x) and two color channels (yz), all gamma-encoded.
// There, sensor noise is about equally strong in dark and bright areas, and can be told apart from color.

/** Copies a piece of the photo, repeating its edge pixels outside of it. */
export const createDetailLoadShader = (isRaw: boolean): string => `#version 300 es
precision highp float;
${isRaw ? 'uniform highp usampler2D uImage;' : 'uniform sampler2D uImage;'}
uniform float uGain;
uniform ivec2 uOrigin;
out vec4 outColor;
${TO_LINEAR}
void main() {
  ivec2 position = clamp(ivec2(gl_FragCoord.xy) + uOrigin, ivec2(0), textureSize(uImage, 0) - 1);
${
  isRaw
    ? '  vec3 c = vec3(texelFetch(uImage, position, 0).rgb) / 65535.0 * uGain;'
    : '  vec4 texel = texelFetch(uImage, position, 0);\n  vec3 c = toLinear(texel.rgb + (1.0 - texel.a));'
}
  c = pow(max(c, 0.0), vec3(1.0 / 2.2));
  outColor = vec4(dot(c, vec3(0.25, 0.5, 0.25)), c.r - c.b, c.g - 0.5 * (c.r + c.b), 1.0);
}
`;

/**
 * One level of noise reduction. Splits the photo into a smoother copy and the fine detail that was
 * lost, then keeps only the part of that detail too strong to be noise. Each level looks further out.
 */
export const DETAIL_DENOISE_SHADER = `#version 300 es
precision highp float;
uniform sampler2D uSmooth;
uniform sampler2D uKept;
uniform int uStep;
/** How strong noise is expected to be at this level: brightness, then color. */
uniform vec2 uNoise;
layout(location = 0) out vec4 outSmooth;
layout(location = 1) out vec4 outKept;

void main() {
  ivec2 position = ivec2(gl_FragCoord.xy);
  ivec2 last = textureSize(uSmooth, 0) - 1;
  vec3 center = texelFetch(uSmooth, position, 0).xyz;
  // Dark areas are noisier than the encoding accounts for.
  vec2 noise = uNoise * mix(1.5, 1.0, smoothstep(0.05, 0.35, center.x));
  vec3 range = 1.0 / max(vec3(noise.x, noise.y, noise.y) * 3.5, 1e-4);

  vec3 total = vec3(0.0);
  vec2 weights = vec2(0.0);
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec3 near = texelFetch(uSmooth, clamp(position + ivec2(x, y) * uStep, ivec2(0), last), 0).xyz;
      float spread = float((2 - abs(x)) * (2 - abs(y)));
      vec3 change = (near - center) * range;
      // Pixels across an edge are left out, so edges stay sharp and colors don't bleed over them.
      // Color also stops at brightness edges, which are easier to find under heavy color noise.
      float edge = (near.x - center.x) / 0.15;
      vec2 weight = spread * exp(-0.5 * vec2(change.x * change.x, dot(change.yz, change.yz) + edge * edge));
      total += near * weight.xyy;
      weights += weight;
    }
  }
  vec3 smoothed = total / weights.xyy;
  vec3 detail = center - smoothed;
  vec2 size = vec2(abs(detail.x), length(detail.yz));
  vec2 keep = max(size - noise, 0.0) / max(size, 1e-6);
  outSmooth = vec4(smoothed, 1.0);
  outKept = vec4(texelFetch(uKept, position, 0).xyz + detail * keep.xyy, 1.0);
}
`;

/** Adds the kept detail back, sharpens, and returns to the linear colors every other step uses. */
export const DETAIL_FINISH_SHADER = `#version 300 es
precision highp float;
uniform sampler2D uSmooth;
uniform sampler2D uKept;
uniform ivec2 uOffset;
uniform float uSharpness;
/** How much more masks can ask for. What that changes is left in the fourth value. */
uniform float uMaskSharpness;
uniform float uRadius;
out vec4 outColor;

vec3 read(ivec2 position) {
  return texelFetch(uSmooth, position, 0).xyz + texelFetch(uKept, position, 0).xyz;
}

void main() {
  ivec2 position = ivec2(gl_FragCoord.xy) + uOffset;
  vec3 c = read(position);
  float more = 0.0;

  if (uSharpness > 0.0 || uMaskSharpness > 0.0) {
    float blurred = 0.0;
    float weights = 0.0;
    float low = c.x;
    float high = c.x;
    for (int y = -2; y <= 2; y++) {
      for (int x = -2; x <= 2; x++) {
        float near = read(position + ivec2(x, y)).x;
        float weight = exp(-0.5 * float(x * x + y * y) / (uRadius * uRadius));
        blurred += near * weight;
        weights += weight;
        if (abs(x) <= 1 && abs(y) <= 1) {
          low = min(low, near);
          high = max(high, near);
        }
      }
    }
    float contrast = high - low;
    // Flat areas like skin and sky only hold noise, so they are left alone.
    float amount = smoothstep(0.012, 0.07, contrast);
    float sharpened = c.x + (c.x - blurred / weights) * uSharpness * amount;
    float most = c.x + (c.x - blurred / weights) * (uSharpness + uMaskSharpness) * amount;
    // Staying close to the tones already there is what prevents bright outlines.
    c.x = clamp(sharpened, low - contrast * 0.12, high + contrast * 0.12);
    more = clamp(most, low - contrast * 0.12, high + contrast * 0.12) - c.x;
  }

  float blue = c.x - c.z * 0.5 - c.y * 0.5;
  vec3 encoded = vec3(blue + c.y, c.x + c.z * 0.5, blue);
  outColor = vec4(pow(max(encoded, 0.0), vec3(2.2)), more);
}
`;
