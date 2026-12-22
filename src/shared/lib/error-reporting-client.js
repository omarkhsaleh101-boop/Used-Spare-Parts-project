// Lightweight, non-blocking client-side error monitor.
// Captures uncaught browser errors and unhandled promise rejections using
// navigator.sendBeacon / keepalive fetch with a per-session burst cap.

import { apiUrl } from '../../../api-client.js';

const MAX_REPORTS_PER_SESSION = 5;
const ENDPOINT = '/api/monitoring/client-error';

let installed = false;
let reportsSent = 0;
const recentFingerprints = new Set();

export function resetClientErrorMonitorForTesting() {
  installed = false;
  reportsSent = 0;
  recentFingerprints.clear();
}

export function buildClientErrorReport({
  message,
  source = '',
  lineno = null,
  colno = null,
  stack = '',
  page = typeof window !== 'undefined' ? window.location.pathname : '/'
} = {}) {
  const normalizedMessage = String(message || 'Unknown client error').trim().slice(0, 500);
  if (!normalizedMessage) return null;
  return {
    message: normalizedMessage,
    source: String(source || '').slice(0, 300),
    lineno: Number.isFinite(Number(lineno)) ? Number(lineno) : null,
    colno: Number.isFinite(Number(colno)) ? Number(colno) : null,
    stack: String(stack || '').slice(0, 2000),
    page: String(page || '/').slice(0, 200)
  };
}

export function reportClientError(
  details,
  {
    sendBeaconImpl = typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function'
      ? navigator.sendBeacon.bind(navigator)
      : null,
    fetchImpl = typeof fetch === 'function' ? fetch : null
  } = {}
) {
  if (reportsSent >= MAX_REPORTS_PER_SESSION) return false;
  const payload = buildClientErrorReport(details);
  if (!payload) return false;

  const fingerprint = `${payload.page}|${payload.message}`;
  if (recentFingerprints.has(fingerprint)) return false;
  recentFingerprints.add(fingerprint);
  reportsSent += 1;

  const body = JSON.stringify(payload);
  try {
      if (sendBeaconImpl) {
        const blob = new Blob([body], { type: 'application/json' });
        if (sendBeaconImpl(apiUrl(ENDPOINT), blob)) {
        return true;
      }
    }
    if (fetchImpl) {
      fetchImpl(apiUrl(ENDPOINT), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        keepalive: true
      }).catch(() => {});
      return true;
    }
  } catch {
    // Telemetry must never interrupt or throw in user flows
  }
  return false;
}

export function installClientErrorMonitoring(targetWindow = typeof window !== 'undefined' ? window : null) {
  if (!targetWindow || typeof targetWindow.addEventListener !== 'function' || installed) {
    return false;
  }
  installed = true;

  targetWindow.addEventListener('error', (event) => {
    const err = event?.error;
    reportClientError({
      message: err?.message || event?.message || 'Uncaught window error',
      source: event?.filename || '',
      lineno: event?.lineno,
      colno: event?.colno,
      stack: err?.stack || '',
      page: targetWindow.location?.pathname || '/'
    });
  });

  targetWindow.addEventListener('unhandledrejection', (event) => {
    const reason = event?.reason;
    reportClientError({
      message: reason instanceof Error ? reason.message : String(reason || 'Unhandled promise rejection'),
      stack: reason instanceof Error ? reason.stack : '',
      page: targetWindow.location?.pathname || '/'
    });
  });

  return true;
}
