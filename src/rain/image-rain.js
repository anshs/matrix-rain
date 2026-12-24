import * as THREE from 'three';
import { ACTIVE_CHARSET } from './characters.js';
import { createGlyphAtlas } from './glyph-atlas.js';

const FONT_SIZE = 32;
const TRAIL_LENGTH = 30;
const GLOW_MAX_BLUR = 5;
const MAX_DEPTH_SLICES = 24;

// Pre-allocated dummy object for instance matrix writes (zero loop allocations).
const _dummy = new THREE.Object3D();

// Shared 1x1 fallback depth texture used until a real depth map is assigned.
const _fallbackDepthData = new Uint8Array([128]);
const _fallbackDepthTex = new THREE.DataTexture(
  _fallbackDepthData,
  1,
  1,
  THREE.RedFormat,
  THREE.UnsignedByteType
);
_fallbackDepthTex.needsUpdate = true;

const VERTEX_SHADER = `
  attribute float aSliceNorm;

  varying vec2 vUv;
  varying float vSliceNorm;

  void main() {
    vUv = uv;
    vSliceNorm = aSliceNorm;
    vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const FRAGMENT_SHADER = `
  uniform sampler2D imageTex;
  uniform sampler2D depthTex;
  uniform sampler2D glyphTex;
  uniform float hasDepth;
  uniform float sliceCount;
  uniform float time;
  uniform float age;
  uniform float fadeInDuration;
  uniform vec2 atlasCells;
  uniform vec2 gridSize;
  uniform float colorProminence;
  uniform float contrastBoost;
  uniform float brightness;

  varying vec2 vUv;
  varying float vSliceNorm;

  float random(vec2 st) {
    return fract(sin(dot(st.xy, vec2(12.9898, 78.233))) * 43758.5453123);
  }

  void main() {
    // Calculate discrete grid cells
    vec2 cell = floor(vUv * gridSize);
    vec2 cellUv = fract(vUv * gridSize);

    // Sample the image color at the center of the current cell
    vec2 imgSampleUv = (cell + 0.5) / gridSize;
    vec4 imgColor = texture2D(imageTex, imgSampleUv);
    if (imgColor.a < 0.05) discard;

    // Early depth-slice rejection keeps unused layers nearly free on the GPU
    float sliceWeight = 1.0;
    float depthShade = 1.0;
    if (hasDepth > 0.5) {
      float depthVal = texture2D(depthTex, imgSampleUv).r;
      float bandWidth = 1.0 / max(sliceCount, 1.0);
      float sliceDist = abs(depthVal - vSliceNorm);
      sliceWeight = 1.0 - smoothstep(bandWidth * 0.35, bandWidth * 0.85, sliceDist);
      if (sliceWeight <= 0.01) discard;
      // Subtle near/far brightness cue enhances 3D separation even head-on
      depthShade = mix(0.62, 1.18, vSliceNorm);
    }

    // Process image color contrast & brightness
    vec3 imgRgb = imgColor.rgb * brightness * depthShade;
    if (contrastBoost > 0.5) {
      imgRgb = clamp(((imgRgb - 0.5) * 1.5) + 0.5, 0.0, 1.0);
    }

    // Random values for column characteristics
    float colRand = random(vec2(cell.x, 0.0));
    float charRand = random(cell);

    // Offset rain phase slightly per depth slice for parallax richness
    float slicePhase = vSliceNorm * 1.73;
    float speed = 0.3 + colRand * 0.7;
    float totalDrops = gridSize.y / 20.0;
    float fallPhase = fract((cell.y / gridSize.y) * totalDrops + time * speed + colRand + slicePhase);

    // Pick a random character index
    float charIndex = floor(charRand * atlasCells.x);
    float trailVisibility = 0.6;

    vec3 finalColor = vec3(0.0);
    float finalAlpha = 0.0;

    if (fallPhase <= trailVisibility) {
      float normalizedTrailPos = fallPhase / trailVisibility;
      float tIndex = floor(normalizedTrailPos * atlasCells.y);
      float atlasY = atlasCells.y - 1.0 - tIndex;
      vec2 atlasCellSize = 1.0 / atlasCells;
      vec2 glyphUv = vec2(
        (charIndex + cellUv.x) * atlasCellSize.x,
        (atlasY + cellUv.y) * atlasCellSize.y
      );

      vec4 atlasColor = texture2D(glyphTex, glyphUv);
      if (atlasColor.a > 0.05) {
        vec3 greenBase = mix(
          vec3(0.0, 1.0, 0.0),
          vec3(1.0, 1.0, 0.8),
          max(0.0, 1.0 - normalizedTrailPos * 10.0)
        );
        finalColor = mix(greenBase, imgRgb, colorProminence) * atlasColor.rgb;
        finalAlpha = atlasColor.a;
      }
    } else {
      float atlasY = 0.0;
      vec2 atlasCellSize = 1.0 / atlasCells;
      vec2 glyphUv = vec2(
        (charIndex + cellUv.x) * atlasCellSize.x,
        (atlasY + cellUv.y) * atlasCellSize.y
      );

      vec4 atlasColor = texture2D(glyphTex, glyphUv);
      if (atlasColor.a > 0.05) {
        finalColor = mix(vec3(0.0, 0.2, 0.0), imgRgb * 0.4, colorProminence) * atlasColor.rgb;
        finalAlpha = atlasColor.a * 0.4;
      }
    }

    // Create an irregular, organic shape that dissipates at the edges
    vec2 fromCenter = imgSampleUv - vec2(0.5);
    float dist = length(fromCenter * 2.0);
    float angle = atan(fromCenter.y, fromCenter.x);
    float blobNoise = sin(angle * 3.0) * 0.05 + cos(angle * 7.0) * 0.05;
    float modifiedDist = dist + blobNoise;
    float densityThreshold = smoothstep(0.6, 1.0, modifiedDist);
    if (charRand < densityThreshold) discard;

    finalAlpha *= 1.0 - smoothstep(0.8, 1.0, modifiedDist);
    finalAlpha *= sliceWeight;

    // Organic Fade In
    float fadeProgress = clamp(age / fadeInDuration, 0.0, 1.0);
    finalAlpha *= fadeProgress;

    if (finalAlpha <= 0.01) discard;

    gl_FragColor = vec4(finalColor, finalAlpha);
  }
