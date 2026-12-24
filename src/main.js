import * as THREE from 'three';
import { setupRain3D } from './rain/matrix-3d.js';
import { setupImageRain } from './rain/image-rain.js';
import { createImageLibrary } from './rain/image-library.js';
import { createDepthProcessor } from './depth/depth-processor.js';
import { setupFPS, updateFPS } from './utils/fps.js';
import { debug, toggleDebug } from './utils/debug.js';
import { getAspect, onResize } from './utils/viewport.js';
import { enableFrustumDebug, disableFrustumDebug, updateFrustumDebug } from './utils/debug-frustum.js';
import { setupFPSCamera, updateFPSCamera } from './utils/fps-camera.js';
import { setupMobileControls } from './utils/mobile-controls.js';
import { setupGamepadControls } from './utils/gamepad-controls.js';
import { setupSettingsModal } from './utils/settings-modal.js';
import './style.css';

// Scene, Camera, Renderer Setup
const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0x000000, 150, 250);

// PerspectiveCamera: fov, aspect, near, far
const camera = new THREE.PerspectiveCamera(30, getAspect(), 15, 250);
// Move camera back to see the plane
camera.position.z = 60;

// God Mode Camera
const godCamera = new THREE.PerspectiveCamera(75, getAspect(), 1, 5000);
// Elevated and pulled back to see the whole scene
godCamera.position.set(0, 80, 120);
godCamera.lookAt(0, 0, 0);

let activeCamera = camera;

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
document.body.appendChild(renderer.domElement);

// Setup FPS camera for main camera
setupFPSCamera(camera, document.body);

// Setup Mobile Controls (will only activate if touch is supported)
setupMobileControls();

// Setup Gamepad Controls (Xbox / PlayStation via W3C Gamepad API)
const { update: updateGamepad } = setupGamepadControls(camera, {
  onToggleHUD: toggleHUD,
  onToggleFullscreen: toggleFullscreen,
  onToggleGodMode: toggleGodMode,
  onToggleHelp: toggleHelpModal,
  onCloseHelp: closeAnyModal,
});

// Setup FPS counter
setupFPS();

// Setup Matrix Rain 3D
// Always pass the main camera so the grid logic is tied to what the main camera sees
const { update: updateRain, resize: resizeRain, getMesh } = setupRain3D(scene, camera);

// Image Library & Depth Pre-Processing Pipeline
const imageLibrary = createImageLibrary();
const depthProcessor = createDepthProcessor();

let imagesEnabled = true;
let depthEnabled = true;
let depthStrength = 18;
let depthSlices = 14;
let activeBackend = '';
let settingsOpen = false;
let rafId = null;
let pausedAt = 0;

// Image Spawner settings
let nextSpawnInterval = 5 + Math.random() * 15; // Random between 5 and 20 seconds
const activeImages = [];
let lastSpawnTime = performance.now();
const frustum = new THREE.Frustum();
const projScreenMatrix = new THREE.Matrix4();
const _spawnPos = new THREE.Vector3();
const _spawnDir = new THREE.Vector3();

function clearActiveImages() {
  for (let i = activeImages.length - 1; i >= 0; i--) {
    const imgObj = activeImages[i];
    scene.remove(imgObj.mesh);
    imgObj.dispose();
  }
  activeImages.length = 0;
  lastSpawnTime = performance.now();
  nextSpawnInterval = 1.5;
}

function countCachedForCurrentLibrary() {
  const entries = imageLibrary.getAllImages();
  let cached = 0;
  for (let i = 0; i < entries.length; i++) {
    if (depthProcessor.hasCachedDepth(entries[i].key)) {
      cached++;
    }
  }
  return { cached, total: entries.length };
}

function refreshDepthSummary() {
  const entries = imageLibrary.getAllImages();
  const allBundled = entries.length > 0 && entries.every((e) => Boolean(e.depthUrl));
  const { cached, total } = countCachedForCurrentLibrary();
  settingsModal.setDepthSummary(cached, total, activeBackend, allBundled);
}

function applyDepthToActiveImages(key, depthTex) {
  for (let i = 0; i < activeImages.length; i++) {
    if (activeImages[i].imageKey === key) {
      activeImages[i].setDepthTexture(depthTex);
    }
  }
}

