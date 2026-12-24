# 3D Depth Images: Breaking Out of the Flat Curtain

Right now my Matrix image rain renders Neo, Morpheus, Trinity, and Smith as flat glowing curtains floating in 3D space. Head-on the illusion holds up, but flying sideways or switching to god mode bends the spoon and gives the flat plane away.

I researched open source monocular depth estimation with AI and picked **Depth Anything V2 Small** (~25M parameters, Apache 2.0 license). To support custom local image folders right in the browser, I relaxed the Three.js-only rule in `AGENTS.md` and installed `@huggingface/transformers` (v4.3.2).

To keep the render loop locked near 60 FPS, I split client-side depth processing into focused modules:

- `src/depth/depth-worker.js` runs Depth Anything V2 Small inside an ES module Web Worker, preferring WebGPU (`fp16`) and falling back to WASM (`q8`). Each output map is min-max normalized to `0..255`.
- `src/depth/depth-cache.js` persists depth maps in IndexedDB so local images are only processed once.
- `src/depth/depth-processor.js` resizes images to at most 512px before inference, tracks progress and cancellation, and caches `THREE.RedFormat` `DataTexture` handles.
- `src/rain/image-library.js` defaults to the built-in server images and switches to any user-chosen local folder, enforcing a limit of 20 images and 10 MB per image.

My first test still showed flat default images because nothing had pre-processed them yet. I added `scripts/generate_depth_maps.py` to generate compact grayscale depth PNGs into `src/assets/depth/` (~132 KB total for all 6 images). Now Neo, Morpheus, Trinity, and Smith load straight into 3D with zero waiting. I also fixed a startup race where images spawning before IndexedDB hydrated stayed flat, and switched spawning from full `lookAt(camera.position)` to yaw-only so every portrait stays perfectly vertical to the falling rain.

For rendering, `src/rain/image-rain.js` uses **layered depth slices** inside one `InstancedMesh` (1 draw call), with a toggle in Settings (`src/utils/settings-modal.js`) to drop back to fast 2D planes when desired. I also slimmed down the About modal, added a direct link to Settings there, and moved the Desktop, Mobile, and Gamepad controls into Settings.

To beat Cloudflare Pages' 25 MiB per-file limit, I gzipped the 26 MB `ort-wasm-simd-threaded.asyncify.wasm` runtime into `public/wasm/ort-wasm-simd-threaded.asyncify.wasm.gz` (6.3 MB), stripped the raw `.wasm` from `dist/assets/` via a small Vite plugin, and decompress it on the fly inside the worker using `DecompressionStream('gzip')` (checking gzip magic bytes first so auto-decompressing servers stay safe).

I also added two performance controls: closing the render loop cleanly via `cancelAnimationFrame` whenever Settings is open or depth processing is running (saving CPU/GPU compute and keeping timestamps consistent on resume), plus a toggle in Settings to disable images completely for fast, pure Matrix rain.

The final production build passed cleanly.
