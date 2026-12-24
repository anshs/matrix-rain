import { pipeline, RawImage, env } from '@huggingface/transformers';

const MODEL_ID = 'onnx-community/depth-anything-v2-small';

env.allowLocalModels = false;
env.useBrowserCache = true;

let estimatorPromise = null;
let wasmBinaryLoaded = false;
let activeBackend = '';

/**
 * Checks whether WebGPU is available inside this worker context.
 * @returns {Promise<boolean>} True if a WebGPU adapter can be requested.
 */
async function canUseWebGPU() {
  if (typeof navigator === 'undefined' || !('gpu' in navigator)) {
    return false;
  }
  try {
    const adapter = await navigator.gpu.requestAdapter();
    return Boolean(adapter);
  } catch {
    return false;
  }
}

/**
 * Fetches and decompresses the gzipped ORT WASM binary on the fly.
 * Checks gzip magic bytes (0x1f, 0x8b) so servers that auto-decompress do not break.
 * @param {string} wasmGzUrl - Absolute or base-relative URL to the .wasm.gz asset.
 * @returns {Promise<void>}
 */
async function ensureWasmBinary(wasmGzUrl) {
  if (wasmBinaryLoaded || !wasmGzUrl) return;

  self.postMessage({
    type: 'model-progress',
    status: 'Preparing WASM runtime...',
    file: '',
    progress: null
  });

  const response = await fetch(wasmGzUrl);
  if (!response.ok) {
    throw new Error(`Failed to fetch WASM runtime (${response.status})`);
  }

  const raw = new Uint8Array(await response.arrayBuffer());
  const isGzip = raw.length >= 2 && raw[0] === 0x1f && raw[1] === 0x8b;

  if (isGzip) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('Browser does not support DecompressionStream for gzip WASM');
    }
    const decompressed = new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'));
    env.backends.onnx.wasm.wasmBinary = await new Response(decompressed).arrayBuffer();
  } else {
    env.backends.onnx.wasm.wasmBinary = raw.buffer;
  }

  wasmBinaryLoaded = true;
}

/**
 * Loads the depth estimation pipeline with WebGPU preferred and WASM fallback.
 * @param {string} wasmGzUrl - URL to the gzipped ORT WASM binary.
 * @returns {Promise<Function>} Ready Transformers.js depth-estimation pipeline.
 */
async function getEstimator(wasmGzUrl) {
  if (estimatorPromise) return estimatorPromise;

  const progressCallback = (info) => {
    self.postMessage({
      type: 'model-progress',
      status: info.status || 'loading',
      file: info.file || '',
      progress: typeof info.progress === 'number' ? info.progress : null
    });
  };

  estimatorPromise = (async () => {
    await ensureWasmBinary(wasmGzUrl);

    const useGpu = await canUseWebGPU();
    if (useGpu) {
      try {
        self.postMessage({ type: 'backend', backend: 'WebGPU (fp16)' });
        const pipe = await pipeline('depth-estimation', MODEL_ID, {
          device: 'webgpu',
          dtype: 'fp16',
          progress_callback: progressCallback
        });
        activeBackend = 'WebGPU (fp16)';
        return pipe;
      } catch (err) {
        self.postMessage({
          type: 'model-progress',
          status: `WebGPU unavailable (${err?.message || 'fallback'}), switching to WASM`,
          file: '',
          progress: null
        });
      }
    }

    self.postMessage({ type: 'backend', backend: 'WASM (q8)' });
    const pipe = await pipeline('depth-estimation', MODEL_ID, {
      device: 'wasm',
      dtype: 'q8',
      progress_callback: progressCallback
    });
    activeBackend = 'WASM (q8)';
    return pipe;
  })();

  try {
    return await estimatorPromise;
  } catch (err) {
    estimatorPromise = null;
    throw err;
  }
}

/**
 * Extracts and min-max normalizes a single-channel grayscale depth buffer.
 * Ensures every depth map spans the full 0..255 range (0 = far, 255 = near).
 * @param {RawImage} depthImage - Output depth image from the pipeline.
 * @returns {Uint8Array} Normalized single-channel depth array.
 */
function normalizeDepthImage(depthImage) {
  const { width, height, channels, data } = depthImage;
  const pixelCount = width * height;
  const stride = Math.max(1, channels || 1);
  const out = new Uint8Array(pixelCount);

  let minVal = 255;
  let maxVal = 0;
  for (let i = 0; i < pixelCount; i++) {
    const v = data[i * stride];
    if (v < minVal) minVal = v;
    if (v > maxVal) maxVal = v;
  }

  const range = maxVal - minVal;
  if (range <= 0) {
    out.fill(128);
    return out;
  }

  for (let i = 0; i < pixelCount; i++) {
    out[i] = Math.round(((data[i * stride] - minVal) / range) * 255);
  }
  return out;
}

/**
 * Processes a single RGBA image buffer and posts the normalized depth map back.
 * @param {{id: number, key: string, width: number, height: number, buffer: ArrayBuffer, wasmGzUrl: string}} payload - Image task payload.
 * @returns {Promise<void>}
 */
async function handleProcess(payload) {
  const { id, key, width, height, buffer, wasmGzUrl } = payload;
  try {
    const estimator = await getEstimator(wasmGzUrl);
    const rgba = new Uint8ClampedArray(buffer);
    const image = new RawImage(rgba, width, height, 4);
    const result = await estimator(image);
    const depth = normalizeDepthImage(result.depth);

    self.postMessage(
      {
        type: 'result',
        id,
        key,
        width: result.depth.width,
        height: result.depth.height,
        backend: activeBackend,
        data: depth
      },
      [depth.buffer]
    );
  } catch (err) {
    self.postMessage({
      type: 'error',
      id,
      key,
      message: err?.message || 'Depth estimation failed'
    });
  }
}

self.onmessage = (event) => {
  const msg = event.data;
  if (msg && msg.type === 'process') {
    handleProcess(msg);
  }
};
