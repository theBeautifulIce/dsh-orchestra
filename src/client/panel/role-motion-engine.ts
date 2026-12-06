/**
 * SPDX-License-Identifier: MIT
 * Original Orchestra mesh-card player. This small renderer consumes the
 * project-owned orchestra.mesh-rig format. It does not load MOC3, link Cubism
 * Core, or copy a proprietary runtime. The separate MOC3 is an asset export.
 */
export type MeshRig = {
  format: 'orchestra.mesh-rig';
  version: 1;
  name: string;
  canvas: { width: number; height: number; pixelsPerUnit: number };
  parameters: Array<{ id: string; min: number; max: number; default: number }>;
  textures: string[];
  meshes: Array<{
    id: string;
    texture: number;
    form: 'normal' | 'ultimate';
    positions: number[];
    uvs: number[];
    indices: number[];
    deformations: Array<{ parameter: string; negative: number[]; positive: number[] }>;
  }>;
  motions: Record<string, {
    duration: number;
    loop: boolean;
    curves: Array<{ parameter: string; keys: Array<[number, number]> }>;
  }>;
};

export type MeshCardPlayer = {
  /** Seconds on the 24-second cycle. Pointer coordinates are normalized 0..1. */
  render: (seconds: number, pointer?: { x: number; y: number }) => void;
  dispose: () => void;
};

type Mesh = MeshRig['meshes'][number];
type Values = Record<string, number>;
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** Validate once at the import boundary; rendering never trusts foreign sizes. */
export function validateMeshRig(rig: MeshRig): void {
  if (!rig || rig.format !== 'orchestra.mesh-rig' || rig.version !== 1) throw new Error('Unsupported card rig');
  for (const value of [rig.canvas?.width, rig.canvas?.height, rig.canvas?.pixelsPerUnit]) {
    if (!finite(value) || value <= 0 || value > 8192) throw new Error('Invalid card canvas');
  }
  if (!Array.isArray(rig.parameters) || rig.parameters.length < 1 || rig.parameters.length > 32) throw new Error('Invalid card parameters');
  const parameterIds = new Set<string>();
  for (const parameter of rig.parameters) {
    if (typeof parameter?.id !== 'string' || !parameter.id || parameterIds.has(parameter.id)
      || ![parameter.min, parameter.max, parameter.default].every(finite)
      || parameter.min >= parameter.max || parameter.default < parameter.min || parameter.default > parameter.max) {
      throw new Error('Invalid card parameter');
    }
    parameterIds.add(parameter.id);
  }
  if (!parameterIds.has('ParamForm') || !Array.isArray(rig.textures) || rig.textures.length < 1 || rig.textures.length > 4
    || !Array.isArray(rig.meshes) || rig.meshes.length < 1 || rig.meshes.length > 8) throw new Error('Invalid card meshes');
  let totalVertices = 0;
  const meshIds = new Set<string>();
  for (const mesh of rig.meshes) {
    const length = mesh.positions?.length;
    if (typeof mesh.id !== 'string' || meshIds.has(mesh.id)) throw new Error('Duplicate card mesh');
    meshIds.add(mesh.id);
    if (!Array.isArray(mesh.positions) || length < 6 || length % 2 !== 0 || length > 32768
      || !mesh.positions.every(finite) || !Array.isArray(mesh.uvs) || mesh.uvs.length !== length
      || !mesh.uvs.every(value => finite(value) && value >= 0 && value <= 1)
      || !Number.isInteger(mesh.texture) || mesh.texture < 0 || mesh.texture >= rig.textures.length
      || (mesh.form !== 'normal' && mesh.form !== 'ultimate')
      || !Array.isArray(mesh.indices) || mesh.indices.length < 3 || mesh.indices.length % 3 !== 0 || mesh.indices.length > 100000
      || !mesh.indices.every(index => Number.isInteger(index) && index >= 0 && index < length / 2)) throw new Error('Invalid card mesh geometry');
    totalVertices += length / 2;
    if (totalVertices > 16384 || !Array.isArray(mesh.deformations) || mesh.deformations.length > 32) throw new Error('Card rig is too large');
    const shapeIds = new Set<string>();
    for (const shape of mesh.deformations) {
      if (!parameterIds.has(shape.parameter) || shapeIds.has(shape.parameter)
        || !Array.isArray(shape.negative) || !Array.isArray(shape.positive)
        || shape.negative.length !== length || shape.positive.length !== length
        || !shape.negative.every(finite) || !shape.positive.every(finite)) throw new Error('Invalid card deformation');
      shapeIds.add(shape.parameter);
    }
  }
  const cycle = rig.motions?.cycle;
  if (!cycle || !finite(cycle.duration) || cycle.duration <= 0 || cycle.duration > 300 || !Array.isArray(cycle.curves)
    || cycle.curves.length > 32) throw new Error('Invalid card animation');
  const curveIds = new Set<string>();
  for (const curve of cycle.curves) {
    if (!parameterIds.has(curve.parameter) || curveIds.has(curve.parameter) || !Array.isArray(curve.keys)
      || curve.keys.length < 2 || curve.keys.length > 10000) throw new Error('Invalid card animation curve');
    curveIds.add(curve.parameter);
    let previous = -1;
    for (const key of curve.keys) {
      if (!Array.isArray(key) || key.length !== 2 || !key.every(finite) || key[0] < 0
        || key[0] > cycle.duration + 0.001 || key[0] <= previous) throw new Error('Invalid card animation key');
      previous = key[0];
    }
  }
}

