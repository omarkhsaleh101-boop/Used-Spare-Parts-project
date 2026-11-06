export function formatOrderDate(createdAt, language = 'ar') {
  if (typeof createdAt !== 'string' || !createdAt.trim()) return '—';
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(language === 'en' ? 'en-GB' : 'ar-EG', {
    dateStyle: 'medium',
    timeStyle: 'short'
  }).format(date);
}
