# 3D Depth Images: Breaking Out of the Flat Curtain

Right now my Matrix image rain renders Neo, Morpheus, Trinity, and Smith as flat glowing curtains floating in 3D space. Head-on the illusion holds up, but the moment I fly sideways or toggle god mode the spoon bends and it clearly looks like a poster.

I asked AI to research the best open source way to extract depth maps from 2D images and turn them into actual 3D falling code, while sticking to the rules in `AGENTS.md`.

The clear winner for lightweight, sharp monocular depth estimation is **Depth Anything V2 Small** (~25M parameters, Apache 2.0 license). **Depth Anything V3 Small** is newer and adds multi-view and camera pose features at a similar ~24.7M parameter footprint, though for single static images V2 Small is more battle-tested in ONNX ecosystems. If I pre-generate depth maps offline instead of running a model in the browser, model size stops mattering and I can even evaluate heavier models like **MoGe-2** (MIT) or Depth Anything V2 Large (non-commercial CC-BY-NC-4.0).

There are two ways to run the depth extraction:

- **Offline script in `scripts/` (fits all rules):** Just like `scripts/download_glyphs.py`, run Python once to generate tiny grayscale PNG depth maps for the 6 images in `src/assets/images/`. Zero new npm packages, zero 25 to 95 MB download for visitors, instant load on every browser.
- **In-browser via Transformers.js (breaks a rule):** Only needed if users will upload custom images or use a webcam. Runs `onnx-community/depth-anything-v2-small` (~26 MB q8 WASM, ~47 MB fp16 WebGPU) in a Web Worker, but requires adding `@huggingface/transformers`, which conflicts with the Three.js-only dependency rule in `AGENTS.md`.

For rendering the depth map in `src/rain/image-rain.js`, layered depth slices using a single `InstancedMesh` stand out as the best fit for the Matrix rain look. Each slice holds upright characters at a specific Z band, keeping the glyphs sharp without rubbery stretching when flying past them. Vertex displacement and GPU-driven point clouds are also options if I want a more continuous or volumetric silhouette.

Next up is deciding between offline depth generation vs in-browser inference, and picking the 3D rendering style before touching any shaders.