function spawnRandomImage() {
  // Cap at 3 active images
  if (activeImages.length >= 3) return;

  // Find a valid position that doesn't overlap existing images
  let validPos = false;
  let attempts = 0;

  while (!validPos && attempts < 10) {
    attempts++;
    const distance = 50 + Math.random() * 40;

    _spawnDir.set(
      (Math.random() - 0.5) * 1.5,
      (Math.random() - 0.5) * 0.6,
      -1
    );
    _spawnDir.normalize();
    _spawnDir.applyQuaternion(camera.quaternion);
    _spawnPos.copy(camera.position).add(_spawnDir.multiplyScalar(distance));

    validPos = true;
    for (let i = 0; i < activeImages.length; i++) {
      if (_spawnPos.distanceTo(activeImages[i].mesh.position) < 60) {
        validPos = false;
        break;
      }
    }
  }

  if (!validPos) return;

  const entry = imageLibrary.getNextImage();
  if (!entry) return;

  const cachedTex = entry.depthUrl ? null : depthProcessor.getDepthTexture(entry.key);
  const imgHandle = setupImageRain(scene, {
    imageSrc: entry.url,
    imageKey: entry.key,
    depthUrl: entry.depthUrl || null,
    depthTexture: cachedTex,
    depthEnabled,
    depthStrength,
    depthSlices,
    density: 2.0,
    colorProminence: 0.95,
    contrastBoost: true,
    brightness: 1.5,
    fadeInDuration: 4.0
  });

  imgHandle.mesh.position.copy(_spawnPos);
  // Keep images strictly vertical (yaw only) so rain falls aligned with world rain columns.
  imgHandle.mesh.lookAt(camera.position.x, imgHandle.mesh.position.y, camera.position.z);

  const imgRecord = {
    ...imgHandle,
    spawnTime: performance.now()
  };

  scene.add(imgRecord.mesh);
  activeImages.push(imgRecord);

  // Lazily hydrate from IndexedDB if cached on disk but not uploaded to GPU yet
  if (!entry.depthUrl && !cachedTex && depthProcessor.hasCachedDepth(entry.key)) {
    depthProcessor.loadDepthTexture(entry.key).then((tex) => {
      if (tex && activeImages.includes(imgRecord)) {
        imgRecord.setDepthTexture(tex);
      }
    });
  }
}

function syncSimulationState() {
  const shouldPause = settingsOpen || depthProcessor.isProcessing();
  if (shouldPause && rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
    pausedAt = performance.now();
  } else if (!shouldPause && rafId === null) {
    const now = performance.now();
    if (pausedAt > 0) {
      lastSpawnTime += now - pausedAt;
      pausedAt = 0;
    }
    lastTime = now;
    rafId = requestAnimationFrame(animate);
  }
}

async function handleProcessDepth() {
  const entries = imageLibrary.getAllImages();
  if (entries.length === 0) return;

  settingsModal.setProcessingState(true);
  syncSimulationState();
  settingsModal.setProgress(0, 'Preparing Depth Anything V2 Small...');

  try {
    const result = await depthProcessor.processImages(entries, {
      onBackend: (backend) => {
        activeBackend = backend;
        refreshDepthSummary();
      },
      onModelProgress: (info) => {
        if (typeof info.progress === 'number') {
          const pct = Math.round(info.progress);
          const name = info.file ? ` (${info.file.split('/').pop()})` : '';
          settingsModal.setProgress(pct, `Loading model${name}: ${pct}%`);
        } else if (info.status) {
          settingsModal.setProgress(null, info.status);
        }
      },
      onProgress: ({ index, total, name, status }) => {
        const pct = Math.round(((index - 1) / total) * 100);
        const verb = status === 'cached' ? 'Cached' : 'Processing';
        settingsModal.setProgress(pct, `${verb} ${index}/${total}: ${name}`);
      },
      onImageReady: (key, depthTex) => {
        applyDepthToActiveImages(key, depthTex);
        refreshDepthSummary();
      }
    });

    if (result.cancelled) {
      settingsModal.setProgress(0, 'Processing cancelled.');
    } else {
      settingsModal.setProgress(100, `Done: ${result.processed} processed, ${result.skipped} cached.`);
    }
  } catch (err) {
    settingsModal.setProgress(0, `Error: ${err?.message || 'Processing failed'}`);
  } finally {
    settingsModal.setProcessingState(false);
    refreshDepthSummary();
    syncSimulationState();
  }
}

