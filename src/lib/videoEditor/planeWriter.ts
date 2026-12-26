import { VideoSample, VideoSampleSource, type VideoEncodingConfig } from 'mediabunny';

/** What nearly every video uses, and what apps expect. */
const COLOR_SPACE = { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false } as const;

/** The width has to be a multiple of this. */
export const PLANE_STEP = 8;

const VERTEX = `#version 300 es
void main() {
  gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4.0 - 1.0, 0.0, 1.0);
}`;

/** Makes the brightness of every pixel, or one of the two colors of every four. Four values fit in each pixel. */
const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D picture;
uniform vec2 size;
uniform int plane;
out vec4 values;
float getValue(vec2 place) {
  // The canvas is stored upside down
  vec3 rgb = texture(picture, vec2(place.x, size.y - place.y) / size).rgb;
  float light = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
  if (plane == 0) { return (16.0 + 219.0 * light) / 255.0; }
  float color = plane == 1 ? (rgb.b - light) / 1.8556 : (rgb.r - light) / 1.5748;
  return (128.0 + 224.0 * color) / 255.0;
}
void main() {
  vec2 pixel = floor(gl_FragCoord.xy);
  // Colors are read between four pixels, which gives their average
  float step = plane == 0 ? 1.0 : 2.0;
  float x = pixel.x * 4.0 * step + step * 0.5;
  float y = pixel.y * step + step * 0.5;
  values = vec4(getValue(vec2(x, y)), getValue(vec2(x + step, y)), getValue(vec2(x + 2.0 * step, y)), getValue(vec2(x + 3.0 * step, y)));
}`;

export interface PlaneWriter {
  source: VideoSampleSource;
  /** Sends what is on the canvas. Times are in seconds. */
  add: (timestamp: number, duration: number) => Promise<void>;
}

/** Turns the canvas into the encoder's own colors, for browsers that do it wrong. */
export const createPlaneWriter = (canvas: HTMLCanvasElement, config: VideoEncodingConfig): PlaneWriter | null => {
  const gl = canvas.getContext('webgl2');
  const { width, height } = canvas;
  if (!gl || width % PLANE_STEP !== 0 || height % 2 !== 0) {
    return null;
  }
  const source = new VideoSampleSource(config);
  const data = new Uint8Array((width * height * 3) / 2);

  const program = gl.createProgram();
  [
    { type: gl.VERTEX_SHADER, text: VERTEX },
    { type: gl.FRAGMENT_SHADER, text: FRAGMENT },
  ].forEach(({ type, text }) => {
    const shader = gl.createShader(type);
    if (shader) {
      gl.shaderSource(shader, text);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
  });
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    return null;
  }
  const createTexture = (format: number, textureWidth: number, textureHeight: number): WebGLTexture => {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, format, textureWidth, textureHeight);
    [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T].forEach((key) => gl.texParameteri(gl.TEXTURE_2D, key, gl.CLAMP_TO_EDGE));
    [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER].forEach((key) => gl.texParameteri(gl.TEXTURE_2D, key, gl.LINEAR));
    return texture;
  };
  // The canvas has no transparency, and only copies to a texture that has none either
  const picture = createTexture(gl.RGB8, width, height);
  const small = { width: width / 2, height: height / 2 };
  const planes = [
    { width, height, offset: 0 },
    { ...small, offset: width * height },
    { ...small, offset: (width * height * 5) / 4 },
  ].map((plane) => ({ ...plane, across: plane.width / 4, texture: createTexture(gl.RGBA8, plane.width / 4, plane.height) }));
  const framebuffer = gl.createFramebuffer();

  const read = () => {
    const painterProgram: WebGLProgram | null = gl.getParameter(gl.CURRENT_PROGRAM);
    gl.bindTexture(gl.TEXTURE_2D, picture);
    gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, width, height);
    gl.useProgram(program);
    gl.uniform2f(gl.getUniformLocation(program, 'size'), width, height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    planes.forEach(({ across, height: down, texture, offset }, index) => {
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      gl.viewport(0, 0, across, down);
      gl.uniform1i(gl.getUniformLocation(program, 'plane'), index);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.readPixels(0, 0, across, down, gl.RGBA, gl.UNSIGNED_BYTE, data, offset);
    });
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.useProgram(painterProgram);
    if (gl.isContextLost()) {
      throw new Error('The graphics chip stopped.');
    }
  };

  return {
    source,
    add: async (timestamp, duration) => {
      read();
      const sample = new VideoSample(data, { format: 'I420', codedWidth: width, codedHeight: height, timestamp, duration, colorSpace: COLOR_SPACE });
      try {
        await source.add(sample);
      } finally {
        sample.close();
      }
    },
  };
};
