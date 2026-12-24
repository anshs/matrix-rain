/**
 * Wires up the Settings modal controls for local image folders, 2D/3D projection mode,
 * depth processing, and live depth slice sliders.
 * @param {object} callbacks - Event handlers provided by main.js.
 * @param {(files: FileList) => void} callbacks.onSelectFolder - Called with chosen folder files.
 * @param {() => void} callbacks.onResetFolder - Called to restore default server images.
 * @param {() => void} callbacks.onProcessDepth - Called when user clicks Process Depth Maps.
 * @param {() => void} callbacks.onCancelDepth - Called when user clicks Cancel.
 * @param {() => void} callbacks.onClearCache - Called when user clicks Clear Cache.
 * @param {(enabled: boolean) => void} callbacks.onImagesEnabledChange - Toggle image display on/off.
 * @param {(enabled: boolean) => void} callbacks.onDepthEnabledChange - Toggle 2D/3D mode.
 * @param {(strength: number, slices: number) => void} callbacks.onDepthSettingsChange - Live slider updates.
 * @param {(isOpen: boolean) => void} [callbacks.onOpenChange] - Called when modal opens or closes.
 * @param {boolean} initialImagesEnabled - Initial image display enabled state.
 * @param {boolean} initialEnabled - Initial 3D depth enabled state.
 * @param {number} initialStrength - Initial depth Z span.
 * @param {number} initialSlices - Initial slice count.
 * @returns {object} Settings modal UI controller.
 */
