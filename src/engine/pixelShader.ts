import { ShaderMode } from '../types/game';

const VERTEX_SHADER = `
  attribute vec2 aPosition;
  varying vec2 vUv;
  void main() {
    vUv = vec2(aPosition.x * 0.5 + 0.5, 0.5 - aPosition.y * 0.5);
    gl_Position = vec4(aPosition, 0.0, 1.0);
  }
`;

/**
 * Subtle yet clearly noticeable retro pixel-grid post-processing shader on top of
 * smooth 60fps rendered gameplay:
 * - Quantizes sampling to a virtual pixel grid (e.g. 2.4px in Subtle mode, 3.6px in Crisp mode)
 * - Adds gentle tactile sub-pixel grid micro-definition and warm subtle color cohesion
 * - Keeps motion buttery smooth while giving all smooth art/animations cohesive pixel charm
 */
const FRAGMENT_SHADER = `
  precision mediump float;
  uniform sampler2D uTexture;
  uniform vec2 uResolution;
  uniform float uPixelSize;
  uniform float uGridStrength;
  varying vec2 vUv;

  float bayer2(vec2 p) {
    vec2 m = mod(floor(p), 2.0);
    return (m.x + m.y * 2.0) * 0.25 - 0.375;
  }

  void main() {
    if (uPixelSize <= 1.05) {
      gl_FragColor = texture2D(uTexture, vUv);
      return;
    }

    vec2 pixelCount = max(vec2(1.0), floor(uResolution / uPixelSize));
    vec2 gridCoord = vUv * pixelCount;
    vec2 cellIndex = floor(gridCoord);
    vec2 cellFract = fract(gridCoord);

    // Sample center of quantized virtual pixel
    vec2 snappedUv = (cellIndex + 0.5) / pixelCount;
    vec4 color = texture2D(uTexture, snappedUv);

    // Subtle crisp edge enhancement from neighbors for painterly pixel pop
    vec2 texel = 1.0 / pixelCount;
    vec3 nL = texture2D(uTexture, snappedUv - vec2(texel.x, 0.0)).rgb;
    vec3 nR = texture2D(uTexture, snappedUv + vec2(texel.x, 0.0)).rgb;
    vec3 nU = texture2D(uTexture, snappedUv - vec2(0.0, texel.y)).rgb;
    vec3 nD = texture2D(uTexture, snappedUv + vec2(0.0, texel.y)).rgb;
    vec3 avgNeighbor = (nL + nR + nU + nD) * 0.25;
    vec3 sharpened = color.rgb + (color.rgb - avgNeighbor) * 0.14;

    // Micro Bayer dither & subtle color quantization (44 steps per channel)
    float dither = bayer2(cellIndex) * (1.0 / 52.0);
    vec3 quantized = floor((sharpened + dither) * 44.0 + 0.5) / 44.0;

    // Gentle pixel cell bevel/grid micro-texture so the pixel shader reads clearly
    float edgeX = smoothstep(0.0, 0.12, cellFract.x) * (1.0 - smoothstep(0.88, 1.0, cellFract.x));
    float edgeY = smoothstep(0.0, 0.12, cellFract.y) * (1.0 - smoothstep(0.88, 1.0, cellFract.y));
    float cellMask = mix(1.0 - uGridStrength, 1.0 + uGridStrength * 0.28, edgeX * edgeY);

    vec3 finalRgb = clamp(quantized * cellMask, 0.0, 1.0);
    gl_FragColor = vec4(finalRgb, 1.0);
  }
`;

export class PixelShaderCompositor {
  private gl: WebGLRenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private texture: WebGLTexture | null = null;
  private uResolution: WebGLUniformLocation | null = null;
  private uPixelSize: WebGLUniformLocation | null = null;
  private uGridStrength: WebGLUniformLocation | null = null;
  private fallbackCtx: CanvasRenderingContext2D | null = null;
  private fallbackLowRes: HTMLCanvasElement | null = null;

  constructor(private targetCanvas: HTMLCanvasElement) {
    this.initWebGL();
  }

  private initWebGL() {
    const gl = this.targetCanvas.getContext('webgl', {
      alpha: false,
      antialias: false,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    });

    if (!gl) {
      this.fallbackCtx = this.targetCanvas.getContext('2d');
      return;
    }

    const vs = this.compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
    const fs = this.compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    if (!vs || !fs) {
      this.fallbackCtx = this.targetCanvas.getContext('2d');
      return;
    }

    const program = gl.createProgram();
    if (!program) return;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.warn('Pixel shader link error:', gl.getProgramInfoLog(program));
      this.fallbackCtx = this.targetCanvas.getContext('2d');
      return;
    }

    gl.useProgram(program);

    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW
    );

    const posLoc = gl.getAttribLocation(program, 'aPosition');
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

    this.gl = gl;
    this.program = program;
    this.texture = texture;
    this.uResolution = gl.getUniformLocation(program, 'uResolution');
    this.uPixelSize = gl.getUniformLocation(program, 'uPixelSize');
    this.uGridStrength = gl.getUniformLocation(program, 'uGridStrength');
  }

  private compileShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      console.warn('Shader compile error:', gl.getShaderInfoLog(shader));
      gl.deleteShader(shader);
      return null;
    }
    return shader;
  }

  public present(sourceCanvas: HTMLCanvasElement, mode: ShaderMode) {
    const w = this.targetCanvas.width;
    const h = this.targetCanvas.height;
    if (w <= 0 || h <= 0) return;

    const pixelSize = mode === 'crisp' ? 3.5 : mode === 'subtle' ? 2.35 : 1.0;
    const gridStrength = mode === 'crisp' ? 0.085 : mode === 'subtle' ? 0.055 : 0.0;

    if (this.gl && this.program && this.texture) {
      const gl = this.gl;
      gl.viewport(0, 0, w, h);
      gl.useProgram(this.program);
      gl.bindTexture(gl.TEXTURE_2D, this.texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sourceCanvas);
      gl.uniform2f(this.uResolution, w, h);
      gl.uniform1f(this.uPixelSize, pixelSize);
      gl.uniform1f(this.uGridStrength, gridStrength);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      return;
    }

    // 2D fallback if WebGL is unavailable
    if (this.fallbackCtx) {
      const ctx = this.fallbackCtx;
      if (pixelSize <= 1.05) {
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(sourceCanvas, 0, 0, w, h);
        return;
      }
      if (!this.fallbackLowRes) {
        this.fallbackLowRes = document.createElement('canvas');
      }
      const lw = Math.max(1, Math.floor(w / pixelSize));
      const lh = Math.max(1, Math.floor(h / pixelSize));
      if (this.fallbackLowRes.width !== lw || this.fallbackLowRes.height !== lh) {
        this.fallbackLowRes.width = lw;
        this.fallbackLowRes.height = lh;
      }
      const lctx = this.fallbackLowRes.getContext('2d');
      if (lctx) {
        lctx.imageSmoothingEnabled = true;
        lctx.drawImage(sourceCanvas, 0, 0, lw, lh);
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(this.fallbackLowRes, 0, 0, w, h);
      }
    }
  }

  public dispose() {
    if (this.gl) {
      if (this.texture) this.gl.deleteTexture(this.texture);
      if (this.program) this.gl.deleteProgram(this.program);
    }
    this.gl = null;
  }
}