function curveValue(keys: Array<[number, number]>, time: number): number {
  // validateMeshRig guarantees at least two strictly ordered keys.
  if (time <= keys[0]![0]) return keys[0]![1];
  let low = 0;
  let high = keys.length - 1;
  if (time >= keys[high]![0]) return keys[high]![1];
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (keys[middle]![0] <= time) low = middle; else high = middle;
  }
  const a = keys[low]!;
  const b = keys[high]!;
  return a[1] + (b[1] - a[1]) * (time - a[0]) / (b[0] - a[0]);
}

function sampleValues(rig: MeshRig, seconds: number, pointer?: { x: number; y: number }): Values {
  const values: Values = Object.create(null) as Values;
  for (const parameter of rig.parameters) values[parameter.id] = parameter.default;
  const motion = rig.motions.cycle!;
  const clock = finite(seconds) ? seconds : 0;
  const time = ((clock % motion.duration) + motion.duration) % motion.duration;
  for (const curve of motion.curves) values[curve.parameter] = curveValue(curve.keys, time);
  if (pointer && finite(pointer.x) && finite(pointer.y)) {
    values.ParamHeadTurn = (values.ParamHeadTurn ?? 0) + (clamp(pointer.x, 0, 1) - 0.5) * 0.45;
    values.ParamFloat = (values.ParamFloat ?? 0) + (0.5 - clamp(pointer.y, 0, 1)) * 0.10;
  }
  for (const parameter of rig.parameters) values[parameter.id] = clamp(values[parameter.id] ?? parameter.default, parameter.min, parameter.max);
  return values;
}

function deformInto(mesh: Mesh, values: Values, target: Float32Array): void {
  target.set(mesh.positions);
  for (const shape of mesh.deformations) {
    const value = values[shape.parameter] ?? 0;
    if (Math.abs(value) < 0.000001) continue;
    const delta = value < 0 ? shape.negative : shape.positive;
    const weight = Math.abs(value);
    for (let i = 0; i < target.length; i += 1) target[i] = target[i]! + delta[i]! * weight;
  }
}

/** Pure sampling used by the exporter parity audit, without WebGL or the DOM. */
export function evaluateMeshRig(rig: MeshRig, seconds: number, pointer?: { x: number; y: number }): {
  parameters: Values;
  meshes: Array<{ id: string; opacity: number; vertices: Float32Array }>;
} {
  validateMeshRig(rig);
  const parameters = sampleValues(rig, seconds, pointer);
  const form = parameters.ParamForm ?? 0;
  return {
    parameters,
    meshes: rig.meshes.map(mesh => {
      const vertices = new Float32Array(mesh.positions.length);
      deformInto(mesh, parameters, vertices);
      return { id: mesh.id, vertices, opacity: mesh.form === 'normal' ? 1 - form : form };
    }),
  };
}

function loadImage(source: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => {
      image.onload = null; image.onerror = null;
      if (image.naturalWidth < 1 || image.naturalHeight < 1) reject(new Error('Empty card texture'));
      else resolve(image);
    };
    image.onerror = () => { image.onload = null; image.onerror = null; reject(new Error('Card texture could not be loaded')); };
    image.src = source;
  });
}

/**
 * The caller owns RAF, visibility, reduced motion, canvas size and fallback.
 * This player creates no timers and performs no network requests of its own.
 */
