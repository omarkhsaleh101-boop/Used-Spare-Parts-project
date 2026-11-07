export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

/**
 * Directs the user's focus to a target <select> dropdown element and
 * automatically opens the selection options picker for a seamless chain experience.
 *
 * @param {HTMLSelectElement|null|undefined} select
 */
export function openSelectDropdown(select) {
  if (!select || typeof select.focus !== 'function' || select.disabled) return;
  try {
    select.focus();
  } catch {
    /* ignore focus error if element is unattached */
  }
  if (typeof select.showPicker === 'function') {
    try {
      select.showPicker();
    } catch {
      /* showPicker may throw if not triggered by a user gesture or not supported */
    }
  }
}
