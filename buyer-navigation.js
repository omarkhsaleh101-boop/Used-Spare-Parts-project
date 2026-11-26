import { auth, clearAuthLocalStorage, onAuthStateChanged, signOut } from '/supabase-client.js';

const accessLinks = document.querySelectorAll('[data-account-access-link]');
const mobileAccountLinks = document.querySelectorAll('[data-mobile-account-link]');
const ordersLinks = document.querySelectorAll('[data-buyer-orders-link]');
const profileLinks = document.querySelectorAll('[data-buyer-profile-link]');
const sellerProfileLinks = document.querySelectorAll('[data-seller-profile-link]');
const sellerDashboardLinks = document.querySelectorAll('[data-seller-dashboard-link]');
const signOutButtons = document.querySelectorAll('[data-buyer-signout]');

onAuthStateChanged(auth, user => {
  const isBuyer = Boolean(
    user &&
    !user.isAnonymous &&
    user.email?.endsWith('@buyer-login.souqalasli.com')
  );
  const isSeller = Boolean(user && !user.isAnonymous && !isBuyer);
  accessLinks.forEach(link => {
    link.style.display = isBuyer || isSeller ? 'none' : '';
  });
  mobileAccountLinks.forEach(link => {
    const targetHref = isBuyer ? '/buyer_account' : isSeller ? '/seller_dashboard' : '/account_access';
    if (typeof link.setAttribute === 'function') {
      link.setAttribute('href', targetHref);
    } else {
      link.href = targetHref;
    }
  });
  ordersLinks.forEach(link => {
    link.classList.toggle('hidden', !isBuyer);
  });
  profileLinks.forEach(link => {
    link.classList.toggle('hidden', !isBuyer);
  });
  sellerProfileLinks.forEach(link => {
    link.classList.toggle('hidden', !isSeller);
  });
  sellerDashboardLinks.forEach(link => {
    link.classList.toggle('hidden', !isSeller);
    link.classList.toggle('inline-flex', isSeller);
  });
  signOutButtons.forEach(button => {
    button.classList.toggle('hidden', !isBuyer && !isSeller);
    button.classList.toggle('inline-flex', isBuyer || isSeller);
  });
});

signOutButtons.forEach(button => {
  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      await signOut(auth);
      clearAuthLocalStorage();
      window.location.assign('/');
    } catch (error) {
      console.error('Account sign-out failed:', error);
      button.disabled = false;
      button.title = `تعذر تسجيل الخروج: ${error.message}`;
    }
  });
});