export async function createMeshCardPlayer(
  canvas: HTMLCanvasElement,
  options: { rig: MeshRig; textures: readonly string[] },
): Promise<MeshCardPlayer> {
  const { rig } = options;
  validateMeshRig(rig);
  if (options.textures.length !== rig.textures.length || options.textures.some(source => typeof source !== 'string' || !source)) {
    throw new Error('Card texture count does not match the rig');
  }
  const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: true, depth: false, stencil: false, preserveDrawingBuffer: false });
  if (!gl) throw new Error('WebGL is unavailable');
  const buffers: WebGLBuffer[] = [];
  const textures: WebGLTexture[] = [];
  const shaders: WebGLShader[] = [];
  let program: WebGLProgram | null = null;
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    for (const buffer of buffers) gl.deleteBuffer(buffer);
    for (const texture of textures) gl.deleteTexture(texture);
    for (const shader of shaders) gl.deleteShader(shader);
    if (program) gl.deleteProgram(program);
  };
  try {
    const compile = (type: number, source: string) => {
      const shader = gl.createShader(type);
      if (!shader) throw new Error('Card shader allocation failed');
      shaders.push(shader);
      gl.shaderSource(shader, source); gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error('Card shader compilation failed');
      return shader;
    };
    const vertex = compile(gl.VERTEX_SHADER, 'attribute vec2 aPosition; attribute vec2 aUV; uniform vec2 uScale; varying vec2 vUV; void main(){vUV=aUV;gl_Position=vec4(aPosition*uScale,0.0,1.0);}');
    const fragment = compile(gl.FRAGMENT_SHADER, 'precision mediump float; varying vec2 vUV; uniform sampler2D uTexture; uniform float uOpacity; void main(){gl_FragColor=texture2D(uTexture,vUV)*uOpacity;}');
    program = gl.createProgram();
    if (!program) throw new Error('Card program allocation failed');
    gl.attachShader(program, vertex); gl.attachShader(program, fragment); gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('Card shader link failed');
    const positionLocation = gl.getAttribLocation(program, 'aPosition');
    const uvLocation = gl.getAttribLocation(program, 'aUV');
    const scaleLocation = gl.getUniformLocation(program, 'uScale');
    const opacityLocation = gl.getUniformLocation(program, 'uOpacity');
    const samplerLocation = gl.getUniformLocation(program, 'uTexture');
    const buffer = (target: number, data: Float32Array | Uint16Array, usage: number) => {
      const value = gl.createBuffer();
      if (!value) throw new Error('Card buffer allocation failed');
      buffers.push(value); gl.bindBuffer(target, value); gl.bufferData(target, data, usage); return value;
    };
    const meshes = rig.meshes.map(mesh => ({
      mesh, vertices: new Float32Array(mesh.positions.length),
      positions: buffer(gl.ARRAY_BUFFER, new Float32Array(mesh.positions), gl.DYNAMIC_DRAW),
      uv: buffer(gl.ARRAY_BUFFER, new Float32Array(mesh.uvs), gl.STATIC_DRAW),
      indices: buffer(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(mesh.indices), gl.STATIC_DRAW),
    }));
    const images = await Promise.all(options.textures.map(loadImage));
    if (gl.isContextLost()) throw new Error('Card graphics context was lost');
    const maximum = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    for (const image of images) {
      if (image.naturalWidth > maximum || image.naturalHeight > maximum) throw new Error('Card texture exceeds graphics limits');
      // WebGL 1 only permits mipmaps for power-of-two textures. At card sizes,
      // minifying the detailed hair with LINEAR alone causes visible shimmer.
      // Resampling the upload surface keeps normalized UVs and source art intact.
      const powerOfTwo = (size: number) => 2 ** Math.ceil(Math.log2(size));
      const textureWidth = Math.min(powerOfTwo(image.naturalWidth), 2048, maximum);
      const textureHeight = Math.min(powerOfTwo(image.naturalHeight), 2048, maximum);
      let upload: TexImageSource = image;
      if (textureWidth !== image.naturalWidth || textureHeight !== image.naturalHeight) {
        const surface = document.createElement('canvas');
        surface.width = textureWidth; surface.height = textureHeight;
        const context = surface.getContext('2d');
        if (!context) throw new Error('Card texture preparation failed');
        context.imageSmoothingEnabled = true; context.imageSmoothingQuality = 'high';
        context.drawImage(image, 0, 0, textureWidth, textureHeight);
        upload = surface;
      }
      const texture = gl.createTexture();
      if (!texture) throw new Error('Card texture allocation failed');
      textures.push(texture); gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, upload);
      gl.generateMipmap(gl.TEXTURE_2D);
    }
    const render: MeshCardPlayer['render'] = (seconds, pointer) => {
      if (disposed || gl.isContextLost() || canvas.width < 1 || canvas.height < 1) return;
      const values = sampleValues(rig, seconds, pointer);
      const fit = Math.min(canvas.width / rig.canvas.width, canvas.height / rig.canvas.height) * 0.965;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(program); gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.uniform2f(scaleLocation, 2 * fit * rig.canvas.pixelsPerUnit / canvas.width, 2 * fit * rig.canvas.pixelsPerUnit / canvas.height);
      gl.uniform1i(samplerLocation, 0); gl.activeTexture(gl.TEXTURE0);
      gl.enableVertexAttribArray(positionLocation); gl.enableVertexAttribArray(uvLocation);
      for (const entry of meshes) {
        const form = values.ParamForm ?? 0;
        const opacity = clamp(entry.mesh.form === 'normal' ? 1 - form : form, 0, 1);
        if (opacity < 0.0001) continue;
        deformInto(entry.mesh, values, entry.vertices);
        gl.bindBuffer(gl.ARRAY_BUFFER, entry.positions); gl.bufferSubData(gl.ARRAY_BUFFER, 0, entry.vertices);
        gl.vertexAttribPointer(positionLocation, 2, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, entry.uv); gl.vertexAttribPointer(uvLocation, 2, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, entry.indices);
        gl.bindTexture(gl.TEXTURE_2D, textures[entry.mesh.texture]!); gl.uniform1f(opacityLocation, opacity);
        gl.drawElements(gl.TRIANGLES, entry.mesh.indices.length, gl.UNSIGNED_SHORT, 0);
      }
    };
    render(0);
    return { render, dispose };
  } catch (error) { dispose(); throw error; }
}
