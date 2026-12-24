const SUPPORTED_EXTENSIONS = /\.(png|jpe?g|webp|gif|bmp|avif)$/i;

export const MAX_LOCAL_IMAGES = 20;
export const MAX_IMAGE_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_IMAGE_FILE_MB = MAX_IMAGE_FILE_BYTES / (1024 * 1024);

const DEFAULT_SERVER_IMAGES = [
  {
    name: 'neo.png',
    url: new URL('../assets/images/neo.png', import.meta.url).href,
    depthUrl: new URL('../assets/depth/neo-depth.png', import.meta.url).href
  },
  {
    name: 'morpheus.png',
    url: new URL('../assets/images/morpheus.png', import.meta.url).href,
    depthUrl: new URL('../assets/depth/morpheus-depth.png', import.meta.url).href
  },
  {
    name: 'smith.png',
    url: new URL('../assets/images/smith.png', import.meta.url).href,
    depthUrl: new URL('../assets/depth/smith-depth.png', import.meta.url).href
  },
  {
    name: 'smith2.png',
    url: new URL('../assets/images/smith2.png', import.meta.url).href,
    depthUrl: new URL('../assets/depth/smith2-depth.png', import.meta.url).href
  },
  {
    name: 'trinity.jpg',
    url: new URL('../assets/images/trinity.jpg', import.meta.url).href,
    depthUrl: new URL('../assets/depth/trinity-depth.png', import.meta.url).href
  },
  {
    name: 'matrix.jpg',
    url: new URL('../assets/images/matrix.jpg', import.meta.url).href,
    depthUrl: new URL('../assets/depth/matrix-depth.png', import.meta.url).href
  }
];

/**
 * Checks whether a File is a supported browser-decodable image.
 * @param {File} file - Candidate file from a folder picker.
 * @returns {boolean} True when the file is a valid raster image format.
 */
function isSupportedImageFile(file) {
  if (!file || !file.name || file.name.endsWith(':Zone.Identifier')) {
    return false;
  }
  if (file.type && file.type.startsWith('image/')) {
    return !file.type.includes('svg');
  }
  return SUPPORTED_EXTENSIONS.test(file.name);
}

/**
 * Filters a picked file list by format, per-file size limit, and max image count.
 * @param {FileList|File[]} fileList - Raw files from folder input.
 * @returns {{accepted: File[], skippedOversized: number, skippedCap: number}} Filtered result and skip counts.
 */
function filterLocalFiles(fileList) {
  const validFormat = Array.from(fileList || []).filter(isSupportedImageFile);
  let skippedOversized = 0;
  const underSizeLimit = [];

  for (let i = 0; i < validFormat.length; i++) {
    if (validFormat[i].size > MAX_IMAGE_FILE_BYTES) {
      skippedOversized++;
    } else {
      underSizeLimit.push(validFormat[i]);
    }
  }

  const skippedCap = Math.max(0, underSizeLimit.length - MAX_LOCAL_IMAGES);
  const accepted = underSizeLimit.slice(0, MAX_LOCAL_IMAGES);
  return { accepted, skippedOversized, skippedCap };
}

/**
 * Builds normalized entries for the built-in server images with pre-generated depth maps.
 * @returns {Array<{key: string, name: string, url: string, depthUrl: string, source: string, file: null}>} Default entries.
 */
function buildServerEntries() {
  return DEFAULT_SERVER_IMAGES.map((item) => ({
    key: `server:${item.name}`,
    name: item.name,
    url: item.url,
    depthUrl: item.depthUrl,
    source: 'server',
    file: null
  }));
}

/**
 * Releases any blob URLs created for local folder entries.
 * @param {Array<{url: string}>} entries - Entries whose object URLs should be revoked.
 * @returns {void}
 */
function revokeLocalUrls(entries) {
  for (let i = 0; i < entries.length; i++) {
    URL.revokeObjectURL(entries[i].url);
  }
}

/**
 * Shuffles an array in place using the Fisher-Yates algorithm.
 * @param {Array} items - Array to shuffle.
 * @returns {Array} The shuffled array.
 */
function shuffleInPlace(items) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = items[i];
    items[i] = items[j];
    items[j] = tmp;
  }
  return items;
}

/**
 * Creates a manager for switching between built-in server images and a local folder.
 * Uses a shuffle bag so every image appears once before repeating.
 * @returns {{
 *   getAllImages: () => Array,
 *   getNextImage: () => object|null,
 *   getSourceInfo: () => object,
 *   setLocalFolder: (fileList: FileList|File[]) => object,
 *   resetToServerImages: () => object,
 *   dispose: () => void
 * }} Image library controller.
 */
export function createImageLibrary() {
  let activeEntries = buildServerEntries();
  let localEntries = [];
  let mode = 'server';
  let label = 'Server defaults';
  let skippedOversized = 0;
  let skippedCap = 0;
  let shuffleBag = [];

  function resetBag() {
    shuffleBag = activeEntries.slice();
    shuffleInPlace(shuffleBag);
  }

  function getSourceInfo() {
    return {
      mode,
      label,
      count: activeEntries.length,
      skippedOversized,
      skippedCap,
      maxImages: MAX_LOCAL_IMAGES,
      maxFileSizeMB: MAX_IMAGE_FILE_MB
    };
  }

  function getAllImages() {
    return activeEntries.slice();
  }

  function getNextImage() {
    if (activeEntries.length === 0) return null;
    if (shuffleBag.length === 0) {
      resetBag();
    }
    return shuffleBag.pop();
  }

  function setLocalFolder(fileList) {
    const filtered = filterLocalFiles(fileList);
    if (filtered.accepted.length === 0) {
      return {
        ...getSourceInfo(),
        rejectedEmpty: true,
        rejectedOversized: filtered.skippedOversized
      };
    }

    revokeLocalUrls(localEntries);
    localEntries = filtered.accepted.map((file) => {
      const relPath = file.webkitRelativePath || file.name;
      return {
        key: `local:${relPath}:${file.size}:${file.lastModified}`,
        name: file.name,
        url: URL.createObjectURL(file),
        depthUrl: null,
        source: 'local',
        file
      };
    });

    const firstPath = filtered.accepted[0].webkitRelativePath || '';
    label = firstPath.includes('/') ? firstPath.split('/')[0] : 'Local folder';
    mode = 'local';
    skippedOversized = filtered.skippedOversized;
    skippedCap = filtered.skippedCap;
    activeEntries = localEntries;
    resetBag();
    return getSourceInfo();
  }

  function resetToServerImages() {
    revokeLocalUrls(localEntries);
    localEntries = [];
    mode = 'server';
    label = 'Server defaults';
    skippedOversized = 0;
    skippedCap = 0;
    activeEntries = buildServerEntries();
    resetBag();
    return getSourceInfo();
  }

  function dispose() {
    revokeLocalUrls(localEntries);
    localEntries = [];
    shuffleBag = [];
  }

  return {
    getAllImages,
    getNextImage,
    getSourceInfo,
    setLocalFolder,
    resetToServerImages,
    dispose
  };
}
