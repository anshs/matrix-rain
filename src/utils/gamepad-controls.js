import { moveCamera, rotateCamera } from './fps-camera.js';

const STICK_DEADZONE = 0.15;
const TRIGGER_DEADZONE = 0.05;
const LOOK_SPEED = 2.2;
const BOOST_MULTIPLIER = 2.5;
const SLOW_MULTIPLIER = 0.4;
const TOAST_DURATION_MS = 3000;
const MAX_TRACKED_BUTTONS = 17;

// W3C Standard Gamepad button mapping (shared by Xbox and PlayStation controllers)
const BUTTONS = {
  A_CROSS: 0,
  B_CIRCLE: 1,
  X_SQUARE: 2,
  Y_TRIANGLE: 3,
  LB_L1: 4,
  RB_R1: 5,
  LT_L2: 6,
  RT_R2: 7,
  BACK_SHARE: 8,
  START_OPTIONS: 9,
  DPAD_UP: 12,
  DPAD_DOWN: 13,
  DPAD_LEFT: 14,
  DPAD_RIGHT: 15,
};

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function readAxis(gamepad, index) {
  return gamepad.axes[index] ?? 0;
}

function readTrigger(gamepad, index) {
  const value = gamepad.buttons[index]?.value ?? 0;
  if (value < TRIGGER_DEADZONE) return 0;
  return (value - TRIGGER_DEADZONE) / (1 - TRIGGER_DEADZONE);
}

function isButtonDown(gamepad, index) {
  return Boolean(gamepad.buttons[index]?.pressed);
}

function applyRadialDeadzone(x, y, deadzone, exponent, out) {
  const magnitude = Math.hypot(x, y);
  if (magnitude < deadzone) {
    out.x = 0;
    out.y = 0;
    return out;
  }

  const clamped = Math.min(magnitude, 1);
  const rescaled = (clamped - deadzone) / (1 - deadzone);
  const curved = Math.pow(rescaled, exponent);
  const scale = curved / magnitude;
  out.x = x * scale;
  out.y = y * scale;
  return out;
}

function getActiveGamepad(state) {
  if (typeof navigator.getGamepads !== 'function') return null;

  const gamepads = navigator.getGamepads();
  if (state.gamepadIndex !== null) {
    const preferred = gamepads[state.gamepadIndex];
    if (preferred && preferred.connected) return preferred;
  }

  for (let i = 0; i < gamepads.length; i++) {
    const pad = gamepads[i];
    if (pad && pad.connected) {
      state.gamepadIndex = pad.index;
      return pad;
    }
  }
  return null;
}

function formatControllerName(id) {
  const lower = (id || '').toLowerCase();
  if (lower.includes('dualsense')) return 'DualSense controller';
  if (lower.includes('dualshock') || lower.includes('054c')) return 'PlayStation controller';
  if (lower.includes('xbox') || lower.includes('xinput') || lower.includes('045e')) {
    return 'Xbox controller';
  }
  return 'Game controller';
}

function showGamepadToast(state, message) {
  if (!state.toastEl) {
    const el = document.createElement('div');
    el.id = 'gamepad-toast';
    el.className = 'gamepad-toast';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    document.body.appendChild(el);
    state.toastEl = el;
  }

  state.toastEl.textContent = message;
  state.toastEl.classList.add('visible');

  if (state.toastTimer !== null) {
    clearTimeout(state.toastTimer);
  }
  state.toastTimer = setTimeout(() => {
    state.toastEl.classList.remove('visible');
    state.toastTimer = null;
  }, TOAST_DURATION_MS);
}

function readMoveInput(gamepad, state) {
  applyRadialDeadzone(
    readAxis(gamepad, 0),
    readAxis(gamepad, 1),
    STICK_DEADZONE,
    1.5,
    state.stickBuffer,
  );

  const dpadX = (isButtonDown(gamepad, BUTTONS.DPAD_RIGHT) ? 1 : 0) -
    (isButtonDown(gamepad, BUTTONS.DPAD_LEFT) ? 1 : 0);
  const dpadZ = (isButtonDown(gamepad, BUTTONS.DPAD_DOWN) ? 1 : 0) -
    (isButtonDown(gamepad, BUTTONS.DPAD_UP) ? 1 : 0);

  const ascend = Math.max(
    readTrigger(gamepad, BUTTONS.RT_R2),
    isButtonDown(gamepad, BUTTONS.A_CROSS) ? 1 : 0,
  );
  const descendHeld = Math.max(
    readTrigger(gamepad, BUTTONS.LT_L2),
    isButtonDown(gamepad, BUTTONS.B_CIRCLE) && !state.suppressDescend ? 1 : 0,
  );

  state.moveInput.x = clamp(state.stickBuffer.x + dpadX, -1, 1);
  state.moveInput.y = clamp(ascend - descendHeld, -1, 1);
  state.moveInput.z = clamp(state.stickBuffer.y + dpadZ, -1, 1);
}

function readSpeedMultiplier(gamepad) {
  if (isButtonDown(gamepad, BUTTONS.RB_R1)) return BOOST_MULTIPLIER;
  if (isButtonDown(gamepad, BUTTONS.LB_L1)) return SLOW_MULTIPLIER;
  return 1;
}