`;

/**
 * Updates instance Z offsets, slice attributes, and bounding sphere for layered depth rendering.
 * Falls back to a single centered plane when no depth map is loaded.
 * @param {THREE.InstancedMesh} instancedMesh - Target instanced mesh of depth planes.
 * @param {Float32Array} sliceNorms - Backing typed array for the aSliceNorm attribute.
 * @param {THREE.InstancedBufferAttribute} sliceAttr - Instanced attribute storing normalized Z.
 * @param {object} uniforms - ShaderMaterial uniforms object.
 * @param {boolean} hasDepth - Whether a processed depth texture is bound.
 * @param {number} sliceCount - Requested number of depth slices.
 * @param {number} depthStrength - Total Z span between the farthest and nearest slice.
 * @returns {void}
 */
function applySliceLayout(
  instancedMesh,
  sliceNorms,
  sliceAttr,
  uniforms,
  hasDepth,
  sliceCount,
  depthStrength
) {
  const clampedCount = hasDepth
    ? Math.max(2, Math.min(MAX_DEPTH_SLICES, Math.round(sliceCount)))
    : 1;

  instancedMesh.count = clampedCount;
  uniforms.hasDepth.value = hasDepth ? 1.0 : 0.0;
  uniforms.sliceCount.value = clampedCount;

  for (let i = 0; i < clampedCount; i++) {
    const norm = clampedCount === 1 ? 0.5 : i / (clampedCount - 1);
    const zOffset = hasDepth ? (norm - 0.5) * depthStrength : 0;
    sliceNorms[i] = norm;
    _dummy.position.set(0, 0, zOffset);
    _dummy.rotation.set(0, 0, 0);
    _dummy.scale.set(1, 1, 1);
    _dummy.updateMatrix();
    instancedMesh.setMatrixAt(i, _dummy.matrix);
  }

  sliceAttr.needsUpdate = true;
  instancedMesh.instanceMatrix.needsUpdate = true;
  instancedMesh.computeBoundingBox();
  instancedMesh.computeBoundingSphere();
}

/**
 * Sets up a GPU-accelerated Matrix image rain mesh using InstancedMesh depth slices.
 * Renders as a single flat plane until a depth texture is provided, then expands into
 * staggered upright slices across Z in one draw call.
 * @param {THREE.Scene} scene - Three.js scene (unused directly; kept for API compatibility).
 * @param {object} [options={}] - Configuration options.
 * @returns {{
 *   update: (dt: number) => void,
 *   mesh: THREE.Group,
 *   imageKey: string|null,
 *   setDepthTexture: (tex: THREE.DataTexture|null) => void,
 *   setDepthSettings: (strength: number, slices: number) => void,
 *   dispose: () => void
 * }} Image rain instance controller.
 */
export function setupImageRain(scene, options = {}) {
  const {
    imageSrc = 'src/assets/test.jpg',
    imageKey = null,
    depthUrl = null,
    depthTexture = null,
    depthEnabled = true,
    depthStrength = 18,
    depthSlices = 14,
    density = 2.0,
    colorProminence = 1.0,
    contrastBoost = true,
    brightness = 1.2,
    fadeInDuration = 5.0
  } = options;

  let currentDepthTex = depthTexture;
  let ownedDepthTex = null;
  let currentDepthEnabled = depthEnabled;
  let currentDepthStrength = depthStrength;
  let currentDepthSlices = depthSlices;

  const charW = 0.5 / density;
  const charH = 0.5 / density;
  const atlasCellWidth = FONT_SIZE + GLOW_MAX_BLUR * 2 + 4;
  const atlasCellHeight = FONT_SIZE + GLOW_MAX_BLUR * 2 + 4;

  let glyphTexture;
  const { atlasCanvas } = createGlyphAtlas(
    ACTIVE_CHARSET,
    atlasCellWidth,
    atlasCellHeight,
    FONT_SIZE,
    TRAIL_LENGTH,
    '#ffffff',
    { r: 255, g: 255, b: 255, a: 1 },
    { r: 255, g: 255, b: 255, a: 0 },
    '#ffffff',
    GLOW_MAX_BLUR,
    () => { if (glyphTexture) glyphTexture.needsUpdate = true; }
  );

  glyphTexture = new THREE.CanvasTexture(atlasCanvas);
  glyphTexture.minFilter = THREE.LinearFilter;
  glyphTexture.magFilter = THREE.LinearFilter;

  const sliceNorms = new Float32Array(MAX_DEPTH_SLICES);
  const sliceAttr = new THREE.InstancedBufferAttribute(sliceNorms, 1);

  const uniforms = {
    imageTex: { value: null },
    depthTex: { value: currentDepthTex || _fallbackDepthTex },
    glyphTex: { value: glyphTexture },
    hasDepth: { value: currentDepthTex && currentDepthEnabled ? 1.0 : 0.0 },
    sliceCount: { value: currentDepthTex && currentDepthEnabled ? currentDepthSlices : 1.0 },
    time: { value: 0 },
    age: { value: 0 },
    fadeInDuration: { value: fadeInDuration },
    atlasCells: { value: new THREE.Vector2(ACTIVE_CHARSET.length, TRAIL_LENGTH) },
    gridSize: { value: new THREE.Vector2(1, 1) },
    colorProminence: { value: colorProminence },
    contrastBoost: { value: contrastBoost ? 1.0 : 0.0 },
    brightness: { value: brightness }
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER
  });

  let geometry = new THREE.PlaneGeometry(1, 1);
  geometry.setAttribute('aSliceNorm', sliceAttr);

  const mesh = new THREE.InstancedMesh(geometry, material, MAX_DEPTH_SLICES);
  mesh.visible = false;

  function refreshLayout() {
    applySliceLayout(
      mesh,
      sliceNorms,
      sliceAttr,
      uniforms,
      Boolean(currentDepthTex && currentDepthEnabled),
      currentDepthSlices,
      currentDepthStrength
    );
  }

  refreshLayout();

  const textureLoader = new THREE.TextureLoader();
  if (!currentDepthTex && depthUrl) {
    ownedDepthTex = textureLoader.load(depthUrl, (tex) => {
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.generateMipmaps = false;
      currentDepthTex = tex;
      uniforms.depthTex.value = tex;
      refreshLayout();
    });
  }

  const imageTexture = textureLoader.load(imageSrc, (texture) => {
    const imgW = texture.image.width;
    const imgH = texture.image.height;

    const MAX_SIZE = 80;
    let finalW = imgW;
    let finalH = imgH;
    if (finalW > MAX_SIZE || finalH > MAX_SIZE) {
      if (finalW > finalH) {
        finalH = (MAX_SIZE / finalW) * finalH;
        finalW = MAX_SIZE;
      } else {
        finalW = (MAX_SIZE / finalH) * finalW;
        finalH = MAX_SIZE;
      }
    }

    geometry.dispose();
    geometry = new THREE.PlaneGeometry(finalW, finalH);
    geometry.setAttribute('aSliceNorm', sliceAttr);
    mesh.geometry = geometry;

    uniforms.gridSize.value.set(finalW / charW, finalH / charH);
    uniforms.imageTex.value = texture;

    refreshLayout();
    mesh.visible = true;
  });

  const group = new THREE.Group();
  group.add(mesh);

  return {
    update: (dt) => {
      uniforms.time.value += dt / 1000;
      uniforms.age.value += dt / 1000;
    },
    mesh: group,
    imageKey,
    setDepthTexture: (tex) => {
      currentDepthTex = tex;
      uniforms.depthTex.value = tex || _fallbackDepthTex;
      refreshLayout();
    },
    setDepthEnabled: (enabled) => {
      currentDepthEnabled = Boolean(enabled);
      refreshLayout();
    },
    setDepthSettings: (strength, slices) => {
      currentDepthStrength = strength;
      currentDepthSlices = slices;
      refreshLayout();
    },
    dispose: () => {
      geometry.dispose();
      material.dispose();
      imageTexture.dispose();
      if (ownedDepthTex) ownedDepthTex.dispose();
      glyphTexture.dispose();
    }
  };
}
