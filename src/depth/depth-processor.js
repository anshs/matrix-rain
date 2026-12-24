import * as THREE from 'three';
import {
  saveDepthEntry,
  loadDepthEntry,
  listDepthKeys,
  clearDepthCache as clearIndexedDB
} from './depth-cache.js';

const MAX_INFERENCE_SIZE = 512;
const WASM_GZ_URL = new URL(
  `${import.meta.env.BASE_URL}wasm/ort-wasm-simd-threaded.asyncify.wasm.gz`,
  window.location.href
).href;

/**
 * Loads an image from a URL or File and renders a resized RGBA pixel buffer.
 * Keeps inference fast and matches Depth Anything V2's compact input scale.
 * @param {{url: string, file?: File|null}} entry - Image entry to decode.
 * @returns {Promise<{width: number, height: number, buffer: ArrayBuffer}>} Resized RGBA payload.
 */
async function decodeAndResizeImage(entry) {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = entry.url;
  await img.decode();

  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  const scale = Math.min(1, MAX_INFERENCE_SIZE / Math.max(srcW, srcH));
  const width = Math.max(1, Math.round(srcW * scale));
  const height = Math.max(1, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, width, height);

  const imageData = ctx.getImageData(0, 0, width, height);
  return { width, height, buffer: imageData.data.buffer };
}

/**
 * Creates a WebGL2 single-channel THREE.DataTexture from a grayscale depth entry.
 * Uses flipY = true so row 0 aligns with TextureLoader image UVs.
 * @param {{width: number, height: number, data: Uint8Array}} entry - Normalized depth map.
 * @returns {THREE.DataTexture} Configured GPU texture ready for sampling.
 */
export function createDepthTexture(entry) {
  const texture = new THREE.DataTexture(
    entry.data,
    entry.width,
    entry.height,
    THREE.RedFormat,
    THREE.UnsignedByteType
  );
  texture.flipY = true;
  texture.unpackAlignment = 1;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Coordinates background depth estimation via Web Worker plus IndexedDB caching.
 * Caches active GPU DataTextures so repeated image spawns stay instant at 60 FPS.
 * @returns {{
 *   hydrateCacheKeys: () => Promise<Set<string>>,
 *   hasCachedDepth: (key: string) => boolean,
 *   getDepthTexture: (key: string) => THREE.DataTexture|null,
 *   loadDepthTexture: (key: string) => Promise<THREE.DataTexture|null>,
 *   processImages: (entries: Array, callbacks?: object) => Promise<{processed: number, skipped: number, cancelled: boolean}>,
 *   cancel: () => void,
 *   clearCache: () => Promise<void>,
 *   isProcessing: () => boolean,
 *   dispose: () => void
 * }} Depth processor controller.
 */
export function createDepthProcessor() {
  const cachedKeys = new Set();
  const textures = new Map();
  let worker = null;
  let nextTaskId = 1;
  let processing = false;
  let cancelRequested = false;

  function ensureWorker() {
    if (!worker) {
      worker = new Worker(new URL('./depth-worker.js', import.meta.url), { type: 'module' });
    }
    return worker;
  }

  function disposeWorker() {
    if (worker) {
      worker.terminate();
      worker = null;
    }
  }

  async function hydrateCacheKeys() {
    try {
      const keys = await listDepthKeys();
      cachedKeys.clear();
      for (let i = 0; i < keys.length; i++) {
        cachedKeys.add(keys[i]);
      }
    } catch {
      // IndexedDB can be unavailable in strict private browsing modes.
    }
    return cachedKeys;
  }

  function hasCachedDepth(key) {
    return cachedKeys.has(key);
  }

  function getDepthTexture(key) {
    return textures.get(key) || null;
  }

  async function loadDepthTexture(key) {
    const existing = textures.get(key);
    if (existing) return existing;
    if (!cachedKeys.has(key)) return null;

    const record = await loadDepthEntry(key);
    if (!record) {
      cachedKeys.delete(key);
      return null;
    }

    const texture = createDepthTexture(record);
    textures.set(key, texture);
    return texture;
  }

  function runWorkerTask(entry, payload, onModelProgress, onBackend) {
    const activeWorker = ensureWorker();
    const id = nextTaskId++;

    return new Promise((resolve, reject) => {
      const onMessage = (event) => {
        const msg = event.data;
        if (!msg) return;
        if (msg.type === 'model-progress') {
          if (onModelProgress) onModelProgress(msg);
          return;
        }
        if (msg.type === 'backend') {
          if (onBackend) onBackend(msg.backend);
          return;
        }
        if (msg.id !== id) return;
        activeWorker.removeEventListener('message', onMessage);
        activeWorker.removeEventListener('error', onError);

        if (msg.type === 'result') {
          resolve(msg);
        } else {
          reject(new Error(msg.message || 'Worker error'));
        }
      };

      const onError = (err) => {
        activeWorker.removeEventListener('message', onMessage);
        activeWorker.removeEventListener('error', onError);
        reject(new Error(err.message || 'Depth worker crashed'));
      };

      activeWorker.addEventListener('message', onMessage);
      activeWorker.addEventListener('error', onError);
      activeWorker.postMessage(
        {
          type: 'process',
          id,
          key: entry.key,
          width: payload.width,
          height: payload.height,
          buffer: payload.buffer,
          wasmGzUrl: WASM_GZ_URL
        },
        [payload.buffer]
      );
    });
  }

  async function processImages(entries, callbacks = {}) {
    if (processing || !entries || entries.length === 0) {
      return { processed: 0, skipped: 0, cancelled: false };
    }

    processing = true;
    cancelRequested = false;
    let processed = 0;
    let skipped = 0;

    try {
      for (let i = 0; i < entries.length; i++) {
        if (cancelRequested) break;
        const entry = entries[i];

        if (cachedKeys.has(entry.key)) {
          await loadDepthTexture(entry.key);
          skipped++;
          if (callbacks.onProgress) {
            callbacks.onProgress({ index: i + 1, total: entries.length, name: entry.name, status: 'cached' });
          }
          continue;
        }

        if (callbacks.onProgress) {
          callbacks.onProgress({ index: i + 1, total: entries.length, name: entry.name, status: 'processing' });
        }

        const payload = await decodeAndResizeImage(entry);
        if (cancelRequested) break;

        const result = await runWorkerTask(entry, payload, callbacks.onModelProgress, callbacks.onBackend);
        await saveDepthEntry(entry.key, result.width, result.height, result.data);

        cachedKeys.add(entry.key);
        const prevTex = textures.get(entry.key);
        if (prevTex) prevTex.dispose();

        const depthTex = createDepthTexture(result);
        textures.set(entry.key, depthTex);
        processed++;

        if (callbacks.onImageReady) {
          callbacks.onImageReady(entry.key, depthTex);
        }
      }
    } finally {
      processing = false;
    }

    return { processed, skipped, cancelled: cancelRequested };
  }

  function cancel() {
    if (!processing) return;
    cancelRequested = true;
    disposeWorker();
  }

  async function clearCache() {
    cancel();
    await clearIndexedDB();
    cachedKeys.clear();
    textures.forEach((tex) => tex.dispose());
    textures.clear();
  }

  function isProcessing() {
    return processing;
  }

  function dispose() {
    cancel();
    textures.forEach((tex) => tex.dispose());
    textures.clear();
    disposeWorker();
  }

  return {
    hydrateCacheKeys,
    hasCachedDepth,
    getDepthTexture,
    loadDepthTexture,
    processImages,
    cancel,
    clearCache,
    isProcessing,
    dispose
  };
}