const settingsModal = setupSettingsModal(
  {
    onSelectFolder: (files) => {
      const info = imageLibrary.setLocalFolder(files);
      settingsModal.setSourceInfo(info);
      clearActiveImages();
      refreshDepthSummary();
    },
    onResetFolder: () => {
      const info = imageLibrary.resetToServerImages();
      settingsModal.setSourceInfo(info);
      clearActiveImages();
      refreshDepthSummary();
    },
    onProcessDepth: handleProcessDepth,
    onCancelDepth: () => depthProcessor.cancel(),
    onClearCache: async () => {
      await depthProcessor.clearCache();
      for (let i = 0; i < activeImages.length; i++) {
        const entry = imageLibrary.getAllImages().find((e) => e.key === activeImages[i].imageKey);
        if (!entry || !entry.depthUrl) {
          activeImages[i].setDepthTexture(null);
        }
      }
      refreshDepthSummary();
    },
    onImagesEnabledChange: (enabled) => {
      imagesEnabled = enabled;
      if (!imagesEnabled) {
        clearActiveImages();
      } else {
        lastSpawnTime = performance.now();
        nextSpawnInterval = 1.5;
      }
    },
    onDepthEnabledChange: (enabled) => {
      depthEnabled = enabled;
      for (let i = 0; i < activeImages.length; i++) {
        activeImages[i].setDepthEnabled(depthEnabled);
      }
    },
    onDepthSettingsChange: (strength, slices) => {
      depthStrength = strength;
      depthSlices = slices;
      for (let i = 0; i < activeImages.length; i++) {
        activeImages[i].setDepthSettings(depthStrength, depthSlices);
      }
    },
    onOpenChange: (isOpen) => {
      settingsOpen = isOpen;
      syncSimulationState();
    }
  },
  imagesEnabled,
  depthEnabled,
  depthStrength,
  depthSlices
);

settingsModal.setSourceInfo(imageLibrary.getSourceInfo());
refreshDepthSummary();
depthProcessor.hydrateCacheKeys().then(() => {
  // Apply any already-cached local depth maps to images that spawned before IndexedDB resolved.
  for (let i = 0; i < activeImages.length; i++) {
    const imgRecord = activeImages[i];
    if (imgRecord.imageKey && depthProcessor.hasCachedDepth(imgRecord.imageKey)) {
      depthProcessor.loadDepthTexture(imgRecord.imageKey).then((tex) => {
        if (tex && activeImages.includes(imgRecord)) {
          imgRecord.setDepthTexture(tex);
        }
      });
    }
  }
  refreshDepthSummary();
});

// Handle Window Resize via viewport source of truth
onResize((newAspect) => {
  camera.aspect = newAspect;
  camera.updateProjectionMatrix();
  godCamera.aspect = newAspect;
  godCamera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  resizeRain(camera);
});

// Render Loop
let lastTime = performance.now();

function animate(now) {
  if (settingsOpen || depthProcessor.isProcessing()) {
    rafId = null;
    pausedAt = now;
    return;
  }

  rafId = requestAnimationFrame(animate);

  const deltaTime = now - lastTime;
  lastTime = now;

  // Update FPS counter
  updateFPS(now);

  // Update FPS Camera and Gamepad BEFORE frustum checks and rain updates
  updateFPSCamera(deltaTime, camera);
  updateGamepad(deltaTime);
  camera.updateMatrixWorld();
  camera.matrixWorldInverse.copy(camera.matrixWorld).invert();

  // Update Rain Canvas
  updateRain(deltaTime, camera);

  // Manage Dynamic Image Spawning
  if (imagesEnabled && now - lastSpawnTime > nextSpawnInterval * 1000) {
    spawnRandomImage();
    lastSpawnTime = now;
    nextSpawnInterval = 5 + Math.random() * 15;
  }

  // Update and Cull active images
  projScreenMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  frustum.setFromProjectionMatrix(projScreenMatrix);

  for (let i = activeImages.length - 1; i >= 0; i--) {
    const imgObj = activeImages[i];
    imgObj.update(deltaTime);

    // Frustum check to save memory
    const instancedMesh = imgObj.mesh.children[0];
    instancedMesh.updateMatrixWorld();

    // Give it a 2 second grace period before culling to prevent pop-in/out during camera turns
    if (now - imgObj.spawnTime > 2000) {
      if (!frustum.intersectsObject(instancedMesh)) {
        scene.remove(imgObj.mesh);
        imgObj.dispose();
        activeImages.splice(i, 1);
      }
    }
  }

  // Make God Camera follow the main camera
  if (activeCamera === godCamera) {
    godCamera.lookAt(camera.position);
  }

  updateFrustumDebug();

  debug('Frame Time', deltaTime.toFixed(2) + ' ms');
  debug('Draw Calls', renderer.info.render.calls);
  debug('Triangles', renderer.info.render.triangles);

  // Track JS Heap Memory if supported by the browser (mostly Chrome/Edge)
  if (performance.memory) {
    debug('Memory (MB)', (performance.memory.usedJSHeapSize / 1048576).toFixed(1));
  }

  renderer.render(scene, activeCamera);
}

