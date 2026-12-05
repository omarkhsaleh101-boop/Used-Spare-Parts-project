export function formatOrderDate(createdAt, language = 'ar') {
  if (typeof createdAt !== 'string' || !createdAt.trim()) return '—';
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(language === 'en' ? 'en-GB' : 'ar-EG', {
    dateStyle: 'medium',
    timeStyle: 'short'
  }).format(date);
}

export function isOrderDeliveredStatus(status) {
  const normalized = String(status || '').trim().toLowerCase();
  return normalized === 'delivered' || normalized === 'completed';
}

export function getOrderDeliveredAt(order) {
  if (!order || typeof order !== 'object') return null;
  const explicit = order.deliveredAt ?? order.delivered_at ?? null;
  if (typeof explicit === 'string' && explicit.trim()) {
    const parsed = new Date(explicit);
    if (!Number.isNaN(parsed.getTime())) return explicit.trim();
  }
  if (!isOrderDeliveredStatus(order.status)) return null;
  const fallback = order.updatedAt ?? order.updated_at ?? null;
  if (typeof fallback === 'string' && fallback.trim()) {
    const parsed = new Date(fallback);
    if (!Number.isNaN(parsed.getTime())) return fallback.trim();
  }
  return null;
}

export function formatOrderDeliveredDate(order, language = 'ar') {
  const ts = getOrderDeliveredAt(order);
  if (!ts) return '';
  const formatted = formatOrderDate(ts, language);
  return formatted === '—' ? '' : formatted;
}

