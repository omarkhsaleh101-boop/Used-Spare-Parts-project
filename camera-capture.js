/**
 * On-demand camera capture modal (camera-only permission: video only, audio: false).
 * Requests camera permission strictly when the user clicks a camera button,
 * never on page load and never bundled with microphone access.
 * If camera permission is dismissed or blocked, keeps the Camera-only dialog open
 * with a retry button and an instant device camera/gallery fallback.
 */

import { scaledDimensions } from './src/lib/image-compress.js';

let activeModalCleanup = null;

function isEnglishMode() {
  if (typeof document === 'undefined') return false;
  return document.documentElement?.lang === 'en';
}

export function supportsLiveCamera() {
  return Boolean(
    typeof navigator !== 'undefined' &&
    navigator.mediaDevices &&
    typeof navigator.mediaDevices.getUserMedia === 'function'
  );
}

function stopStreamTracks(stream) {
  if (!stream || typeof stream.getTracks !== 'function') return;
  stream.getTracks().forEach(track => {
    try {
      track.stop();
    } catch {
      // Ignore track stop errors
    }
  });
}

async function requestCameraOnlyStream() {
  try {
    return await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' } },
      audio: false
    });
  } catch (err) {
    if (err?.name === 'OverconstrainedError' || err?.name === 'ConstraintNotSatisfiedError') {
      return navigator.mediaDevices.getUserMedia({
        video: true,
        audio: false
      });
    }
    throw err;
  }
}

/**
 * Opens an accessible Camera-only viewfinder & permission dialog on demand.
 * Always re-initiates cleanly when clicked again if the user closed it without granting access.
 *
 * @param {{
 *   onCapture?: (file: File) => void,
 *   onFallback?: () => void,
 *   onError?: (message: string) => void
 * }} options
 */
