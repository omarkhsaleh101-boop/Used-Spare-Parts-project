// Capacitor native bridge polish (Android/iOS WebView).
//
// This project ships static HTML/JS into the WebView without a bundler, so
// native plugins are accessed through the Capacitor bridge global
// (`window.Capacitor.Plugins.*`) that `cap sync` registers, instead of bare
// ES-module imports of `@capacitor/*` packages. On the plain web (and in
// Node.js tests) every function here is a safe no-op.

import { isNativeCapacitorPlatform } from '../../../api-client.js';

export function getCapacitorPlugin(name, globalObj = typeof window !== 'undefined' ? window : globalThis) {
  try {
    return globalObj?.Capacitor?.Plugins?.[name] || null;
  } catch {
    return null;
  }
}

export async function initCapacitorNative({ onUrlOpen = null } = {}) {
  try {
    if (!isNativeCapacitorPlatform()) return false;

    const root = typeof document !== 'undefined' ? document.documentElement : null;
    root?.classList?.add('capacitor-native');

    const statusBar = getCapacitorPlugin('StatusBar');
    if (statusBar && typeof statusBar.setStyle === 'function') {
      await statusBar.setStyle({ style: 'DARK' }).catch(() => {});
    }

    const app = getCapacitorPlugin('App');
    if (app && typeof app.addListener === 'function' && typeof onUrlOpen === 'function') {
      await app.addListener('appUrlOpen', (event) => {
        try {
          onUrlOpen(event);
        } catch {
          // Deep-link handlers must never break app startup
        }
      }).catch(() => {});
    }

    return true;
  } catch {
    return false;
  }
}

export async function registerPushNotificationsNative() {
  try {
    if (!isNativeCapacitorPlatform()) return false;
    const push = getCapacitorPlugin('PushNotifications');
    if (!push) return false;

    if (typeof push.checkPermissions === 'function' && typeof push.requestPermissions === 'function') {
      const current = await push.checkPermissions().catch(() => null);
      if (!current || current.receive === 'prompt' || current.receive === 'default') {
        await push.requestPermissions().catch(() => null);
      }
    }
    if (typeof push.register === 'function') {
      await push.register();
    }
    return true;
  } catch {
    return false;
  }
}

export async function takePhotoWithCameraNative() {
  const camera = getCapacitorPlugin('Camera');
  if (!camera || typeof camera.getPhoto !== 'function') return null;
  const photo = await camera.getPhoto({
    quality: 80,
    allowEditing: false,
    resultType: 'Uri'
  });
  return photo?.webPath || null;
}