function checkEdgePress(gamepad, index, prevButtons) {
  return isButtonDown(gamepad, index) && prevButtons[index] === 0;
}

function handleActionButtons(gamepad, state) {
  const { actions, prevButtons } = state;

  if (!isButtonDown(gamepad, BUTTONS.B_CIRCLE)) {
    state.suppressDescend = false;
  }

  if (checkEdgePress(gamepad, BUTTONS.B_CIRCLE, prevButtons) && actions.onCloseHelp?.()) {
    state.suppressDescend = true;
  }
  if (checkEdgePress(gamepad, BUTTONS.Y_TRIANGLE, prevButtons)) actions.onToggleHUD?.();
  if (checkEdgePress(gamepad, BUTTONS.X_SQUARE, prevButtons)) actions.onToggleFullscreen?.();
  if (checkEdgePress(gamepad, BUTTONS.BACK_SHARE, prevButtons)) actions.onToggleGodMode?.();
  if (checkEdgePress(gamepad, BUTTONS.START_OPTIONS, prevButtons)) actions.onToggleHelp?.();

  for (let i = 0; i < MAX_TRACKED_BUTTONS; i++) {
    prevButtons[i] = isButtonDown(gamepad, i) ? 1 : 0;
  }
}

function updateGamepad(state, deltaTime) {
  const gamepad = getActiveGamepad(state);
  if (!gamepad) return;

  handleActionButtons(gamepad, state);

  applyRadialDeadzone(
    readAxis(gamepad, 2),
    readAxis(gamepad, 3),
    STICK_DEADZONE,
    2.0,
    state.lookInput,
  );

  const dt = Math.min(deltaTime / 1000, 0.1);
  if (state.lookInput.x !== 0 || state.lookInput.y !== 0) {
    rotateCamera(state.lookInput.x * LOOK_SPEED * dt, state.lookInput.y * LOOK_SPEED * dt);
  }

  readMoveInput(gamepad, state);
  const { x, y, z } = state.moveInput;
  if (x !== 0 || y !== 0 || z !== 0) {
    moveCamera(state.camera, x, y, z, deltaTime, readSpeedMultiplier(gamepad));
  }
}

function createConnectionHandlers(state) {
  const onConnect = (event) => {
    state.gamepadIndex = event.gamepad.index;
    state.prevButtons.fill(0);
    state.suppressDescend = false;
    showGamepadToast(state, `${formatControllerName(event.gamepad.id)} connected`);
  };

  const onDisconnect = (event) => {
    if (state.gamepadIndex === event.gamepad.index) {
      state.gamepadIndex = null;
      state.prevButtons.fill(0);
      state.suppressDescend = false;
    }
    showGamepadToast(state, `${formatControllerName(event.gamepad.id)} disconnected`);
  };

  return { onConnect, onDisconnect };
}

function disposeGamepad(state) {
  window.removeEventListener('gamepadconnected', state.onConnect);
  window.removeEventListener('gamepaddisconnected', state.onDisconnect);

  if (state.toastTimer !== null) {
    clearTimeout(state.toastTimer);
    state.toastTimer = null;
  }
  if (state.toastEl) {
    state.toastEl.remove();
    state.toastEl = null;
  }
}

/**
 * Sets up Xbox and PlayStation gamepad navigation using the W3C Gamepad API.
 * Pre-allocates all input buffers so the per-frame update performs zero allocations.
 * @param {import('three').Camera} camera The main camera to move
 * @param {Object} [actions={}] Optional UI action callbacks triggered by face/menu buttons
 * @param {() => void} [actions.onToggleHUD] Called on Y / Triangle press
 * @param {() => void} [actions.onToggleFullscreen] Called on X / Square press
 * @param {() => void} [actions.onToggleGodMode] Called on View / Back / Share press
 * @param {() => void} [actions.onToggleHelp] Called on Menu / Start / Options press
 * @param {() => boolean} [actions.onCloseHelp] Called on B / Circle press; returns true if closed
 * @returns {{ update: (deltaTime: number) => void, dispose: () => void }} Controller lifecycle methods
 */
export function setupGamepadControls(camera, actions = {}) {
  const state = {
    camera,
    actions,
    gamepadIndex: null,
    prevButtons: new Uint8Array(MAX_TRACKED_BUTTONS),
    moveInput: { x: 0, y: 0, z: 0 },
    lookInput: { x: 0, y: 0 },
    stickBuffer: { x: 0, y: 0 },
    suppressDescend: false,
    toastEl: null,
    toastTimer: null,
    onConnect: null,
    onDisconnect: null,
  };

  const { onConnect, onDisconnect } = createConnectionHandlers(state);
  state.onConnect = onConnect;
  state.onDisconnect = onDisconnect;

  window.addEventListener('gamepadconnected', onConnect);
  window.addEventListener('gamepaddisconnected', onDisconnect);

  return {
    update: (deltaTime) => updateGamepad(state, deltaTime),
    dispose: () => disposeGamepad(state),
  };
}