// Start loop
animate(performance.now());

/* ========= UI & CONTROLS LOGIC ========= */
let debugVisible = false;
let distractionsHidden = false;

function toggleFullscreen() {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen().catch(() => { });
  } else {
    document.exitFullscreen();
  }
}

function toggleHUD() {
  distractionsHidden = !distractionsHidden;
  const footer = document.querySelector('.footer');
  const fpsDiv = document.getElementById('fps-counter');

  if (distractionsHidden) {
    if (footer) footer.style.visibility = 'hidden';
    toggleDebug(false);
    if (fpsDiv) fpsDiv.style.visibility = 'hidden';
  } else {
    if (footer) footer.style.visibility = 'visible';
    toggleDebug(debugVisible);
    if (fpsDiv) fpsDiv.style.visibility = debugVisible ? 'visible' : 'hidden';
  }
}

function toggleGodMode() {
  if (distractionsHidden) return;
  activeCamera = activeCamera === camera ? godCamera : camera;
  if (activeCamera === godCamera || debugVisible) {
    enableFrustumDebug(scene, camera, getMesh());
  } else {
    disableFrustumDebug(scene);
  }
}

function toggleHelpModal() {
  const modal = document.getElementById('help-modal');
  if (!modal) return;
  if (modal.classList.contains('hidden')) {
    if (document.pointerLockElement) document.exitPointerLock();
    settingsModal.close();
    modal.classList.remove('hidden');
  } else {
    modal.classList.add('hidden');
  }
}

function closeHelpModal() {
  const modal = document.getElementById('help-modal');
  if (modal && !modal.classList.contains('hidden')) {
    modal.classList.add('hidden');
    return true;
  }
  return false;
}

function closeAnyModal() {
  return settingsModal.close() || closeHelpModal();
}

window.addEventListener('keydown', (e) => {
  const key = e.key.toLowerCase();

  if ((key === '`' || key === '~') && !distractionsHidden) {
    debugVisible = !debugVisible;
    toggleDebug(debugVisible);
    const fpsDiv = document.getElementById('fps-counter');
    if (fpsDiv) fpsDiv.style.visibility = debugVisible ? 'visible' : 'hidden';

    if (activeCamera === godCamera || debugVisible) {
      enableFrustumDebug(scene, camera, getMesh());
    } else {
      disableFrustumDebug(scene);
    }
  }

  if (key === 'g') toggleGodMode();
  if (key === 'f') toggleFullscreen();
  if (key === 'h') toggleHUD();
  if (e.key === 'Escape') closeAnyModal();
});

/* ========= MOBILE TOUCH GESTURES ========= */
let lastTapTime = 0;
let longPressTimer;

window.addEventListener('touchstart', (e) => {
  // Ignore touches on active UI elements to prevent breaking links/buttons
  if (
    e.target.closest('a') ||
    e.target.closest('button') ||
    e.target.closest('input') ||
    e.target.closest('.help-modal-content')
  ) return;

  const currentTime = new Date().getTime();
  const tapLength = currentTime - lastTapTime;

  if (tapLength < 300 && tapLength > 0) {
    toggleFullscreen();
    clearTimeout(longPressTimer);
    e.preventDefault();
  } else {
    longPressTimer = setTimeout(() => {
      toggleHUD();
    }, 800);
  }
  lastTapTime = currentTime;
});

window.addEventListener('touchend', () => clearTimeout(longPressTimer));
window.addEventListener('touchmove', () => clearTimeout(longPressTimer));

/* ========= UI & MODAL LOGIC ========= */
const DEVLOG_URL = 'https://anshulsharma.org/posts/matrix-rain/';

const devlogFooter = document.getElementById('devlog-link-footer');
const devlogModal = document.getElementById('devlog-link-modal');
if (devlogFooter && !devlogFooter.getAttribute('href')) devlogFooter.href = DEVLOG_URL;
if (devlogModal && !devlogModal.getAttribute('href')) devlogModal.href = DEVLOG_URL;

const helpModal = document.getElementById('help-modal');
const helpToggle = document.getElementById('help-toggle');
const helpModalClose = document.getElementById('help-modal-close');

if (helpToggle && helpModal) {
  helpToggle.addEventListener('click', (e) => {
    e.preventDefault();
    toggleHelpModal();
  });
}

if (helpModalClose && helpModal) {
  helpModalClose.addEventListener('click', closeHelpModal);
}

// Close on backdrop click
if (helpModal) {
  helpModal.addEventListener('click', (e) => {
    if (e.target === helpModal) {
      closeHelpModal();
    }
  });
}
