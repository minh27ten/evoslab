import type { WorldGrid } from '../engine/WorldGrid.ts';
import {
  type Canvas2DFallbackState,
  createCanvas2DFallbackState,
  disposeCanvas2DFallback,
  initCanvas2DFallback,
  renderCanvas2DFallback,
  resizeCanvas2DFallback,
} from './Canvas2DFieldFallback.ts';
import { FRAGMENT_SHADER_SRC, VERTEX_SHADER_SRC } from './FieldShaders.ts';
import type { ViewportController, WorldScreenTransform } from './ViewportController.ts';
import type { LayerVisibility, RendererMode, VisualPreset } from './types.ts';

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('Unable to create WebGL2 shader');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader) || 'Unknown shader compile error';
    gl.deleteShader(shader);
    throw new Error(info);
  }
  return shader;
}

export function isTerrainUploadNeeded(
  lastGrid: WorldGrid | null,
  lastVersion: number,
  grid: WorldGrid,
): boolean {
  return lastGrid !== grid || lastVersion !== grid.terrainVersion;
}

export function isFieldUploadNeeded(
  lastGrid: WorldGrid | null,
  lastVersion: number,
  grid: WorldGrid,
): boolean {
  return lastGrid !== grid || lastVersion !== grid.fieldVersion;
}

/**
 * Renders continuous 3-channel fields using a WebGL2 GLSL shader with automatic Canvas2D fallback.
 */
export class WebGLFieldRenderer {
  readonly mode: RendererMode;
  private readonly canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private vbo: WebGLBuffer | null = null;
  private texture: WebGLTexture | null = null;
  private terrainTexture: WebGLTexture | null = null;
  private auxTexture: WebGLTexture | null = null;

  private uFieldTex: WebGLUniformLocation | null = null;
  private uTerrainTex: WebGLUniformLocation | null = null;
  private uAuxTex: WebGLUniformLocation | null = null;
  private uCanvasSizePx: WebGLUniformLocation | null = null;
  private uOriginPx: WebGLUniformLocation | null = null;
  private uWorldSizePx: WebGLUniformLocation | null = null;
  private uGridSize: WebGLUniformLocation | null = null;
  private uLayerFlags: WebGLUniformLocation | null = null;
  private uExtraFlags: WebGLUniformLocation | null = null;
  private uVisualPreset: WebGLUniformLocation | null = null;
  private uTerrainFlag: WebGLUniformLocation | null = null;
  private uToroidal: WebGLUniformLocation | null = null;
  private uDaylight: WebGLUniformLocation | null = null;
  private uTempFlag: WebGLUniformLocation | null = null;
  private uDisturbance: WebGLUniformLocation | null = null;
  private uDisturbanceZone: WebGLUniformLocation | null = null;
  private contextLost = false;

  private rgbaBuffer: Uint8Array;
  private terrainBuffer: Uint8Array;
  private auxBuffer: Uint8Array;
  private lastGrid: WorldGrid | null = null;
  private lastTerrainVersion = -1;
  private lastFieldGrid: WorldGrid | null = null;
  private lastFieldVersion = -1;
  private lastAuxGrid: WorldGrid | null = null;
  private lastAuxVersion = -1;
  private lastAuxHadData = false;
  private lastRenderKey = '';
  private lastToroidal: boolean | null = null;
  private lastUniformCanvasW = -1;
  private lastUniformCanvasH = -1;
  private lastUniformGridW = -1;
  private lastUniformGridH = -1;
  private lastUniformLayerBits = -1;
  private lastUniformExtraBits = -1;
  private lastUniformPreset = -1;
  private lastUniformTerrainFlag = -1;
  private lastUniformToroidal = -1;
  private lastUniformTempFlag = -1;
  private gridW: number;
  private gridH: number;
  private readonly transformScratch: WorldScreenTransform = {
    originX: 0,
    originY: 0,
    scale: 1,
    worldWidthPx: 1,
    worldHeightPx: 1,
  };

  private readonly fallback: Canvas2DFallbackState = createCanvas2DFallbackState();