export async function openCameraCaptureModal({ onCapture, onFallback, onError } = {}) {
  const en = isEnglishMode();

  if (!supportsLiveCamera()) {
    if (typeof onFallback === 'function') {
      onFallback();
    } else {
      onError?.(en ? 'Camera is not supported on this browser.' : 'الكاميرا غير مدعومة على هذا المتصفح.');
    }
    return;
  }

  if (typeof activeModalCleanup === 'function') {
    activeModalCleanup();
  }

  let stream = null;
  let closed = false;

  const modal = document.createElement('div');
  modal.id = 'camera-capture-modal';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-label', en ? 'Take photo with camera' : 'التقاط صورة بالكاميرا');
  modal.className = 'fixed inset-0 z-[80] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 overscroll-contain safe-bottom';
  modal.innerHTML = `
    <div class="w-full max-w-lg max-h-[92dvh] rounded-2xl bg-surface-container-lowest border border-outline-variant shadow-2xl overflow-hidden flex flex-col">
      <div class="px-4 py-3 border-b border-outline-variant flex items-center justify-between gap-2 bg-surface-container-low">
        <div class="flex items-center gap-2 min-w-0">
          <span class="material-symbols-outlined text-primary text-xl shrink-0" aria-hidden="true">photo_camera</span>
          <h3 class="text-sm font-bold text-on-surface truncate">${en ? 'Camera Access' : 'صلاحية الكاميرا'}</h3>
        </div>
        <button type="button" data-camera-close aria-label="${en ? 'Close camera' : 'إغلاق الكاميرا'}" class="inline-flex items-center justify-center min-w-[48px] min-h-[48px] rounded-lg text-on-surface-variant hover:bg-surface-container transition-colors cursor-pointer">
          <span class="material-symbols-outlined text-xl" aria-hidden="true">close</span>
        </button>
      </div>
      <div class="relative w-full aspect-[4/3] bg-black flex items-center justify-center overflow-hidden">
        <video data-camera-video autoplay playsinline muted class="w-full h-full object-cover"></video>
        <div data-camera-loading class="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/75 text-white text-sm font-bold px-4 text-center">
          <span class="material-symbols-outlined text-2xl animate-spin" aria-hidden="true">progress_activity</span>
          <span>${en ? 'Requesting camera permission...' : 'جارٍ طلب صلاحية الكاميرا...'}</span>
        </div>
        <div data-camera-permission-state class="hidden absolute inset-0 flex flex-col items-center justify-center gap-3 bg-surface-container-lowest text-on-surface px-6 text-center">
          <span class="inline-flex items-center justify-center w-12 h-12 rounded-full bg-surface-container text-primary">
            <span class="material-symbols-outlined text-2xl" aria-hidden="true">photo_camera</span>
          </span>
          <p data-camera-error-text class="text-sm font-bold text-on-surface leading-relaxed max-w-sm"></p>
          <div class="flex flex-wrap items-center justify-center gap-2">
            <button type="button" data-camera-retry class="min-h-[48px] px-4 py-2 rounded-lg bg-primary hover:bg-inverse-surface text-on-primary text-sm font-bold inline-flex items-center gap-1.5 cursor-pointer">
              <span class="material-symbols-outlined text-base" aria-hidden="true">photo_camera</span>
              <span>${en ? 'Enable Camera' : 'تفعيل الكاميرا'}</span>
            </button>
            <button type="button" data-camera-fallback-inline class="min-h-[48px] px-4 py-2 rounded-lg border border-outline-variant bg-surface-container-low hover:bg-surface-container text-on-surface text-sm font-bold inline-flex items-center gap-1.5 cursor-pointer">
              <span class="material-symbols-outlined text-base" aria-hidden="true">photo_library</span>
              <span>${en ? 'Choose from device' : 'اختيار من الجهاز'}</span>
            </button>
          </div>
        </div>
      </div>
      <div class="p-4 bg-surface-container-lowest border-t border-outline-variant flex flex-wrap items-center justify-between gap-2">
        <button type="button" data-camera-fallback class="min-h-[48px] px-3.5 py-2 rounded-lg border border-outline-variant bg-surface-container-low hover:bg-surface-container text-on-surface text-sm font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer">
          <span class="material-symbols-outlined text-base" aria-hidden="true">photo_library</span>
          <span>${en ? 'Choose from device' : 'اختيار من الجهاز'}</span>
        </button>
        <div class="flex items-center gap-2">
          <button type="button" data-camera-cancel class="min-h-[48px] px-4 py-2 rounded-lg border border-outline-variant text-on-surface-variant hover:bg-surface-container text-sm font-bold transition-colors cursor-pointer">
            ${en ? 'Cancel' : 'إلغاء'}
          </button>
          <button type="button" data-camera-snap disabled class="min-h-[48px] px-5 py-2 rounded-lg bg-primary hover:bg-inverse-surface disabled:opacity-50 disabled:cursor-not-allowed text-on-primary text-sm font-bold inline-flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer">
            <span class="material-symbols-outlined text-base" aria-hidden="true">photo_camera</span>
            <span>${en ? 'Capture photo' : 'التقاط الصورة'}</span>
          </button>
        </div>
      </div>
    </div>
  `;

  const videoEl = modal.querySelector('[data-camera-video]');
  const loadingEl = modal.querySelector('[data-camera-loading]');
  const permissionStateEl = modal.querySelector('[data-camera-permission-state]');
  const errorTextEl = modal.querySelector('[data-camera-error-text]');
  const retryBtn = modal.querySelector('[data-camera-retry]');
  const fallbackInlineBtn = modal.querySelector('[data-camera-fallback-inline]');
  const closeBtn = modal.querySelector('[data-camera-close]');
  const cancelBtn = modal.querySelector('[data-camera-cancel]');
  const fallbackBtn = modal.querySelector('[data-camera-fallback]');
  const snapBtn = modal.querySelector('[data-camera-snap]');

  const onKeyDown = (event) => {
    if (event.key === 'Escape') {
      cleanup();
    }
  };

  function cleanup() {
    if (closed) return;
    closed = true;
    stopStreamTracks(stream);
    stream = null;
    if (videoEl) {
      videoEl.srcObject = null;
    }
    document.removeEventListener('keydown', onKeyDown);
    document.body.classList.remove('overflow-hidden');
    modal.remove();
    if (activeModalCleanup === cleanup) {
      activeModalCleanup = null;
    }
  }

  activeModalCleanup = cleanup;

  const triggerFallback = () => {
    cleanup();
    onFallback?.();
  };

  closeBtn.addEventListener('click', cleanup);
  cancelBtn.addEventListener('click', cleanup);
  modal.addEventListener('click', (event) => {
    if (event.target === modal) cleanup();
  });
  fallbackBtn.addEventListener('click', triggerFallback);
  fallbackInlineBtn.addEventListener('click', triggerFallback);

  async function startCameraStream() {
    if (closed) return;
    stopStreamTracks(stream);
    stream = null;
    snapBtn.disabled = true;
    permissionStateEl.classList.add('hidden');
    loadingEl.classList.remove('hidden');

    try {
      const acquiredStream = await requestCameraOnlyStream();
      if (closed) {
        stopStreamTracks(acquiredStream);
        return;
      }
      stream = acquiredStream;
      videoEl.srcObject = stream;
      try {
        await videoEl.play();
      } catch {
        // Autoplay handled by muted+playsinline
      }
      if (closed) {
        stopStreamTracks(stream);
        return;
      }
      loadingEl.classList.add('hidden');
      snapBtn.disabled = false;
    } catch (err) {
      if (closed) return;
      loadingEl.classList.add('hidden');
      const errName = err?.name || '';
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError' || errName === 'SecurityError') {
        errorTextEl.textContent = en
          ? 'Camera permission is not enabled yet. Click "Enable Camera" to allow camera access, or choose a photo from your device.'
          : 'لم يتم تفعيل صلاحية الكاميرا بعد. اضغط "تفعيل الكاميرا" للسماح بالوصول، أو اختر صورة من جهازك.';
        permissionStateEl.classList.remove('hidden');
        return;
      }
      if (typeof onFallback === 'function') {
        triggerFallback();
        return;
      }
      errorTextEl.textContent = en
        ? 'No camera was detected on this device.'
        : 'لم يتم العثور على كاميرا متاحة على هذا الجهاز.';
      permissionStateEl.classList.remove('hidden');
    }
  }

  retryBtn.addEventListener('click', () => {
    startCameraStream();
  });

  snapBtn.addEventListener('click', () => {
    if (!videoEl || closed) return;
    // Cap the snap at the shared upload dimension; downstream upload paths
    // compress to their byte budget from here.
    const { width, height } = scaledDimensions(videoEl.videoWidth || 1280, videoEl.videoHeight || 720, 1600);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      cleanup();
      onError?.(en ? 'Could not capture photo from camera.' : 'تعذر التقاط الصورة من الكاميرا.');
      return;
    }
    ctx.drawImage(videoEl, 0, 0, width, height);
    snapBtn.disabled = true;

    canvas.toBlob((blob) => {
      canvas.width = 0;
      canvas.height = 0;
      cleanup();
      if (!blob) {
        onError?.(en ? 'Could not save captured photo.' : 'تعذر حفظ الصورة الملتقطة.');
        return;
      }
      const file = new File([blob], `camera-photo-${Date.now()}.jpg`, { type: 'image/jpeg' });
      onCapture?.(file);
    }, 'image/jpeg', 0.9);
  });

  document.body.appendChild(modal);
  document.body.classList.add('overflow-hidden');
  document.addEventListener('keydown', onKeyDown);

  await startCameraStream();
}
