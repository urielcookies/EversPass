export const VERTEX_SHADER = `#version 300 es
in vec2 aPosition;
out vec2 vUv;

void main() {
  vUv = vec2(aPosition.x * 0.5 + 0.5, 0.5 - aPosition.y * 0.5);
  gl_Position = vec4(aPosition, 0.0, 1.0);
}
`;

// Every step reads only its own pixel, which is what lets export run in tiles without seams.
export const createFragmentShader = (isRaw: boolean): string => `#version 300 es
${isRaw ? '#define RAW' : ''}
precision highp float;

#ifdef RAW
uniform highp usampler2D uImage;
uniform float uGain;
#else
uniform sampler2D uImage;
#endif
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
uniform vec3 uSplit;
uniform bool uMarkLost;

in vec2 vUv;
out vec4 outColor;

const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);

vec3 toLinear(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}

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

// Each step only ever rises with p, so stacked sliders cannot invert tones.
float toneCurve(float p) {
#ifdef RAW
  // RAW holds detail brighter than white; pull it back into range before the shoulder flattens it.
  float over = max(p - 0.5, 0.0);
  p = min(p, 0.5) + over / (1.0 + max(-uHighlights, 0.0) * 1.2 * over);
  p = softShoulder(p);
  p = mix(p, p * p * (3.0 - 2.0 * p), 0.3);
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

vec3 readLinear() {
#ifdef RAW
  return vec3(texture(uImage, vUv).rgb) / 65535.0 * uGain;
#else
  vec4 texel = texture(uImage, vUv);
  // Bitmaps arrive premultiplied; adding the missing alpha places transparency on white.
  return toLinear(texel.rgb + (1.0 - texel.a));
#endif
}

void main() {
  if (dot(uSplit.xy, vUv) >= uSplit.z) {
    discard;
  }

  vec3 c = readLinear();

  c = whiteBalance(c) * exp2(uExposure);
  c = fitHighlights(applyTone(c));
  c = applySaturation(toSrgb(c));

  c = clamp(c, 0.0, 1.0);
  if (uMarkLost) {
    // The same pixels the histogram counts: every channel rounds to 255 or to 0.
    if (min(c.r, min(c.g, c.b)) >= 254.5 / 255.0) {
      c = vec3(0.9, 0.1, 0.1);
    } else if (max(c.r, max(c.g, c.b)) < 0.5 / 255.0) {
      c = vec3(0.15, 0.35, 1.0);
    }
  }

  outColor = vec4(c, 1.0);
}
`;