  private readonly onContextLost = (e: Event) => {
    e.preventDefault();
    this.contextLost = true;
    this.program = null;
    this.vao = null;
    this.vbo = null;
    this.texture = null;
    this.terrainTexture = null;
    this.auxTexture = null;
    this.lastGrid = null;
    this.lastTerrainVersion = -1;
    this.lastFieldGrid = null;
    this.lastFieldVersion = -1;
    this.lastAuxGrid = null;
    this.lastAuxVersion = -1;
    this.lastAuxHadData = false;
    this.fallback.lastCanvas2dKey = '';
    this.lastRenderKey = '';
    this.lastToroidal = null;
    this.resetUniformCache();
  };

  private resetUniformCache(): void {
    this.lastUniformCanvasW = -1;
    this.lastUniformCanvasH = -1;
    this.lastUniformGridW = -1;
    this.lastUniformGridH = -1;
    this.lastUniformLayerBits = -1;
    this.lastUniformExtraBits = -1;
    this.lastUniformPreset = -1;
    this.lastUniformTerrainFlag = -1;
    this.lastUniformToroidal = -1;
    this.lastUniformTempFlag = -1;
  }

  private readonly onContextRestored = () => {
    if (!this.gl) return;
    if (this.initWebGLResources(this.gl)) {
      this.contextLost = false;
      this.lastGrid = null;
      this.lastTerrainVersion = -1;
      this.lastFieldGrid = null;
      this.lastFieldVersion = -1;
      this.lastAuxGrid = null;
      this.lastAuxVersion = -1;
      this.lastAuxHadData = false;
      this.fallback.lastCanvas2dKey = '';
      this.lastRenderKey = '';
    }
  };

  constructor(canvas: HTMLCanvasElement, gridW: number, gridH: number) {
    this.canvas = canvas;
    this.gridW = Math.max(1, Number.isFinite(gridW) ? Math.floor(gridW) : 1);
    this.gridH = Math.max(1, Number.isFinite(gridH) ? Math.floor(gridH) : 1);
    this.rgbaBuffer = new Uint8Array(this.gridW * this.gridH * 4);
    this.terrainBuffer = new Uint8Array(this.gridW * this.gridH * 4);
    this.auxBuffer = new Uint8Array(this.gridW * this.gridH * 4);

    if (this.tryInitWebGL2()) {
      this.mode = 'webgl2';
      this.canvas.addEventListener('webglcontextlost', this.onContextLost);
      this.canvas.addEventListener('webglcontextrestored', this.onContextRestored);
    } else {
      if (!initCanvas2DFallback(this.fallback, this.canvas, this.gridW, this.gridH)) {
        this.contextLost = true;
      }
      this.mode = 'canvas2d';
    }
  }

  isContextLost(): boolean {
    return this.contextLost || Boolean(this.gl?.isContextLost());
  }

  private releaseGLResources(): void {
    const gl = this.gl;
    if (!gl) return;
    if (!gl.isContextLost()) {
      if (this.auxTexture) gl.deleteTexture(this.auxTexture);
      if (this.terrainTexture) gl.deleteTexture(this.terrainTexture);
      if (this.texture) gl.deleteTexture(this.texture);
      if (this.vbo) gl.deleteBuffer(this.vbo);
      if (this.vao) gl.deleteVertexArray(this.vao);
      if (this.program) gl.deleteProgram(this.program);
    }
    this.auxTexture = null;
    this.terrainTexture = null;
    this.texture = null;
    this.vbo = null;
    this.vao = null;
    this.program = null;
    this.lastGrid = null;
    this.lastTerrainVersion = -1;
    this.lastFieldGrid = null;
    this.lastFieldVersion = -1;
    this.lastAuxGrid = null;
    this.lastAuxVersion = -1;
    this.lastAuxHadData = false;
    this.fallback.lastCanvas2dKey = '';
    this.lastRenderKey = '';
    this.lastToroidal = null;
    this.resetUniformCache();
  }

