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
uniform bool uHasMixer;
uniform vec3 uMixer[8];
uniform bool uHasCurve;
uniform sampler2D uCurve;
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
  if (uHasMixer) {
    c = applyMixer(c);
  }
  c = applySaturation(toSrgb(c));

  c = clamp(c, 0.0, 1.0);
  if (uHasCurve) {
    c = vec3(readCurve(c.r, 0), readCurve(c.g, 1), readCurve(c.b, 2));
  }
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