export function setupSettingsModal(
  callbacks,
  initialImagesEnabled,
  initialEnabled,
  initialStrength,
  initialSlices
) {
  const modal = document.getElementById('settings-modal');
  const toggleBtn = document.getElementById('settings-toggle');
  const aboutSettingsLink = document.getElementById('about-settings-link');
  const closeBtn = document.getElementById('settings-modal-close');
  const folderInput = document.getElementById('folder-input');
  const folderPickBtn = document.getElementById('folder-pick-btn');
  const folderResetBtn = document.getElementById('folder-reset-btn');
  const sourceStatus = document.getElementById('source-status');
  const depthStatus = document.getElementById('depth-status');
  const imagesToggle = document.getElementById('images-enabled-toggle');
  const depthToggle = document.getElementById('depth-enabled-toggle');
  const processBtn = document.getElementById('depth-process-btn');
  const cancelBtn = document.getElementById('depth-cancel-btn');
  const clearBtn = document.getElementById('depth-clear-btn');
  const progressWrap = document.getElementById('depth-progress-wrap');
  const progressFill = document.getElementById('depth-progress-fill');
  const progressText = document.getElementById('depth-progress-text');
  const strengthSlider = document.getElementById('depth-strength-slider');
  const strengthValue = document.getElementById('depth-strength-value');
  const slicesSlider = document.getElementById('depth-slices-slider');
  const slicesValue = document.getElementById('depth-slices-value');

  function open() {
    if (!modal || !modal.classList.contains('hidden')) return;
    if (document.pointerLockElement) document.exitPointerLock();
    const helpModal = document.getElementById('help-modal');
    if (helpModal) helpModal.classList.add('hidden');
    modal.classList.remove('hidden');
    if (callbacks.onOpenChange) callbacks.onOpenChange(true);
  }

  function close() {
    if (modal && !modal.classList.contains('hidden')) {
      modal.classList.add('hidden');
      if (callbacks.onOpenChange) callbacks.onOpenChange(false);
      return true;
    }
    return false;
  }

  function toggle() {
    if (!modal) return;
    if (modal.classList.contains('hidden')) open();
    else close();
  }

  function syncSliderDisabled() {
    const imagesOff = imagesToggle ? !imagesToggle.checked : false;
    const depthOff = depthToggle ? !depthToggle.checked : false;
    const busy = Boolean(processBtn && processBtn.dataset.busy);
    if (depthToggle) depthToggle.disabled = imagesOff;
    if (strengthSlider) strengthSlider.disabled = imagesOff || depthOff;
    if (slicesSlider) slicesSlider.disabled = imagesOff || depthOff;
    if (folderPickBtn && !busy) folderPickBtn.disabled = imagesOff;
    if (processBtn && !busy) {
      processBtn.disabled = imagesOff || processBtn.dataset.bundled === '1';
    }
  }

  function setSourceInfo(info) {
    if (sourceStatus) {
      const noun = info.count === 1 ? 'image' : 'images';
      const notes = [];
      if (info.rejectedEmpty) {
        notes.push(
          info.rejectedOversized > 0
            ? `no images under ${info.maxFileSizeMB} MB found`
            : 'no supported images found'
        );
      } else {
        if (info.skippedOversized > 0) {
          notes.push(`skipped ${info.skippedOversized} > ${info.maxFileSizeMB} MB`);
        }
        if (info.skippedCap > 0) {
          notes.push(`capped at ${info.maxImages}`);
        }
      }
      const suffix = notes.length > 0 ? ` (${notes.join(', ')})` : '';
      sourceStatus.textContent = `${info.label} (${info.count} ${noun})${suffix}`;
    }
    if (folderResetBtn) {
      folderResetBtn.disabled = info.mode === 'server';
    }
  }

  function setDepthSummary(cached, total, backend = '', bundled = false) {
    if (!depthStatus) return;
    const suffix = backend ? ` · ${backend}` : '';
    if (total === 0) {
      depthStatus.textContent = 'No images loaded';
    } else if (bundled) {
      depthStatus.textContent = `3D depth ready: ${total}/${total} bundled`;
    } else if (cached >= total) {
      depthStatus.textContent = `3D depth ready: ${cached}/${total} cached${suffix}`;
    } else {
      depthStatus.textContent = `3D depth cache: ${cached}/${total} ready${suffix}`;
    }
    if (processBtn) {
      processBtn.dataset.bundled = bundled ? '1' : '0';
      syncSliderDisabled();
    }
  }

  function setProcessingState(active) {
    if (processBtn) {
      if (active) processBtn.dataset.busy = '1';
      else delete processBtn.dataset.busy;
      processBtn.disabled = active;
    }
    if (folderPickBtn) folderPickBtn.disabled = active;
    if (folderResetBtn && active) folderResetBtn.disabled = true;
    if (clearBtn) clearBtn.disabled = active;
    if (cancelBtn) cancelBtn.classList.toggle('hidden', !active);
    if (progressWrap) progressWrap.classList.toggle('hidden', !active);
  }

  function setProgress(percent, text) {
    if (progressText) progressText.textContent = text;
    if (progressFill && typeof percent === 'number') {
      const clamped = Math.max(0, Math.min(100, percent));
      progressFill.style.width = `${clamped}%`;
    }
  }

  if (toggleBtn) {
    toggleBtn.addEventListener('click', (e) => {
      e.preventDefault();
      toggle();
    });
  }
  if (aboutSettingsLink) {
    aboutSettingsLink.addEventListener('click', (e) => {
      e.preventDefault();
      open();
    });
  }
  if (closeBtn) closeBtn.addEventListener('click', close);
  if (modal) {
    modal.addEventListener('click', (e) => {
      if (e.target === modal) close();
    });
  }

  if (folderPickBtn && folderInput) {
    folderPickBtn.addEventListener('click', () => {
      folderInput.value = '';
      folderInput.click();
    });
    folderInput.addEventListener('change', () => {
      if (folderInput.files && folderInput.files.length > 0) {
        callbacks.onSelectFolder(folderInput.files);
      }
    });
  }

  if (folderResetBtn) {
    folderResetBtn.addEventListener('click', () => callbacks.onResetFolder());
  }
  if (processBtn) {
    processBtn.addEventListener('click', () => callbacks.onProcessDepth());
  }
  if (cancelBtn) {
    cancelBtn.addEventListener('click', () => callbacks.onCancelDepth());
  }
  if (clearBtn) {
    clearBtn.addEventListener('click', () => callbacks.onClearCache());
  }

  if (imagesToggle) {
    imagesToggle.checked = Boolean(initialImagesEnabled);
    imagesToggle.addEventListener('change', () => {
      syncSliderDisabled();
      callbacks.onImagesEnabledChange(imagesToggle.checked);
    });
  }

  if (depthToggle) {
    depthToggle.checked = Boolean(initialEnabled);
    syncSliderDisabled();
    depthToggle.addEventListener('change', () => {
      syncSliderDisabled();
      callbacks.onDepthEnabledChange(depthToggle.checked);
    });
  }

  if (strengthSlider && strengthValue) {
    strengthSlider.value = String(initialStrength);
    strengthValue.textContent = String(initialStrength);
  }
  if (slicesSlider && slicesValue) {
    slicesSlider.value = String(initialSlices);
    slicesValue.textContent = String(initialSlices);
  }

  function emitSliderChange() {
    const strength = Number(strengthSlider?.value ?? initialStrength);
    const slices = Number(slicesSlider?.value ?? initialSlices);
    if (strengthValue) strengthValue.textContent = String(strength);
    if (slicesValue) slicesValue.textContent = String(slices);
    callbacks.onDepthSettingsChange(strength, slices);
  }

  if (strengthSlider) strengthSlider.addEventListener('input', emitSliderChange);
  if (slicesSlider) slicesSlider.addEventListener('input', emitSliderChange);

  return {
    open,
    close,
    toggle,
    setSourceInfo,
    setDepthSummary,
    setProcessingState,
    setProgress
  };
}
