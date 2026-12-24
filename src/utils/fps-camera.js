import * as THREE from 'three';

let isLocked = false;
let pitch = 0;
let yaw = 0;

export let isMobileActive = false;

export function setMobileActive(active) {
  isMobileActive = active;
}

const _dir = new THREE.Vector3();
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');

export const keys = {
  w: false,
  a: false,
  s: false,
  d: false,
  space: false,
  shift: false,
};

// Movement speed
const speed = 30.0;
// Mouse sensitivity
const sensitivity = 0.002;

/**
 * Initializes the FPS camera controls.
 * @param {THREE.Camera} camera The main camera to control
 * @param {HTMLElement} domElement The element to attach pointer lock
 */
let mainCamera;

/**
 * Checks whether any modal dialog is currently visible.
 * @returns {boolean} True when About or Settings modal is open.
 */
function isAnyModalOpen() {
  const helpModal = document.getElementById('help-modal');
  const settingsModal = document.getElementById('settings-modal');
  const helpOpen = helpModal && !helpModal.classList.contains('hidden');
  const settingsOpen = settingsModal && !settingsModal.classList.contains('hidden');
  return Boolean(helpOpen || settingsOpen);
}

export function setupFPSCamera(camera, domElement) {
  mainCamera = camera;
  // Extract initial rotation
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  euler.setFromQuaternion(camera.quaternion);
  pitch = euler.x;
  yaw = euler.y;

  // Request pointer lock on click
  domElement.addEventListener('click', (event) => {
    // Ignore clicks on UI elements
    if (
      event.target.closest('a') ||
      event.target.closest('button') ||
      event.target.closest('input') ||
      event.target.closest('.help-modal-content') ||
      event.target.closest('.settings-modal-content')
    ) return;

    // Ignore if any modal is open
    if (isAnyModalOpen()) return;

    if (!isLocked) {
      domElement.requestPointerLock();
    }
  });

  document.addEventListener('pointerlockchange', () => {
    isLocked = document.pointerLockElement === domElement;
  });

  document.addEventListener('mousemove', (event) => {
    if (!isLocked) return;

    const movementX = event.movementX || 0;
    const movementY = event.movementY || 0;

    simulateMouseMove(movementX, movementY);
  });

  document.addEventListener('keydown', (event) => {
    if (isAnyModalOpen()) return;
    const key = event.key.toLowerCase();
    if (key === 'w') keys.w = true;
    if (key === 'a') keys.a = true;
    if (key === 's') keys.s = true;
    if (key === 'd') keys.d = true;
    if (key === ' ') keys.space = true;
    if (key === 'shift') keys.shift = true;
  });

  document.addEventListener('keyup', (event) => {
    const key = event.key.toLowerCase();
    if (key === 'w') keys.w = false;
    if (key === 'a') keys.a = false;
    if (key === 's') keys.s = false;
    if (key === 'd') keys.d = false;
    if (key === ' ') keys.space = false;
    if (key === 'shift') keys.shift = false;
  });
}

/**
 * Updates the camera position based on active keys.
 * @param {number} deltaTime Time elapsed since last frame in milliseconds
 * @param {THREE.Camera} camera The camera to move
 */
export function updateFPSCamera(deltaTime, camera) {
  if (!isLocked && !isMobileActive) return;

  let moveX = 0;
  let moveY = 0;
  let moveZ = 0;

  if (keys.w) moveZ -= 1;
  if (keys.s) moveZ += 1;
  if (keys.a) moveX -= 1;
  if (keys.d) moveX += 1;
  if (keys.space) moveY += 1;
  if (keys.shift) moveY -= 1;

  moveCamera(camera, moveX, moveY, moveZ, deltaTime, 1);
}

/**
 * Translates the camera along its local axes with analog-safe clamping.
 * Vectors longer than 1 are normalized so diagonals never move faster.
 * @param {THREE.Camera} camera The camera to move
 * @param {number} moveX Local right/left input (-1 to 1)
 * @param {number} moveY Local up/down input (-1 to 1)
 * @param {number} moveZ Local backward/forward input (-1 to 1)
 * @param {number} deltaTime Time elapsed since last frame in milliseconds
 * @param {number} [speedMultiplier=1] Optional multiplier for boost/slow movement
 * @returns {void}
 */
export function moveCamera(camera, moveX, moveY, moveZ, deltaTime, speedMultiplier = 1) {
  const dt = Math.min(deltaTime / 1000, 0.1);
  const currentSpeed = speed * speedMultiplier * dt;

  _dir.set(moveX, moveY, moveZ);
  const lenSq = _dir.lengthSq();
  if (lenSq === 0) return;

  if (lenSq > 1) {
    _dir.divideScalar(Math.sqrt(lenSq));
  }

  camera.translateX(_dir.x * currentSpeed);
  camera.translateY(_dir.y * currentSpeed);
  camera.translateZ(_dir.z * currentSpeed);
}

/**
 * Rotates the main camera by raw angular deltas in radians.
 * @param {number} deltaYaw Horizontal rotation delta (positive turns right)
 * @param {number} deltaPitch Vertical rotation delta (positive looks down)
 * @returns {void}
 */
export function rotateCamera(deltaYaw, deltaPitch) {
  if (!mainCamera) return;

  yaw -= deltaYaw;
  pitch -= deltaPitch;

  const maxPitch = Math.PI / 2 - 0.01;
  pitch = Math.max(-maxPitch, Math.min(maxPitch, pitch));

  _euler.set(pitch, yaw, 0, 'YXZ');
  mainCamera.quaternion.setFromEuler(_euler);
}

/**
 * Applies pixel-based mouse look movement to the main camera.
 * @param {number} movementX Horizontal mouse movement delta in pixels
 * @param {number} movementY Vertical mouse movement delta in pixels
 * @returns {void}
 */
export function simulateMouseMove(movementX, movementY) {
  rotateCamera(movementX * sensitivity, movementY * sensitivity);
}