  private initWebGLResources(gl: WebGL2RenderingContext): boolean {
    let vs: WebGLShader | null = null;
    let fs: WebGLShader | null = null;
    let program: WebGLProgram | null = null;
    let vao: WebGLVertexArrayObject | null = null;
    let vbo: WebGLBuffer | null = null;
    let texture: WebGLTexture | null = null;
    let terrainTexture: WebGLTexture | null = null;
    let auxTexture: WebGLTexture | null = null;

    try {
      vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SRC);
      fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SRC);
      program = gl.createProgram();
      if (!program) throw new Error('Unable to create WebGL2 program');
      gl.attachShader(program, vs);
      gl.attachShader(program, fs);
      gl.linkProgram(program);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      vs = null;
      fs = null;

      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        gl.deleteProgram(program);
        program = null;
        return false;
      }

      vao = gl.createVertexArray();
      vbo = gl.createBuffer();
      texture = gl.createTexture();
      terrainTexture = gl.createTexture();
      auxTexture = gl.createTexture();
      if (!vao || !vbo || !texture || !terrainTexture || !auxTexture) {
        if (auxTexture) gl.deleteTexture(auxTexture);
        if (terrainTexture) gl.deleteTexture(terrainTexture);
        if (texture) gl.deleteTexture(texture);
        if (vbo) gl.deleteBuffer(vbo);
        if (vao) gl.deleteVertexArray(vao);
        gl.deleteProgram(program);
        return false;
      }

      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
        gl.STATIC_DRAW,
      );
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.bindVertexArray(null);

      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        this.gridW,
        this.gridH,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        this.rgbaBuffer,
      );

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, terrainTexture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        this.gridW,
        this.gridH,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        this.terrainBuffer,
      );

      const tex2Unit = (gl as unknown as { TEXTURE2?: number }).TEXTURE2 ?? (gl.TEXTURE0 + 2);
      gl.activeTexture(tex2Unit);
      gl.bindTexture(gl.TEXTURE_2D, auxTexture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        this.gridW,
        this.gridH,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        this.auxBuffer,
      );

      this.program = program;
      this.vao = vao;
      this.vbo = vbo;
      this.texture = texture;
      this.terrainTexture = terrainTexture;
      this.auxTexture = auxTexture;
      this.lastGrid = null;
      this.lastTerrainVersion = -1;
      this.lastFieldGrid = null;
      this.lastFieldVersion = -1;
      this.lastAuxGrid = null;
      this.lastAuxVersion = -1;
      this.lastAuxHadData = false;
      this.lastToroidal = null;

      this.uFieldTex = gl.getUniformLocation(program, 'uFieldTex');
      this.uTerrainTex = gl.getUniformLocation(program, 'uTerrainTex');
      this.uAuxTex = gl.getUniformLocation(program, 'uAuxTex');
      this.uCanvasSizePx = gl.getUniformLocation(program, 'uCanvasSizePx');
      this.uOriginPx = gl.getUniformLocation(program, 'uOriginPx');
      this.uWorldSizePx = gl.getUniformLocation(program, 'uWorldSizePx');
      this.uGridSize = gl.getUniformLocation(program, 'uGridSize');
      this.uLayerFlags = gl.getUniformLocation(program, 'uLayerFlags');
      this.uExtraFlags = gl.getUniformLocation(program, 'uExtraFlags');
      this.uVisualPreset = gl.getUniformLocation(program, 'uVisualPreset');
      this.uTerrainFlag = gl.getUniformLocation(program, 'uTerrainFlag');
      this.uToroidal = gl.getUniformLocation(program, 'uToroidal');
      this.uDaylight = gl.getUniformLocation(program, 'uDaylight');
      this.uTempFlag = gl.getUniformLocation(program, 'uTempFlag');
      this.uDisturbance = gl.getUniformLocation(program, 'uDisturbance');
      this.uDisturbanceZone = gl.getUniformLocation(program, 'uDisturbanceZone');
      this.lastRenderKey = '';
      this.resetUniformCache();

      gl.useProgram(program);
      gl.uniform1i(this.uFieldTex, 0);
      gl.uniform1i(this.uTerrainTex, 1);
      gl.uniform1i(this.uAuxTex, 2);

      return true;
    } catch {
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      if (auxTexture) gl.deleteTexture(auxTexture);
      if (terrainTexture) gl.deleteTexture(terrainTexture);
      if (texture) gl.deleteTexture(texture);
      if (vbo) gl.deleteBuffer(vbo);
      if (vao) gl.deleteVertexArray(vao);
      if (program) gl.deleteProgram(program);
      return false;
    }
  }

  private probeWebGL2Support(): boolean {
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
      return true;
    }
    let probeCanvas: HTMLCanvasElement | null = null;
    let gl: WebGL2RenderingContext | null = null;
    let vs: WebGLShader | null = null;
    let fs: WebGLShader | null = null;
    let program: WebGLProgram | null = null;
    let probeVao: WebGLVertexArrayObject | null = null;
    let probeVbo: WebGLBuffer | null = null;
    let probeTex: WebGLTexture | null = null;
    try {
      probeCanvas = document.createElement('canvas');
      if (typeof probeCanvas.getContext !== 'function') {
        return true;
      }
      probeCanvas.width = 1;
      probeCanvas.height = 1;
      gl = probeCanvas.getContext('webgl2', {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        powerPreference: 'high-performance',
      });
      if (!gl || gl.isContextLost()) return false;
      if (typeof gl.getParameter === 'function') {
        const maxTex = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE));
        if (Number.isFinite(maxTex) && maxTex > 0 && maxTex < Math.max(this.gridW, this.gridH)) {
          return false;
        }
      }
      vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SRC);
      fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SRC);
      program = gl.createProgram();
      if (!program) return false;
      gl.attachShader(program, vs);
      gl.attachShader(program, fs);
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS) || gl.isContextLost()) {
        return false;
      }
      if (
        typeof gl.createVertexArray === 'function' &&
        typeof gl.createBuffer === 'function' &&
        typeof gl.createTexture === 'function'
      ) {
        probeVao = gl.createVertexArray();
        probeVbo = gl.createBuffer();
        probeTex = gl.createTexture();
        if (!probeVao || !probeVbo || !probeTex) return false;
      }
      return true;
    } catch {
      return false;
    } finally {
      if (gl) {
        if (probeTex && typeof gl.deleteTexture === 'function') gl.deleteTexture(probeTex);
        if (probeVbo && typeof gl.deleteBuffer === 'function') gl.deleteBuffer(probeVbo);
        if (probeVao && typeof gl.deleteVertexArray === 'function') gl.deleteVertexArray(probeVao);
        if (program) gl.deleteProgram(program);
        if (vs) gl.deleteShader(vs);
        if (fs) gl.deleteShader(fs);
        try {
          gl.getExtension('WEBGL_lose_context')?.loseContext();
        } catch {
          // Ignore extension cleanup errors in headless test environments
        }
      }
      if (probeCanvas) {
        probeCanvas.width = 0;
        probeCanvas.height = 0;
        probeCanvas = null;
      }
    }
  }

  private tryInitWebGL2(): boolean {
    if (!this.probeWebGL2Support()) {
      return false;
    }
    try {
      const gl = this.canvas.getContext('webgl2', {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        powerPreference: 'high-performance',
      });
      if (!gl) return false;
      this.gl = gl;
      if (!this.initWebGLResources(gl)) {
        this.releaseGLResources();
        try {
          gl.getExtension('WEBGL_lose_context')?.loseContext();
        } catch {
          // Ignore extension cleanup errors in headless test environments
        }
        this.gl = null;
        return false;
      }
      return true;
    } catch {
      const lostGl = this.gl;
      this.releaseGLResources();
      if (lostGl) {
        try {
          lostGl.getExtension('WEBGL_lose_context')?.loseContext();
        } catch {
          // Ignore extension cleanup errors in headless test environments
        }
      }
      this.gl = null;
      return false;
    }
  }

  private ensureGridDimensions(gridW: number, gridH: number): boolean {
    const safeW = Math.max(1, Number.isFinite(gridW) ? Math.floor(gridW) : 1);
    const safeH = Math.max(1, Number.isFinite(gridH) ? Math.floor(gridH) : 1);
    if (this.gridW === safeW && this.gridH === safeH) return true;

    if (this.gl && !this.isContextLost() && typeof this.gl.getParameter === 'function') {
      const maxTex = Number(this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE));
      if (Number.isFinite(maxTex) && maxTex > 0 && (safeW > maxTex || safeH > maxTex)) {
        this.releaseGLResources();
        this.contextLost = true;
        return false;
      }
    }

    this.gridW = safeW;
    this.gridH = safeH;
    this.rgbaBuffer = new Uint8Array(safeW * safeH * 4);
    this.terrainBuffer = new Uint8Array(safeW * safeH * 4);
    this.auxBuffer = new Uint8Array(safeW * safeH * 4);
    this.lastGrid = null;
    this.lastTerrainVersion = -1;
    this.lastFieldGrid = null;
    this.lastFieldVersion = -1;
    this.lastAuxGrid = null;
    this.lastAuxVersion = -1;
    this.lastAuxHadData = false;
    this.fallback.lastCanvas2dKey = '';
    this.lastRenderKey = '';
    this.lastToroidal = null;

    if (this.gl && !this.isContextLost()) {
      if (this.texture) {
        this.gl.activeTexture(this.gl.TEXTURE0);
        this.gl.bindTexture(this.gl.TEXTURE_2D, this.texture);
        this.gl.texImage2D(
          this.gl.TEXTURE_2D,
          0,
          this.gl.RGBA,
          safeW,
          safeH,
          0,
          this.gl.RGBA,
          this.gl.UNSIGNED_BYTE,
          this.rgbaBuffer,
        );
      }
      if (this.terrainTexture) {
        this.gl.activeTexture(this.gl.TEXTURE1);
        this.gl.bindTexture(this.gl.TEXTURE_2D, this.terrainTexture);
        this.gl.texImage2D(
          this.gl.TEXTURE_2D,
          0,
          this.gl.RGBA,
          safeW,
          safeH,
          0,
          this.gl.RGBA,
          this.gl.UNSIGNED_BYTE,
          this.terrainBuffer,
        );
      }
      if (this.auxTexture) {
        const tex2Unit = (this.gl as unknown as { TEXTURE2?: number }).TEXTURE2 ?? (this.gl.TEXTURE0 + 2);
        this.gl.activeTexture(tex2Unit);
        this.gl.bindTexture(this.gl.TEXTURE_2D, this.auxTexture);
        this.gl.texImage2D(
          this.gl.TEXTURE_2D,
          0,
          this.gl.RGBA,
          safeW,
          safeH,
          0,
          this.gl.RGBA,
          this.gl.UNSIGNED_BYTE,
          this.auxBuffer,
        );
      }
    }

    if (!resizeCanvas2DFallback(this.fallback, safeW, safeH)) {
      this.contextLost = true;
      return false;
    }
    return true;
  }

  render(
    grid: WorldGrid,
    viewport: ViewportController,
    layers: LayerVisibility,
    dpr: number,
    preset: VisualPreset = 'cinematic',
    daylight = 1.0,
    disturbanceKind = 0,
    disturbanceIntensity = 0,
    forceRedraw = false,
    disturbanceCenterX = 0,
    disturbanceCenterY = 0,
    disturbanceRadius = 0,
  ): boolean {
    if (
      this.isContextLost() ||
      !Number.isFinite(dpr) ||
      dpr <= 0 ||
      this.canvas.width <= 0 ||
      this.canvas.height <= 0 ||
      grid.cols <= 0 ||
      grid.rows <= 0
    ) {
      return false;
    }

    if (!this.ensureGridDimensions(grid.cols, grid.rows)) {
      return false;
    }
    const fieldDirty = isFieldUploadNeeded(this.lastFieldGrid, this.lastFieldVersion, grid);
    const terrainDirty = isTerrainUploadNeeded(this.lastGrid, this.lastTerrainVersion, grid);
    const transform = viewport.getTransform(this.transformScratch);
    if (
      !Number.isFinite(transform.scale) ||
      transform.scale <= 0 ||
      !Number.isFinite(transform.worldWidthPx) ||
      transform.worldWidthPx <= 0 ||
      !Number.isFinite(transform.worldHeightPx) ||
      transform.worldHeightPx <= 0
    ) {
      return false;
    }
    const presetVal = preset === 'scientific' ? 1.0 : preset === 'turbo' ? 2.0 : 0.0;
    const safeDaylight = Number.isFinite(daylight) ? Math.min(1, Math.max(0, daylight)) : 1.0;
    const safeDistIntensity = Number.isFinite(disturbanceIntensity)
      ? Math.min(1, Math.max(0, disturbanceIntensity))
      : 0;
    const safeDistCx = Number.isFinite(disturbanceCenterX) ? disturbanceCenterX : 0;
    const safeDistCy = Number.isFinite(disturbanceCenterY) ? disturbanceCenterY : 0;
    const safeDistRad = Number.isFinite(disturbanceRadius) ? Math.max(0, disturbanceRadius) : 0;
    const hasAuxFire = grid.activeFireCells > 0;
    const wantsAux = Boolean(layers.temperature || hasAuxFire);
    const auxDirty =
      (wantsAux &&
        (this.lastAuxGrid !== grid ||
          terrainDirty ||
          this.lastAuxVersion !== grid.fieldVersion ||
          !this.lastAuxHadData)) ||
      (!wantsAux && this.lastAuxHadData);
    const layerBits =
      (layers.terrain ? 1 : 0) |
      (layers.nutrients ? 2 : 0) |
      (layers.pheromones ? 4 : 0) |
      (layers.hazard ? 8 : 0) |
      (layers.contours ? 16 : 0) |
      (layers.grid ? 32 : 0) |
      (layers.temperature ? 64 : 0);
    const distKey =
      safeDistIntensity > 0.01 && disturbanceKind > 0
        ? `${disturbanceKind}:${Math.round(safeDistIntensity * 40)}:${Math.round(safeDistCx)}:${Math.round(safeDistCy)}:${Math.round(safeDistRad)}`
        : '0';
    const renderKey = `${this.canvas.width}x${this.canvas.height}:${dpr.toFixed(3)}:${grid.cols}x${grid.rows}:${grid.cellScale}:${grid.fieldVersion}:${grid.terrainVersion}:${transform.originX},${transform.originY},${transform.worldWidthPx},${transform.worldHeightPx}:${layerBits}:${presetVal}:1:${Math.round(safeDaylight * 100)}:${distKey}:${hasAuxFire ? 1 : 0}`;
    if (!forceRedraw && !fieldDirty && !terrainDirty && !auxDirty && renderKey === this.lastRenderKey) {
      return false;
    }
    this.lastRenderKey = renderKey;

    if (fieldDirty) {
      grid.packRGBA(this.rgbaBuffer);
    }
    if (terrainDirty) {
      grid.packTerrainRGBA(this.terrainBuffer);
    }
    if (auxDirty) {
      if (wantsAux) {
        grid.packAuxRGBA(this.auxBuffer);
      } else {
        this.auxBuffer.fill(0);
      }
    }

    if (
      this.mode === 'webgl2' &&
      this.gl &&
      this.program &&
      this.vao &&
      this.texture &&
      this.terrainTexture &&
      this.auxTexture
    ) {
      const gl = this.gl;
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      gl.useProgram(this.program);
      gl.bindVertexArray(this.vao);

      const toroidal = true;
      const wrapChanged = this.lastToroidal !== toroidal;
      const wrapMode = gl.REPEAT;

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.texture);
      if (wrapChanged) {
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrapMode);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrapMode);
      }
      if (fieldDirty) {
        gl.texSubImage2D(
          gl.TEXTURE_2D,
          0,
          0,
          0,
          grid.cols,
          grid.rows,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          this.rgbaBuffer,
        );
        this.lastFieldGrid = grid;
        this.lastFieldVersion = grid.fieldVersion;
      }

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.terrainTexture);
      if (wrapChanged) {
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrapMode);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrapMode);
      }
      if (terrainDirty) {
        gl.texSubImage2D(
          gl.TEXTURE_2D,
          0,
          0,
          0,
          grid.cols,
          grid.rows,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          this.terrainBuffer,
        );
        this.lastGrid = grid;
        this.lastTerrainVersion = grid.terrainVersion;
      }
      const tex2Unit = (gl as unknown as { TEXTURE2?: number }).TEXTURE2 ?? (gl.TEXTURE0 + 2);
      gl.activeTexture(tex2Unit);
      gl.bindTexture(gl.TEXTURE_2D, this.auxTexture);
      if (wrapChanged) {
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrapMode);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrapMode);
      }
      if (auxDirty) {
        gl.texSubImage2D(
          gl.TEXTURE_2D,
          0,
          0,
          0,
          grid.cols,
          grid.rows,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          this.auxBuffer,
        );
        this.lastAuxGrid = grid;
        this.lastAuxVersion = grid.fieldVersion;
        this.lastAuxHadData = wantsAux;
      }
      this.lastToroidal = toroidal;

      if (this.lastUniformCanvasW !== this.canvas.width || this.lastUniformCanvasH !== this.canvas.height) {
        this.lastUniformCanvasW = this.canvas.width;
        this.lastUniformCanvasH = this.canvas.height;
        gl.uniform2f(this.uCanvasSizePx, this.canvas.width, this.canvas.height);
      }
      gl.uniform2f(this.uOriginPx, transform.originX * dpr, transform.originY * dpr);
      gl.uniform2f(
        this.uWorldSizePx,
        transform.worldWidthPx * dpr,
        transform.worldHeightPx * dpr,
      );
      if (this.lastUniformGridW !== grid.cols || this.lastUniformGridH !== grid.rows) {
        this.lastUniformGridW = grid.cols;
        this.lastUniformGridH = grid.rows;
        gl.uniform2f(this.uGridSize, grid.cols, grid.rows);
      }
      const rgbLayerBits = layerBits & 15;
      if (this.lastUniformLayerBits !== rgbLayerBits) {
        this.lastUniformLayerBits = rgbLayerBits;
        gl.uniform3f(
          this.uLayerFlags,
          layers.nutrients ? 1.0 : 0.0,
          layers.pheromones ? 1.0 : 0.0,
          layers.hazard ? 1.0 : 0.0,
        );
      }
      const extraBits = (layers.contours ? 1 : 0) | (layers.grid ? 2 : 0);
      if (this.lastUniformExtraBits !== extraBits) {
        this.lastUniformExtraBits = extraBits;
        gl.uniform2f(this.uExtraFlags, layers.contours ? 1.0 : 0.0, layers.grid ? 1.0 : 0.0);
      }
      if (this.lastUniformPreset !== presetVal) {
        this.lastUniformPreset = presetVal;
        gl.uniform1f(this.uVisualPreset, presetVal);
      }
      const terrainFlag = layers.terrain ? 1 : 0;
      if (this.lastUniformTerrainFlag !== terrainFlag) {
        this.lastUniformTerrainFlag = terrainFlag;
        gl.uniform1f(this.uTerrainFlag, terrainFlag);
      }
      const toroidalFlag = 1;
      if (this.lastUniformToroidal !== toroidalFlag) {
        this.lastUniformToroidal = toroidalFlag;
        gl.uniform1f(this.uToroidal, toroidalFlag);
      }
      if (this.uDaylight) gl.uniform1f(this.uDaylight, safeDaylight);
      const tempFlag = layers.temperature ? 1 : 0;
      if (this.lastUniformTempFlag !== tempFlag) {
        this.lastUniformTempFlag = tempFlag;
        if (this.uTempFlag) gl.uniform1f(this.uTempFlag, tempFlag);
      }
      if (this.uDisturbance) gl.uniform2f(this.uDisturbance, disturbanceKind, safeDistIntensity);
      if (this.uDisturbanceZone) {
        const invScale = 1.0 / Math.max(1, grid.cellScale);
        gl.uniform3f(
          this.uDisturbanceZone,
          safeDistCx * invScale,
          safeDistCy * invScale,
          safeDistRad * invScale,
        );
      }

      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      return true;
    }

    const ok = renderCanvas2DFallback(this.fallback, {
      canvas: this.canvas,
      grid,
      viewport,
      layers,
      dpr,
      preset,
      safeDaylight,
      disturbanceKind,
      safeDistIntensity,
      safeDistCx,
      safeDistCy,
      safeDistRad,
      distKey,
      fieldDirty,
      terrainDirty,
      rgbaBuffer: this.rgbaBuffer,
      terrainBuffer: this.terrainBuffer,
      auxBuffer: this.auxBuffer,
      hasAuxFire,
    });
    if (ok) {
      if (fieldDirty) {
        this.lastFieldGrid = grid;
        this.lastFieldVersion = grid.fieldVersion;
      }
      if (terrainDirty) {
        this.lastGrid = grid;
        this.lastTerrainVersion = grid.terrainVersion;
      }
      if (auxDirty) {
        this.lastAuxGrid = grid;
        this.lastAuxVersion = grid.fieldVersion;
        this.lastAuxHadData = wantsAux;
      }
    }
    return ok;
  }

  dispose(): void {
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
    this.releaseGLResources();
    this.gl = null;
    disposeCanvas2DFallback(this.fallback);
  }
}
