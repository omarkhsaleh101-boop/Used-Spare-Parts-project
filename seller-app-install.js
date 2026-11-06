const installButton = document.getElementById('install-seller-app');
const notificationsButton = document.getElementById('seller-order-notifications');
const mobileNavigationLinks = document.querySelectorAll('[aria-label="التنقل السريع للتاجر"] a');
let installPrompt = null;
const notificationsPreference = 'seller-order-notifications-enabled';
let seenOrderIds = new Set();

function updateMobileNavigation() {
  const activeHash = location.hash === '#seller-inventory' ? '#seller-inventory' : '#seller-orders';
  mobileNavigationLinks.forEach(link => {
    const active = link.getAttribute('href') === activeHash;
    link.classList.toggle('bg-surface-container', active);
    link.classList.toggle('text-on-surface', active);
    link.classList.toggle('text-on-surface-variant', !active);
    if (active) link.setAttribute('aria-current', 'location');
    else link.removeAttribute('aria-current');
  });
}

updateMobileNavigation();
window.addEventListener('hashchange', updateMobileNavigation);
mobileNavigationLinks.forEach(link => link.addEventListener('click', () => {
  if (!link.getAttribute('href')?.startsWith('#')) return;
  const active = link.getAttribute('href') === '#seller-inventory' ? '#seller-inventory' : '#seller-orders';
  history.replaceState(null, '', `${location.pathname}${location.search}${active}`);
  updateMobileNavigation();
}));

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(error => {
    console.error('Seller app service worker registration failed:', error);
  });
}

const isInstalled = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
const isIos = /iphone|ipad|ipod/i.test(window.navigator.userAgent);

if (!isInstalled && isIos && installButton) {
  installButton.classList.remove('hidden');
  installButton.classList.add('inline-flex');
}

window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  installPrompt = event;
  if (installButton) {
    installButton.classList.remove('hidden');
    installButton.classList.add('inline-flex');
  }
});

window.addEventListener('appinstalled', () => {
  installPrompt = null;
  installButton?.classList.add('hidden');
});

installButton?.addEventListener('click', async () => {
  if (installPrompt) {
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    if (choice.outcome === 'accepted') installButton.classList.add('hidden');
    installPrompt = null;
    return;
  }

  if (isIos && !isInstalled) {
    const message = 'لتثبيت التطبيق على iPhone أو iPad: اضغط زر المشاركة في Safari، ثم اختر "إضافة إلى الشاشة الرئيسية".';
    window.alert(window.sellerTranslate?.(message) || message);
  }
});

function updateNotificationsButton() {
  if (!notificationsButton) return;
  const enabled = localStorage.getItem(notificationsPreference) === 'true'
    && 'Notification' in window
    && Notification.permission === 'granted';
  const label = window.sellerTranslate?.(
    enabled ? 'إيقاف إشعارات الطلبات' : 'تفعيل إشعارات الطلبات أثناء تشغيل اللوحة'
  ) || (enabled ? 'إيقاف إشعارات الطلبات' : 'تفعيل إشعارات الطلبات أثناء تشغيل اللوحة');
  notificationsButton.setAttribute(
    'aria-label',
    label
  );
  notificationsButton.title = label;
  notificationsButton.classList.toggle('text-emerald-700', enabled);
  notificationsButton.classList.toggle('text-on-surface-variant', !enabled);
  notificationsButton.setAttribute('aria-pressed', String(enabled));
}

updateNotificationsButton();
window.addEventListener('seller-language-changed', updateNotificationsButton);
notificationsButton?.addEventListener('click', async () => {
  if (!('Notification' in window) || !('serviceWorker' in navigator)) {
    window.alert(window.sellerTranslate?.('متصفحك لا يدعم إشعارات الطلبات. حدّث المتصفح أو استخدم تطبيقًا مثبتًا.') || 'متصفحك لا يدعم إشعارات الطلبات. حدّث المتصفح أو استخدم تطبيقًا مثبتًا.');
    return;
  }

  if (
    localStorage.getItem(notificationsPreference) === 'true' &&
    Notification.permission === 'granted'
  ) {
    localStorage.removeItem(notificationsPreference);
    updateNotificationsButton();
    return;
  }

  try {
    const permission = Notification.permission === 'granted'
      ? 'granted'
      : await Notification.requestPermission();
    if (permission !== 'granted') {
      localStorage.removeItem(notificationsPreference);
      updateNotificationsButton();
      return;
    }

    localStorage.setItem(notificationsPreference, 'true');
    updateNotificationsButton();
    const registration = await navigator.serviceWorker.ready;
    await registration.showNotification(window.sellerTranslate?.('إشعارات الطلبات مفعلة') || 'إشعارات الطلبات مفعلة', {
      body: window.sellerTranslate?.('سننبهك عند وصول طلب شراء جديد أثناء تشغيل لوحة التاجر.') || 'سننبهك عند وصول طلب شراء جديد أثناء تشغيل لوحة التاجر.',
      icon: '/seller-app-icon.png',
      badge: '/seller-app-icon.png',
      tag: 'seller-notifications-enabled',
      data: { url: '/seller_dashboard#seller-orders' }
    });
  } catch (error) {
    console.error('Seller order notifications could not be enabled:', error);
    window.alert(`تعذر تفعيل إشعارات الطلبات: ${error.message}`);
  }
});

window.addEventListener('seller-orders-updated', async event => {
  const orders = event.detail?.orders;
  if (!Array.isArray(orders)) return;
  if (event.detail.initial) {
    seenOrderIds = new Set(orders.map(order => order.id));
    return;
  }

  const newPendingOrders = orders.filter(order =>
    order.status === 'pending' && !seenOrderIds.has(order.id)
  );
  seenOrderIds = new Set(orders.map(order => order.id));
  if (
    !newPendingOrders.length ||
    localStorage.getItem(notificationsPreference) !== 'true' ||
    !('Notification' in window) ||
    Notification.permission !== 'granted'
  ) return;

  try {
    const registration = await navigator.serviceWorker.ready;
    await registration.showNotification(window.sellerTranslate?.('طلب شراء جديد') || 'طلب شراء جديد', {
      body: window.sellerTranslate?.(newPendingOrders.length === 1 ? 'لديك طلب جديد بانتظار ردك.' : `لديك ${newPendingOrders.length} طلبات جديدة بانتظار ردك.`)
        || `لديك ${newPendingOrders.length === 1 ? 'طلب جديد' : `${newPendingOrders.length} طلبات جديدة`} بانتظار ردك.`,
      icon: '/seller-app-icon.png',
      badge: '/seller-app-icon.png',
      tag: 'new-seller-orders',
      data: { url: '/seller_dashboard#seller-orders' }
    });
  } catch (error) {
    console.error('Could not show new seller order notification:', error);
  }
});
