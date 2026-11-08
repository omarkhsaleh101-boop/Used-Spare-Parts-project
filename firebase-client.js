import { filterParts } from '/parts-search.js';
import { generateOrderNumber, getOrderNumber } from '/order-number.js';
import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.0.1/firebase-app.js';
import {
  getFirestore,
  doc,
  getDoc,
  getDocs,
  addDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  query,
  where,
  limit,
  writeBatch,
  onSnapshot,
  getDocFromServer,
  runTransaction
} from 'https://www.gstatic.com/firebasejs/11.0.1/firebase-firestore.js';
import {
  getAuth,
  signInWithPopup,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  GoogleAuthProvider,
  updateProfile,
  signOut,
  onAuthStateChanged,
  signInAnonymously
} from 'https://www.gstatic.com/firebasejs/11.0.1/firebase-auth.js';

// Firebase configuration
export const firebaseConfig = {
  apiKey: "AIzaSyAgZpzOFDSP31vfYyUnCf4-g4PAviCNz74",
  authDomain: "new-proj-b414f.firebaseapp.com",
  projectId: "new-proj-b414f",
  storageBucket: "new-proj-b414f.firebasestorage.app",
  messagingSenderId: "230384133822",
  appId: "1:230384133822:web:b12cf4eceb547f6dfba0ef",
  measurementId: "G-DY7XP0VGFC",
  firestoreDatabaseId: "(default)"
};

const app = initializeApp(firebaseConfig);
export const db = firebaseConfig.firestoreDatabaseId && firebaseConfig.firestoreDatabaseId !== '(default)'
  ? getFirestore(app, firebaseConfig.firestoreDatabaseId)
  : getFirestore(app);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();

// Compresses a device photo into a small inline JPEG data URL so it can be
// stored directly in the Firestore listing (no paid Storage plan required).
export async function compressListingImage(file, { maxDimension = 900, maxDataUrlLength = 390000 } = {}) {
  if (!file?.type?.startsWith('image/')) {
    throw new Error('اختر ملف صورة صالحًا (JPG أو PNG).');
  }
  let bitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    bitmap = await new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('تعذر قراءة الصورة. جرّب صورة أخرى.')); };
      img.src = url;
    });
  }
  const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  if (bitmap.close) bitmap.close();
  for (const quality of [0.75, 0.6, 0.45, 0.3]) {
    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    if (dataUrl.length <= maxDataUrlLength) return dataUrl;
  }
  throw new Error('تعذر ضغط الصورة إلى حجم مناسب. جرّب صورة أصغر.');
}

function rulesDeploymentMessage(action) {
  const databaseId = firebaseConfig.firestoreDatabaseId;
  return `رفضت قواعد Firestore ${action} في قاعدة البيانات "${databaseId}". يجب نشر أحدث firestore.rules إلى المشروع ${firebaseConfig.projectId} وهذه القاعدة تحديدًا.`;
}

function sellerLoginEmail(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  let nationalNumber = digits;
  if (nationalNumber.startsWith('0020')) nationalNumber = nationalNumber.slice(4);
  else if (nationalNumber.startsWith('20')) nationalNumber = nationalNumber.slice(2);
  if (nationalNumber.startsWith('0')) nationalNumber = nationalNumber.slice(1);
  if (!/^1[0125]\d{8}$/.test(nationalNumber)) {
    throw new Error('أدخل رقم هاتف مصري صحيحًا مثل 01012345678.');
  }
  return `${nationalNumber}@phone-login.souqalasli.invalid`;
}

function buyerPhoneDetails(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  let nationalNumber = digits;
  if (nationalNumber.startsWith('0020')) nationalNumber = nationalNumber.slice(4);
  else if (nationalNumber.startsWith('20')) nationalNumber = nationalNumber.slice(2);
  if (nationalNumber.startsWith('0')) nationalNumber = nationalNumber.slice(1);
  if (!/^1[0125]\d{8}$/.test(nationalNumber)) {
    throw new Error('أدخل رقم هاتف مصري صحيحًا مثل 01012345678.');
  }
  return {
    phone: `0${nationalNumber}`,
    email: `${nationalNumber}@buyer-login.souqalasli.invalid`
  };
}

function readLocalCache(key) {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeLocalCache(key, value) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function clearAuthLocalStorage() {
  try {
    if (typeof localStorage === 'undefined') return;
    const keysToRemove = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && (key.startsWith('souq_') || key.startsWith('boop_merchant_'))) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage access errors
  }
}

export async function registerBuyerAccount({ phone, password, buyerName }) {
  const phoneDetails = buyerPhoneDetails(phone);
  const name = String(buyerName || '').trim();
  if (name.length < 2 || name.length > 120) {
    throw new Error('أدخل اسمًا من حرفين إلى 120 حرفًا.');
  }
  if (String(password || '').length < 8) {
    throw new Error('يجب أن تتكون كلمة المرور من 8 أحرف على الأقل.');
  }

  try {
    const credential = await createUserWithEmailAndPassword(auth, phoneDetails.email, password);
    await updateProfile(credential.user, { displayName: name });
    await saveBuyerProfile({ buyerName: name, phone: phoneDetails.phone });
    return credential.user;
  } catch (error) {
    if (error.code === 'auth/email-already-in-use') {
      // If a previous signup created the Auth user but failed on Firestore profile write,
      // allow completing registration seamlessly when the same password is provided.
      try {
        const existingCred = await signInWithEmailAndPassword(auth, phoneDetails.email, password);
        await updateProfile(existingCred.user, { displayName: name });
        await saveBuyerProfile({ buyerName: name, phone: phoneDetails.phone });
        return existingCred.user;
      } catch {
        throw new Error('يوجد حساب مشتري بهذا الرقم بالفعل. سجّل الدخول بدلًا من إنشاء حساب جديد.');
      }
    }
    if (error.code === 'auth/operation-not-allowed') {
      throw new Error('فعّل مزود Email/Password من Firebase Console > Authentication > Sign-in method ثم أعد المحاولة.');
    }
    if (error.code === 'auth/weak-password') {
      throw new Error('كلمة المرور ضعيفة. استخدم 8 أحرف على الأقل.');
    }
    if (error.code === 'auth/unauthorized-domain') {
      throw new Error(`النطاق ${window.location.hostname} غير معتمد في Firebase Authentication.`);
    }
    throw error;
  }
}

export async function signInBuyerAccount({ phone, password }) {
  const { email } = buyerPhoneDetails(phone);
  try {
    const credential = await signInWithEmailAndPassword(auth, email, password);
    return credential.user;
  } catch (error) {
    if (error.code === 'auth/invalid-credential' || error.code === 'auth/user-not-found' || error.code === 'auth/wrong-password') {
      throw new Error('رقم الهاتف أو كلمة المرور غير صحيحة.');
    }
    if (error.code === 'auth/operation-not-allowed') {
      throw new Error('تسجيل الدخول بكلمة مرور غير مفعّل في Firebase Authentication.');
    }
    if (error.code === 'auth/unauthorized-domain') {
      throw new Error(`النطاق ${window.location.hostname} غير معتمد في Firebase Authentication.`);
    }
    throw error;
  }
}

export async function getBuyerProfile(uid = auth.currentUser?.uid) {
  if (!uid) return null;
  const cacheKey = `souq_buyer_profile_${uid}`;
  try {
    const profileSnap = await getDoc(doc(db, 'buyerProfiles', uid));
    if (profileSnap.exists()) {
      const profile = { id: profileSnap.id, ...profileSnap.data() };
      writeLocalCache(cacheKey, profile);
      return profile;
    }
  } catch (error) {
    handleFirestoreError(error, 'get', `buyerProfiles/${uid}`);
    if (error.code !== 'permission-denied') throw error;
  }
  const cached = readLocalCache(cacheKey);
  if (cached) return { id: uid, ...cached };
  const user = auth.currentUser;
  if (user && user.uid === uid && user.email?.endsWith('@buyer-login.souqalasli.invalid')) {
    const loginPhone = user.email.match(/^(\d{10})@buyer-login\.souqalasli\.invalid$/)?.[1];
    if (user.displayName && loginPhone) {
      return {
        id: uid,
        buyerName: user.displayName,
        phone: `0${loginPhone}`
      };
    }
  }
  return null;
}

export async function saveBuyerProfile({ buyerName, phone }) {
  const user = auth.currentUser;
  if (!user || user.isAnonymous || !user.email?.endsWith('@buyer-login.souqalasli.invalid')) {
    throw new Error('سجّل الدخول إلى حساب مشتري لحفظ الملف الشخصي.');
  }
  const name = String(buyerName || '').trim();
  const phoneDetails = buyerPhoneDetails(phone);
  if (name.length < 2 || name.length > 120) {
    throw new Error('أدخل اسمًا من حرفين إلى 120 حرفًا.');
  }

  let existingProfile = null;
  try {
    existingProfile = await getBuyerProfile(user.uid);
  } catch (error) {
    console.warn('Could not read existing buyer profile before saving:', error);
  }
  const timestamp = new Date().toISOString();
  const profile = {
    buyerName: name,
    phone: phoneDetails.phone,
    createdAt: existingProfile?.createdAt || timestamp,
    updatedAt: timestamp
  };
  writeLocalCache(`souq_buyer_profile_${user.uid}`, { id: user.uid, ...profile });
  if (user.displayName !== name) await updateProfile(user, { displayName: name });
  try {
    await setDoc(doc(db, 'buyerProfiles', user.uid), profile);
  } catch (error) {
    handleFirestoreError(error, 'write', `buyerProfiles/${user.uid}`);
    if (error.code !== 'permission-denied') throw error;
  }
  return { id: user.uid, ...profile };
}

export const SELLER_GOVERNORATE_AREAS = {
  'القاهرة': [
    'مدينة نصر', 'مصر الجديدة', 'المعادي', 'حلوان', 'المقطم', 'شبرا',
    'عين شمس', 'المطرية', 'الزيتون', 'حدائق القبة', 'السلام', 'المرج',
    'وسط البلد', 'السيدة زينب', 'مصر القديمة', 'الزمالك',
    'القاهرة الجديدة - التجمع', 'الشروق', 'بدر', 'العبور', '15 مايو',
    'الحرفيين', 'صقر قريش'
  ],
  'الجيزة': [
    'الدقي', 'المهندسين', 'العجوزة', 'إمبابة', 'الوراق', 'بولاق الدكرور',
    'الهرم', 'فيصل', 'العمرانية', 'المنيب', 'الطالبية', 'أوسيم', 'كرداسة',
    'الحوامدية', 'البدرشين', '6 أكتوبر', 'الشيخ زايد', 'حدائق الأكتوبر'
  ]
};

export function isSellerProfileComplete(profile) {
  return Boolean(
    profile?.sellerName?.trim() &&
    profile?.storeName?.trim() &&
    profile?.phone?.trim() &&
    profile?.governorate?.trim() &&
    profile?.area?.trim() &&
    profile?.addressDetails?.trim()
  );
}

export function isInventoryTrackingEnabled(entity) {
  return entity?.trackInventory === true;
}

export async function getSellerProfile(uid = auth.currentUser?.uid) {
  if (!uid) return null;
  const user = auth.currentUser;
  if (!user || user.uid !== uid || user.isAnonymous || user.email?.endsWith('@buyer-login.souqalasli.invalid')) {
    throw new Error('يجب تسجيل الدخول إلى حساب التاجر لعرض بيانات المتجر.');
  }
  const cacheKey = `souq_seller_profile_${uid}`;
  const cached = readLocalCache(cacheKey);
  try {
    const profileSnap = await getDoc(doc(db, 'sellerProfiles', uid));
    if (profileSnap.exists()) {
      const data = profileSnap.data();
      const profile = {
        id: profileSnap.id,
        ...data,
        trackInventory: data.trackInventory !== undefined
          ? Boolean(data.trackInventory)
          : Boolean(cached?.trackInventory ?? false)
      };
      writeLocalCache(cacheKey, profile);
      return profile;
    }
  } catch (error) {
    handleFirestoreError(error, 'get', `sellerProfiles/${uid}`);
    if (error.code !== 'permission-denied') throw error;
  }
  return cached ? { id: uid, ...cached, trackInventory: Boolean(cached.trackInventory ?? false) } : null;
}

export async function setSellerInventoryTracking(trackInventory, uid = auth.currentUser?.uid) {
  const user = auth.currentUser;
  if (!user || !uid || user.uid !== uid || user.isAnonymous || user.email?.endsWith('@buyer-login.souqalasli.invalid')) {
    throw new Error('سجّل الدخول إلى حساب التاجر لتعديل إعدادات المخزون.');
  }
  const normalized = Boolean(trackInventory);
  const cacheKey = `souq_seller_profile_${uid}`;
  const cached = readLocalCache(cacheKey) || {};
  const timestamp = new Date().toISOString();
  writeLocalCache(cacheKey, { ...cached, id: uid, trackInventory: normalized, updatedAt: timestamp });

  try {
    const profileRef = doc(db, 'sellerProfiles', uid);
    const snap = await getDoc(profileRef);
    if (snap.exists()) {
      await updateDoc(profileRef, { trackInventory: normalized, updatedAt: timestamp });
    }
  } catch (err) {
    console.warn('Could not persist trackInventory on sellerProfile document:', err.message);
  }

  try {
    const listingsSnap = await getDocs(query(collection(db, 'listings'), where('sellerId', '==', uid)));
    if (!listingsSnap.empty) {
      const docs = listingsSnap.docs;
      for (let i = 0; i < docs.length; i += 500) {
        const batch = writeBatch(db);
        for (const listingDoc of docs.slice(i, i + 500)) {
          const data = listingDoc.data();
          const updates = { trackInventory: normalized, updatedAt: timestamp };
          if (normalized && data.isAvailable !== false && Number(data.quantity ?? 0) <= 0) {
            updates.quantity = 1;
          }
          batch.update(listingDoc.ref, updates);
        }
        await batch.commit();
      }
      invalidateApprovedListingsCache();
    }
  } catch (err) {
    console.warn('Could not sync trackInventory to seller listings:', err.message);
  }

  return normalized;
}

export async function saveSellerProfile({ sellerName, storeName, phone, governorate, area, addressDetails, trackInventory }) {
  const user = auth.currentUser;
  if (!user || user.isAnonymous || user.email?.endsWith('@buyer-login.souqalasli.invalid')) {
    throw new Error('سجّل الدخول إلى حساب التاجر لحفظ بيانات المتجر.');
  }
  const normalizedSellerName = String(sellerName || '').trim();
  const normalizedStoreName = String(storeName || '').trim();
  const normalizedPhone = String(phone || '').trim();
  const normalizedGovernorate = String(governorate || '').trim();
  const normalizedArea = String(area || '').trim();
  const normalizedAddressDetails = String(addressDetails || '').trim();
  if (normalizedSellerName.length < 2 || normalizedSellerName.length > 120) {
    throw new Error('أدخل اسمًا صحيحًا للتاجر من حرفين إلى 120 حرفًا.');
  }
  if (normalizedStoreName.length < 2 || normalizedStoreName.length > 120) {
    throw new Error('أدخل اسم متجر من حرفين إلى 120 حرفًا.');
  }
  const phoneDigits = normalizedPhone.replace(/\D/g, '');
  if (!/^\+?[\d\s()-]{7,30}$/.test(normalizedPhone) || phoneDigits.length < 7 || phoneDigits.length > 20) {
    throw new Error('أدخل رقم هاتف صحيحًا.');
  }
  if (!Object.prototype.hasOwnProperty.call(SELLER_GOVERNORATE_AREAS, normalizedGovernorate)) {
    throw new Error('اختر المحافظة: القاهرة أو الجيزة.');
  }
  if (!SELLER_GOVERNORATE_AREAS[normalizedGovernorate].includes(normalizedArea)) {
    throw new Error('اختر المنطقة من القائمة.');
  }
  if (normalizedAddressDetails.length < 5 || normalizedAddressDetails.length > 200) {
    throw new Error('اكتب تفاصيل العنوان (الشارع ورقم المحل) من 5 إلى 200 حرف.');
  }

  let existingProfile = null;
  try {
    existingProfile = await getSellerProfile(user.uid);
  } catch (error) {
    console.warn('Could not read existing seller profile before saving:', error);
  }
  const normalizedTrackInventory = trackInventory !== undefined
    ? Boolean(trackInventory)
    : Boolean(existingProfile?.trackInventory ?? false);
  const timestamp = new Date().toISOString();
  const profile = {
    sellerName: normalizedSellerName,
    storeName: normalizedStoreName,
    phone: normalizedPhone,
    governorate: normalizedGovernorate,
    area: normalizedArea,
    addressDetails: normalizedAddressDetails,
    address: `${normalizedGovernorate} - ${normalizedArea} - ${normalizedAddressDetails}`,
    trackInventory: normalizedTrackInventory,
    createdAt: existingProfile?.createdAt || timestamp,
    updatedAt: timestamp
  };
  writeLocalCache(`souq_seller_profile_${user.uid}`, { id: user.uid, ...profile });
  if (user.displayName !== normalizedSellerName) {
    try {
      await updateProfile(user, { displayName: normalizedSellerName });
    } catch {
      // Ignore profile display name update errors
    }
  }
  try {
    await setDoc(doc(db, 'sellerProfiles', user.uid), profile);
  } catch (error) {
    if (error.code === 'permission-denied') {
      try {
        const { trackInventory: _omitted, ...legacyProfile } = profile;
        await setDoc(doc(db, 'sellerProfiles', user.uid), legacyProfile);
      } catch (fallbackError) {
        handleFirestoreError(fallbackError, 'write', `sellerProfiles/${user.uid}`);
      }
    } else {
      handleFirestoreError(error, 'write', `sellerProfiles/${user.uid}`);
      throw error;
    }
  }
  if (trackInventory !== undefined && Boolean(existingProfile?.trackInventory) !== normalizedTrackInventory) {
    await setSellerInventoryTracking(normalizedTrackInventory, user.uid);
  }
  return { id: user.uid, ...profile };
}

export async function registerSellerAccount({ phone, password, sellerName }) {
  const loginEmail = sellerLoginEmail(phone);
  const name = String(sellerName || '').trim();
  if (name.length < 2 || name.length > 120) {
    throw new Error('أدخل اسم تاجر من حرفين إلى 120 حرفًا.');
  }
  if (String(password || '').length < 8) {
    throw new Error('يجب أن تتكون كلمة المرور من 8 أحرف على الأقل.');
  }

  try {
    const credential = await createUserWithEmailAndPassword(auth, loginEmail, password);
    await updateProfile(credential.user, { displayName: name });
    return credential.user;
  } catch (error) {
    if (error.code === 'auth/email-already-in-use') {
      throw new Error('يوجد حساب بهذا الرقم بالفعل. سجّل الدخول بدلًا من إنشاء حساب جديد.');
    }
    if (error.code === 'auth/operation-not-allowed') {
      throw new Error('فعّل مزود Email/Password من Firebase Console > Authentication > Sign-in method ثم أعد المحاولة.');
    }
    if (error.code === 'auth/weak-password') {
      throw new Error('كلمة المرور ضعيفة. استخدم 8 أحرف على الأقل.');
    }
    if (error.code === 'auth/unauthorized-domain') {
      throw new Error(`النطاق ${window.location.hostname} غير معتمد في Firebase Authentication.`);
    }
    throw error;
  }
}

export async function signInSellerAccount({ phone, password }) {
  const loginEmail = sellerLoginEmail(phone);
  try {
    const credential = await signInWithEmailAndPassword(auth, loginEmail, password);
    return credential.user;
  } catch (error) {
    if (error.code === 'auth/invalid-credential' || error.code === 'auth/user-not-found' || error.code === 'auth/wrong-password') {
      throw new Error('رقم الهاتف أو كلمة المرور غير صحيحة.');
    }
    if (error.code === 'auth/operation-not-allowed') {
      throw new Error('تسجيل الدخول بكلمة مرور غير مفعّل في Firebase Authentication.');
    }
    if (error.code === 'auth/unauthorized-domain') {
      throw new Error(`النطاق ${window.location.hostname} غير معتمد في Firebase Authentication.`);
    }
    throw error;
  }
}

export async function ensureSellerAuth({ interactive = false } = {}) {
  let user = auth.currentUser;
  if (!user) {
    user = await new Promise((resolve, reject) => {
      let unsubscribe = () => {};
      unsubscribe = onAuthStateChanged(auth, currentUser => {
        unsubscribe();
        resolve(currentUser);
      }, reject);
    });
  }
  if (user) return user;

  try {
    const credential = await signInAnonymously(auth);
    return credential.user;
  } catch (error) {
    if (error.code !== 'auth/admin-restricted-operation' && error.code !== 'auth/operation-not-allowed') {
      throw error;
    }

    if (interactive) {
      try {
        const credential = await signInWithPopup(auth, googleProvider);
        return credential.user;
      } catch (popupError) {
        if (popupError.code === 'auth/unauthorized-domain') {
          throw new Error(`النطاق ${window.location.hostname} غير معتمد في Firebase. أضفه من Authentication > Settings > Authorized domains.`);
        }
        if (popupError.code !== 'auth/operation-not-allowed') throw popupError;
      }
    }

    throw new Error('تسجيل الدخول المجهول غير مفعّل في Firebase. فعّل Anonymous أو Google من Authentication > Sign-in method.');
  }
}

// Error logger conforming to FirestoreErrorInfo standard
export function handleFirestoreError(error, operationType, path) {
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous
    },
    operationType,
    path
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  return errInfo;
}

// Connection test
export async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.warn("Please check your Firebase configuration.");
    }
  }
}

// Initial seed listings for demo and immediate buyer usability
export const INITIAL_APPROVED_LISTINGS = [
  {
    id: "item_corolla_eps_jtekt",
    partName: "اسكترا دركسيون كهرباء كاملة بالموتور والبارات الأصلية",
    partNumber: "45510-02200",
    make: "toyota",
    model: "corolla",
    year: "2016",
    fitmentEvidence: "تويوتا كورولا (2014 - 2019) خليجي ومحلي كود JTEKT Japan",
    condition: "وارد اليابان - حالة ممتازة فحص تروس 100%",
    price: 6800,
    quantity: 3,
    photoUrls: [
      "https://lh3.googleusercontent.com/aida-public/AB6AXuCB9xgt4HkVmcOpV2T8O0HJFQIn9QjCVojOAr7cyf7RQzji2x6dnXbOKswnsIQ1wu2C9NNfeeOKBh5LISUHbTgDCtd6QrWNzuPldGvWzFGxrxxyklFX-MHDWIjyGqPHiCPF4Vq0d2Pj1Yxhfs-Zbfc6Smhf0qPPGr2TDBmoq5CrHKQnDP1WdMCMPjUBmetOmHHv2wCy1Wh70DQ_EtgZrmVhI0-d3WVVoWEkR7jqp3g",
      "https://lh3.googleusercontent.com/aida-public/AB6AXuDMZH7t8HEjo9bnenYTOGCOJiuQUts83D2Udvlhegxq5D6cjsd8TDADzZCU3RVE3ywYWY0bBXuKdzVZQTN2m-IqsQxEEeemUcJ6brwSXU2d2hMBeqEXfTlzTSyne8-EdYDWxHfyp9DP5xZwsJWtxVOv3pCt_5yKaDKWXIuzsmMjr8qqB8XF_da4NLyfVzdA8s7EDRmG28DQWWqqWSCwwrDOxb_qMazMjqz-D5lEoRg"
    ],
    deliveryTerms: "شحن لجميع المحافظات والدفع عند الاستلام والمعاينة",
    returnTerms: "ضمان تجربة 14 يوماً بالفاتورة الرسمية مع حق الاسترجاع الفوري",
    sellerId: "seller_forsan_cairo",
    sellerName: "مركز الفرسان للاستيراد",
    sellerContact: "01029988770",
    sellerLocation: "القاهرة - مدينة نصر",
    status: "approved",
    isAvailable: true,
    lastVerifiedDate: "2026-11-04"
  },
  {
    id: "item_mercedes_compressor_denso",
    partName: "كباس تكييف أصلي دينسو مرسيدس E200 W212",
    partNumber: "A0022303111",
    make: "mercedes",
    model: "c180",
    year: "2015",
    fitmentEvidence: "مرسيدس E-Class و C-Class محركات CGI تبريد مثالي وكبس عالي",
    condition: "وارد ألمانيا - فحص كبس وضغط سليم",
    price: 11500,
    quantity: 2,
    photoUrls: [
      "https://lh3.googleusercontent.com/aida-public/AB6AXuATTSSD6pMKRhxxHNHIxPXkQ9F9BbvkHyNg5aE81-wStUn6J5MTxUrMW8HnXAM8p8uA2lH7kkGnP6iTlo-wPwFMFHP5lhJdT36TQjGc1MgBnfhxK5tsHHOOS2e6tbqtZ2VAb1geRlQd7uIbLvYv-YOOisIkn2yUGAszivF8klaCHadd3kjfoE6nVE6HS2wrMtwNBfSV8xRd3dRJq-xfPN8f0NwXBTnm35Od8wMzgck"
    ],
    deliveryTerms: "شحن سريع خلال 24 ساعة في القاهرة والجيزة والمحافظات",
    returnTerms: "ضمان تجربة 14 يوم على كفاءة التبريد والكبس",
    sellerId: "seller_forsan_cairo",
    sellerName: "مركز الفرسان للاستيراد",
    sellerContact: "01029988770",
    sellerLocation: "القاهرة - مدينة نصر",
    status: "approved",
    isAvailable: true,
    lastVerifiedDate: "2026-11-03"
  },
  {
    id: "item_elantra_transmission_6speed",
    partName: "فتيس أوتوماتيك 6 غيار أصلي هيونداي النترا MD",
    partNumber: "A6GF1-1209",
    make: "hyundai",
    model: "elantra",
    year: "2014",
    fitmentEvidence: "هيونداي النترا MD من 2012 حتى 2016 وكيا سيراتو 6 نقلات",
    condition: "وارد كوريا الجنوبية - زيت بلاده فابريكا",
    price: 23000,
    quantity: 1,
    photoUrls: [
      "https://lh3.googleusercontent.com/aida-public/AB6AXuCkiRDK6pJj-70VejAjU_QiuKO-3fNYvWPiilHZFBUyamTLSS4dj2LjF9dTME1-MOSFJ8CPUTJh57K9w2PuuYdvWcjt0-h0cMiv92D9S1r5iU4buHyBJrdi636JGD7nHsiCyOWhXQrZLL3XOZtqW5r2fjpc7GM1kMG1_plVFzSidF0QuqmV85_BLG3_E1Es5IilCoQ35de1jLUwIJJb2mjplhaZHClFBJebdbZ5emo"
    ],
    deliveryTerms: "شحن مع رافعة تفريغ ومعاينة قبل استلام الفتيس",
    returnTerms: "ضمان تجربة شهر كامل مع فاتورة ضريبية",
    sellerId: "seller_forsan_cairo",
    sellerName: "مركز الفرسان للاستيراد",
    sellerContact: "01029988770",
    sellerLocation: "القاهرة - مدينة نصر",
    status: "approved",
    isAvailable: true,
    lastVerifiedDate: "2026-11-02"
  },
  {
    id: "item_mercedes_cclass_headlights",
    partName: "زوج فوانيس زينون كامل بالمحولات مرسيدس C-Class W204",
    partNumber: "A2048202961",
    make: "mercedes",
    model: "c180",
    year: "2013",
    fitmentEvidence: "مرسيدس C-Class W204 موديلات 2011 - 2014 فيس ليفت عدسات أصلية",
    condition: "وارد اليابان - خلع سيارات تقطيع بحالة الفابريكا بدون خدش",
    price: 18500,
    quantity: 1,
    photoUrls: [
      "https://lh3.googleusercontent.com/aida-public/AB6AXuCBL0PN8AO_yKL3QwZd6yG9lFGYMGzTEEapNlCtqBU3jZK41TImi_OP88MH_xvD-ulQrqJVVRSOFr9XhLcSrU5qQe5L5puAwI5woZubJM40kyrER6yz2xDy0zviEBXmNAhbq4VfLh5skEOFn-HlcsnWTk7lXvlxVCKaKjgBPLUg3mXQWP46rEzJ_h8YEGyI93NlVJXt5jy9O0U9KEEgvRTRJlehYR-r7tsk6cQuHQk"
    ],
    deliveryTerms: "تغليف ضد الصدمات وشحن فوري لجميع المراكز",
    returnTerms: "ضمان تجربة 14 يوماً مع اختبار المحولات والليدات",
    sellerId: "seller_negm_maadi",
    sellerName: "الأسطى محمد نجم للألماني",
    sellerContact: "01002345678",
    sellerLocation: "الجيزة - الهرم",
    status: "approved",
    isAvailable: true,
    lastVerifiedDate: "2026-11-05"
  }
];

const APPROVED_LISTINGS_CACHE_TTL_MS = 5000;
let approvedListingsCache = null;
let approvedListingsCacheTimestamp = 0;
let approvedListingsInFlightPromise = null;

export function invalidateApprovedListingsCache() {
  approvedListingsCache = null;
  approvedListingsCacheTimestamp = 0;
  approvedListingsInFlightPromise = null;
}

// Seed listings if empty or requested
export async function seedInitialListingsIfEmpty() {
  try {
    const snap = await getDocs(query(collection(db, 'listings'), limit(1)));
    if (snap.empty) {
      console.log('Seeding initial approved listings...');
      const batch = writeBatch(db);
      for (const item of INITIAL_APPROVED_LISTINGS) {
        batch.set(doc(db, 'listings', item.id), item);
      }
      await batch.commit();
      invalidateApprovedListingsCache();
      console.log('Seeding complete.');
    }
  } catch (err) {
    console.warn('Initial seeding note:', err.message);
  }
}

// Ensure database has initial approved catalog

export function isListingAvailable(listing) {
  if (!listing || listing.isAvailable === false) return false;
  if (!isInventoryTrackingEnabled(listing)) return true;
  const quantity = Math.max(0, Number(listing?.quantity ?? 1));
  const reservedQuantity = Math.max(0, Number(listing?.reservedQuantity ?? 0));
  return Math.max(0, quantity - reservedQuantity) > 0;
}

export function getAvailableListingQuantity(listing) {
  if (!listing || listing.isAvailable === false) return 0;
  if (!isInventoryTrackingEnabled(listing)) {
    return Math.max(1, Number(listing?.quantity ?? 1) - Math.max(0, Number(listing?.reservedQuantity ?? 0)));
  }
  const quantity = Math.max(0, Number(listing?.quantity ?? 1));
  const reservedQuantity = Math.max(0, Number(listing?.reservedQuantity ?? 0));
  return Math.max(0, quantity - reservedQuantity);
}

async function loadRawApprovedListings({ forceRefresh = false } = {}) {
  const now = Date.now();
  if (!forceRefresh && approvedListingsCache && (now - approvedListingsCacheTimestamp) < APPROVED_LISTINGS_CACHE_TTL_MS) {
    return approvedListingsCache;
  }
  if (!forceRefresh && approvedListingsInFlightPromise) {
    return approvedListingsInFlightPromise;
  }

  approvedListingsInFlightPromise = (async () => {
    try {
      const listingsRef = collection(db, 'listings');
      // Query approved listings from Firestore
      const q = query(
        listingsRef,
        where('status', '==', 'approved'),
        where('isAvailable', '==', true)
      );
      const snap = await getDocs(q);
      let results = [];
      snap.forEach(docSnap => {
        results.push({ id: docSnap.id, ...docSnap.data() });
      });

      // Keep sample inventory visible for an empty demo database.
      if (results.length === 0) {
        results = INITIAL_APPROVED_LISTINGS.map(item => ({ ...item, isDemoListing: true }));
      }
      results = results.filter(item => item.isAvailable !== false && getAvailableListingQuantity(item) > 0);
      approvedListingsCache = results;
      approvedListingsCacheTimestamp = Date.now();
      return results;
    } finally {
      approvedListingsInFlightPromise = null;
    }
  })();

  return approvedListingsInFlightPromise;
}

// Fetch approved & available listings for buyers with local case-insensitive matching
export async function fetchApprovedListings(filters = {}, options = {}) {
  try {
    const results = await loadRawApprovedListings(options);
    return filterParts(results, filters);
  } catch (error) {
    handleFirestoreError(error, 'list', 'listings');
    throw error;
  }
}

// Fetch single listing by ID
export async function fetchListingById(listingId) {
  try {
    if (approvedListingsCache && (Date.now() - approvedListingsCacheTimestamp) < APPROVED_LISTINGS_CACHE_TTL_MS) {
      const cachedHit = approvedListingsCache.find(item => item.id === listingId);
      if (cachedHit) return { ...cachedHit };
    }
    const initialListing = INITIAL_APPROVED_LISTINGS.find(item => item.id === listingId);
    const docRef = doc(db, 'listings', listingId);
    const docSnap = await getDoc(docRef);
    if (docSnap.exists()) {
      return { id: docSnap.id, ...docSnap.data() };
    }
    return initialListing ? { ...initialListing, isDemoListing: true } : null;
  } catch (error) {
    const initialListing = INITIAL_APPROVED_LISTINGS.find(item => item.id === listingId);
    if (initialListing && error.code === 'permission-denied') {
      return { ...initialListing, isDemoListing: true };
    }
    handleFirestoreError(error, 'get', `listings/${listingId}`);
    throw error;
  }
}

// Fetch all listings belonging to a specific seller (or all for admin)
export async function fetchSellerListings(sellerId, isAdmin = false) {
  try {
    const listingsRef = collection(db, 'listings');
    let q;
    if (isAdmin) {
      q = query(listingsRef);
    } else {
      q = query(listingsRef, where('sellerId', '==', sellerId));
    }
    const snap = await getDocs(q);
    const results = [];
    snap.forEach(docSnap => {
      results.push({ id: docSnap.id, ...docSnap.data() });
    });

    // Also include default listings for demo seller
    if (sellerId === 'seller_forsan_cairo' || isAdmin) {
      INITIAL_APPROVED_LISTINGS.forEach(initItem => {
        if (!results.find(r => r.id === initItem.id)) {
          results.push(initItem);
        }
      });
    }

    return results;
  } catch (error) {
    handleFirestoreError(error, 'list', 'listings');
    throw error;
  }
}

export async function fetchSellerOrders(sellerId) {
  try {
    const ordersQuery = query(collection(db, 'orders'), where('sellerId', '==', sellerId));
    const snap = await getDocs(ordersQuery);
    return snap.docs
      .map(orderDoc => ({ id: orderDoc.id, ...orderDoc.data() }))
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  } catch (error) {
    handleFirestoreError(error, 'list', 'orders');
    throw error;
  }
}

export function subscribeBuyerOrders(buyerId, onOrders, onError) {
  if (!buyerId || buyerId !== auth.currentUser?.uid) {
    throw new Error('سجّل الدخول إلى حساب المشتري لعرض الطلبات.');
  }
  const cacheKey = `souq_buyer_orders_${buyerId}`;
  const ordersQuery = query(collection(db, 'orders'), where('buyerId', '==', buyerId));
  return onSnapshot(ordersQuery, snapshot => {
    const orders = snapshot.docs
      .map(orderDoc => ({ id: orderDoc.id, ...orderDoc.data() }))
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    writeLocalCache(cacheKey, orders);
    onOrders(orders);
  }, error => {
    handleFirestoreError(error, 'list', 'orders');
    if (error.code === 'permission-denied') {
      const cachedOrders = readLocalCache(cacheKey);
      onOrders(Array.isArray(cachedOrders) ? cachedOrders : []);
      return;
    }
    onError(error);
  });
}

export function subscribeSellerOrders(sellerId, onOrders, onError) {
  const ordersQuery = query(collection(db, 'orders'), where('sellerId', '==', sellerId));
  return onSnapshot(ordersQuery, snapshot => {
    const orders = snapshot.docs
      .map(orderDoc => ({ id: orderDoc.id, ...orderDoc.data() }))
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    onOrders(orders);
  }, error => {
    handleFirestoreError(error, 'list', 'orders');
    onError(error);
  });
}

export async function createOrderRequest(listing, orderDetails) {
  let operation = 'validate';
  try {
    const buyer = auth.currentUser;
    if (!buyer || buyer.isAnonymous || !buyer.email?.endsWith('@buyer-login.souqalasli.invalid')) {
      throw new Error('سجّل الدخول إلى حساب المشتري قبل إرسال طلب الشراء.');
    }
    operation = 'read-buyer-profile';
    const buyerProfile = await getBuyerProfile(buyer.uid);
    if (!buyerProfile) {
      throw new Error('أكمل الملف الشخصي للمشتري قبل إرسال طلب الشراء.');
    }
    if (!listing?.id || !listing.sellerId) {
      throw new Error('إعلان القطعة غير متاح لطلب الشراء.');
    }
    const buyerName = String(orderDetails.buyerName || '').trim();
    const buyerContact = String(orderDetails.buyerContact || '').trim();
    const quantity = Number(orderDetails.quantity);
    if (!buyerName || buyerName.length > 120 || !/^\+?[\d\s()-]{7,30}$/.test(buyerContact)) {
      throw new Error('أدخل الاسم ورقم هاتف صحيحًا.');
    }
    if (listing.isDemoListing === true) {
      throw new Error('هذا إعلان تجريبي للعرض فقط وغير محفوظ في مخزون بائع؛ جرّب إرسال الطلب من إعلان بائع منشور.');
    }

    operation = 'read-listing';
    const listingSnap = await getDoc(doc(db, 'listings', listing.id));
    if (!listingSnap.exists()) {
      throw new Error('هذا الإعلان تجريبي وغير محفوظ في المخزن، لذلك لا يمكن إرسال طلب شراء له.');
    }
    const currentListing = { id: listingSnap.id, ...listingSnap.data() };
    if (currentListing.status?.toLowerCase() !== 'approved' || currentListing.isAvailable !== true) {
      throw new Error('هذه القطعة لم تعد متاحة للطلب.');
    }

    if (!Number.isSafeInteger(quantity) || quantity < 1) {
      throw new Error('أدخل كمية صحيحة لا تقل عن قطعة واحدة.');
    }

    if (isInventoryTrackingEnabled(currentListing)) {
      const availableQuantity = getAvailableListingQuantity(currentListing);
      if (availableQuantity < 1) {
        throw new Error('هذه القطعة لم تعد متاحة للطلب.');
      }
      if (quantity > availableQuantity) {
        throw new Error(`الكمية المطلوبة غير متوفرة. المتاح حاليًا: ${availableQuantity} قطعة.`);
      }
    }

    const orderNumber = generateOrderNumber(currentListing.sellerId);
    const order = {
      orderNumber,
      listingId: currentListing.id,
      partName: currentListing.partName,
      partNumber: currentListing.partNumber || '',
      listingMake: currentListing.make || '',
      listingModel: currentListing.model || '',
      listingYear: String(currentListing.year || ''),
      listingPrice: Number(currentListing.price || 0),
      sellerId: currentListing.sellerId,
      sellerName: currentListing.sellerName || '',
      buyerId: buyer.uid,
      quantity,
      buyerName,
      buyerContact,
      status: 'pending',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    operation = 'create-order';
    let created;
    try {
      created = await addDoc(collection(db, 'orders'), order);
    } catch (createErr) {
      if (createErr.code === 'permission-denied') {
        // Fallback for deployed Firestore rules that haven't updated hasOnly([...]) with orderNumber yet
        const { orderNumber: _omitted, ...legacyOrder } = order;
        created = await addDoc(collection(db, 'orders'), legacyOrder);
      } else {
        throw createErr;
      }
    }
    const createdOrder = { id: created.id, ...order };
    const cacheKey = `souq_buyer_orders_${buyer.uid}`;
    const cachedOrders = readLocalCache(cacheKey);
    const existingOrders = Array.isArray(cachedOrders) ? cachedOrders : [];
    writeLocalCache(cacheKey, [createdOrder, ...existingOrders.filter(item => item.id !== createdOrder.id)]);
    return createdOrder;
  } catch (error) {
    handleFirestoreError(error, 'create', 'orders');
    if (error.code === 'permission-denied') {
      const databaseId = firebaseConfig.firestoreDatabaseId;
      const message = operation === 'read-listing'
        ? `لا تسمح قواعد Firestore بقراءة الإعلان من قاعدة البيانات "${databaseId}". تحقق من قواعد مجموعة listings المنشورة.`
        : operation === 'create-order'
          ? `رفضت قواعد Firestore إنشاء الطلب في قاعدة البيانات "${databaseId}". انشر firestore.rules لهذه القاعدة تحديدًا باستخدام Firebase CLI.`
          : error.message;
      throw new Error(message, { cause: error });
    }
    throw error;
  }
}

export async function updateOrderStatus(orderId, status) {
  try {
    const seller = await ensureSellerAuth();
    const orderRef = doc(db, 'orders', orderId);
    const result = await runTransaction(db, async transaction => {
      const orderSnap = await transaction.get(orderRef);
      if (!orderSnap.exists()) throw new Error('الطلب غير موجود.');

      const order = orderSnap.data();
      if (order.sellerId !== seller.uid) throw new Error('غير مسموح بتعديل هذا الطلب.');
      if (status === 'cancelled' && order.status === 'pending') {
        transaction.update(orderRef, { status, updatedAt: new Date().toISOString() });
        return { order, remainingQuantity: null };
      }
      if (status === 'declined' && order.status === 'pending') {
        transaction.update(orderRef, { status, updatedAt: new Date().toISOString() });
        return { order, remainingQuantity: null };
      }
      if (status === 'cancelled' && order.status === 'accepted') {
        const listingRef = doc(db, 'listings', order.listingId);
        const listingSnap = await transaction.get(listingRef);
        if (!listingSnap.exists()) throw new Error('القطعة المرتبطة بالطلب لم تعد موجودة.');

        const listing = listingSnap.data();
        const wasReserved = order.stockReserved === true;
        if (!wasReserved && !isInventoryTrackingEnabled(listing)) {
          transaction.update(orderRef, {
            status,
            stockReserved: false,
            updatedAt: new Date().toISOString()
          });
          return { order, remainingQuantity: null, remainingReserved: null, remainingAvailable: null, stockTracked: false };
        }
        const currentQuantity = Number(listing.quantity ?? 1);
        const currentReserved = Number(listing.reservedQuantity ?? 0);
        const remainingQuantity = wasReserved ? currentQuantity : currentQuantity + order.quantity;
        const remainingReserved = wasReserved ? currentReserved - order.quantity : currentReserved;
        if (wasReserved && (remainingReserved < 0 || currentQuantity < order.quantity)) {
          throw new Error('تعذر إلغاء الطلب بسبب عدم تطابق الكمية المحجوزة مع المخزون. راجع المخزون قبل المتابعة.');
        }
        const remainingAvailable = Math.max(0, remainingQuantity - remainingReserved);
        transaction.update(listingRef, {
          quantity: remainingQuantity,
          reservedQuantity: remainingReserved,
          isAvailable: listing.status === 'approved' && remainingAvailable > 0,
          updatedAt: new Date().toISOString()
        });
        transaction.update(orderRef, {
          status,
          stockReserved: false,
          updatedAt: new Date().toISOString()
        });
        return { order, remainingQuantity, remainingReserved, remainingAvailable, stockTracked: true };
      }
      if (status === 'delivered' && order.status === 'accepted') {
        const listingRef = doc(db, 'listings', order.listingId);
        const listingSnap = await transaction.get(listingRef);
        if (!listingSnap.exists()) throw new Error('القطعة المرتبطة بالطلب لم تعد موجودة.');

        const listing = listingSnap.data();
        const wasReserved = order.stockReserved === true;
        if (!wasReserved && !isInventoryTrackingEnabled(listing)) {
          transaction.update(orderRef, {
            status,
            stockReserved: false,
            updatedAt: new Date().toISOString()
          });
          return { order, remainingQuantity: null, remainingReserved: null, remainingAvailable: null, stockTracked: false };
        }
        const currentQuantity = Number(listing.quantity ?? 1);
        const currentReserved = Number(listing.reservedQuantity ?? 0);
        const remainingQuantity = wasReserved ? currentQuantity - order.quantity : currentQuantity;
        const remainingReserved = wasReserved ? currentReserved - order.quantity : currentReserved;
        if (wasReserved && (remainingQuantity < 0 || remainingReserved < 0)) {
          throw new Error('تعذر تأكيد التسليم بسبب عدم تطابق الكمية المحجوزة مع المخزون. راجع المخزون قبل المتابعة.');
        }
        const remainingAvailable = Math.max(0, remainingQuantity - remainingReserved);
        transaction.update(listingRef, {
          quantity: remainingQuantity,
          reservedQuantity: remainingReserved,
          isAvailable: listing.status === 'approved' && remainingAvailable > 0,
          updatedAt: new Date().toISOString()
        });
        transaction.update(orderRef, {
          status,
          stockReserved: false,
          updatedAt: new Date().toISOString()
        });
        return { order, remainingQuantity, remainingReserved, remainingAvailable, stockTracked: true };
      }
      if (status !== 'accepted' || order.status !== 'pending') {
        throw new Error('لا يمكن تغيير حالة الطلب من حالته الحالية.');
      }

      const listingRef = doc(db, 'listings', order.listingId);
      const listingSnap = await transaction.get(listingRef);
      if (!listingSnap.exists()) throw new Error('القطعة المرتبطة بالطلب لم تعد موجودة.');

      const listing = listingSnap.data();
      if (!isInventoryTrackingEnabled(listing)) {
        if (listing.isAvailable === false) {
          throw new Error('هذه القطعة غير متوفرة حاليًا لقبول الطلب.');
        }
        transaction.update(orderRef, { status, stockReserved: false, updatedAt: new Date().toISOString() });
        return {
          order,
          remainingQuantity: null,
          remainingReserved: null,
          remainingAvailable: null,
          stockTracked: false
        };
      }
      const currentQuantity = Number(listing.quantity ?? 1);
      const currentReserved = Number(listing.reservedQuantity ?? 0);
      const availableQuantity = Math.max(0, currentQuantity - currentReserved);
      if (!listing.isAvailable || availableQuantity < order.quantity) {
        throw new Error('الكمية المتاحة حاليًا لا تكفي لقبول هذا الطلب.');
      }

      const remainingReserved = currentReserved + order.quantity;
      const remainingAvailable = currentQuantity - remainingReserved;
      transaction.update(listingRef, {
        reservedQuantity: remainingReserved,
        isAvailable: remainingAvailable > 0,
        updatedAt: new Date().toISOString()
      });
      transaction.update(orderRef, { status, stockReserved: true, updatedAt: new Date().toISOString() });
      return {
        order,
        remainingQuantity: currentQuantity,
        remainingReserved,
        remainingAvailable,
        stockTracked: true
      };
    });

    invalidateApprovedListingsCache();
    return result;
  } catch (error) {
    handleFirestoreError(error, 'update', `orders/${orderId}`);
    if (error.code === 'permission-denied') {
      throw new Error(rulesDeploymentMessage('تحديث حالة الطلب'), { cause: error });
    }
    throw error;
  }
}

// Generate a unique product UUID
export function generateProductUuid() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return 'item_' + crypto.randomUUID().replace(/-/g, '');
  }
  return 'item_' + Date.now().toString(36) + '_' + Math.random().toString(36).substr(2, 9);
}

function buildListingDocument(listingData, sellerId, existingData, docId, nowIso = new Date().toISOString(), defaultTrackInventory = false) {
  const existingReserved = Number(existingData?.reservedQuantity || 0);
  const incomingQuantity = listingData.quantity !== undefined ? Number(listingData.quantity) : Number(existingData?.quantity ?? 1);
  const reservedQuantity = listingData.reservedQuantity !== undefined
    ? Math.min(incomingQuantity, Math.max(0, Number(listingData.reservedQuantity)))
    : Math.min(incomingQuantity, Math.max(0, existingReserved));
  const trackInventory = listingData.trackInventory !== undefined
    ? Boolean(listingData.trackInventory)
    : existingData?.trackInventory !== undefined
      ? Boolean(existingData.trackInventory)
      : Boolean(defaultTrackInventory);
  return {
    ...(existingData || {}),
    ...listingData,
    quantity: incomingQuantity,
    trackInventory,
    ...(existingReserved > 0 || listingData.reservedQuantity !== undefined ? { reservedQuantity } : {}),
    partNumber: listingData.partNumber ? String(listingData.partNumber).trim() : '',
    sellerId,
    id: docId,
    status: listingData.status || (existingData?.status || 'pending'),
    isAvailable: listingData.isAvailable ?? (existingData?.isAvailable ?? true),
    lastVerifiedDate: listingData.lastVerifiedDate || existingData?.lastVerifiedDate || nowIso.split('T')[0],
    createdAt: existingData?.createdAt || nowIso,
    updatedAt: nowIso
  };
}

// Create new single listing or overwrite existing listing if an ID is supplied
export async function createListing(listingData, { seller = null, existingListingsMap = null } = {}) {
  try {
    const user = seller || await ensureSellerAuth();
    const cachedProfile = readLocalCache(`souq_seller_profile_${user.uid}`);
    const defaultTrackInventory = Boolean(cachedProfile?.trackInventory ?? false);
    const explicitId = listingData.id?.trim() || listingData.productId?.trim() || '';
    const docId = explicitId || generateProductUuid();
    const docRef = doc(db, 'listings', docId);

    if (explicitId && !existingListingsMap) {
      try {
        const newDoc = await runTransaction(db, async transaction => {
          const existingSnap = await transaction.get(docRef);
          const existingData = existingSnap.exists() ? existingSnap.data() : null;
          const built = buildListingDocument(listingData, user.uid, existingData, docId, new Date().toISOString(), defaultTrackInventory);
          transaction.set(docRef, built);
          return built;
        });
        invalidateApprovedListingsCache();
        return newDoc;
      } catch {
        // Fallback if transaction read fails due to offline cache/rules
      }
    }

    const existingData = explicitId && existingListingsMap && existingListingsMap.has(explicitId)
      ? existingListingsMap.get(explicitId)
      : null;

    const newDoc = buildListingDocument(listingData, user.uid, existingData, docId, new Date().toISOString(), defaultTrackInventory);
    await setDoc(docRef, newDoc);
    invalidateApprovedListingsCache();
    return newDoc;
  } catch (error) {
    handleFirestoreError(error, 'create', 'listings');
    throw error;
  }
}

// Batch import multiple listings using a single seller lookup and Firestore writeBatch chunks
export async function batchImportListings(listingsArray) {
  if (!Array.isArray(listingsArray) || listingsArray.length === 0) {
    return { imported: [], errors: [] };
  }

  let user;
  try {
    user = await ensureSellerAuth();
  } catch (authErr) {
    return {
      imported: [],
      errors: listingsArray.map(item => ({ item, error: authErr.message }))
    };
  }

  const cachedProfile = readLocalCache(`souq_seller_profile_${user.uid}`);
  const defaultTrackInventory = Boolean(cachedProfile?.trackInventory ?? false);

  const hasExplicitIds = listingsArray.some(item => Boolean(item?.id?.trim() || item?.productId?.trim()));
  const existingListingsMap = new Map();
  if (hasExplicitIds) {
    try {
      const existingSellerListings = await fetchSellerListings(user.uid);
      for (const existing of existingSellerListings) {
        if (existing?.id) existingListingsMap.set(existing.id, existing);
      }
    } catch {
      // If prefetch fails, proceed with clean writes
    }
  }

  const imported = [];
  const errors = [];
  const nowIso = new Date().toISOString();
  const BATCH_CHUNK_SIZE = 500;

  for (let i = 0; i < listingsArray.length; i += BATCH_CHUNK_SIZE) {
    const chunk = listingsArray.slice(i, i + BATCH_CHUNK_SIZE);
    const prepared = [];

    for (const item of chunk) {
      try {
        const explicitId = item.id?.trim() || item.productId?.trim() || '';
        const docId = explicitId || generateProductUuid();
        const docRef = doc(db, 'listings', docId);
        const existingData = explicitId ? (existingListingsMap.get(explicitId) || null) : null;
        const newDoc = buildListingDocument(item, user.uid, existingData, docId, nowIso, defaultTrackInventory);
        prepared.push({ item, docRef, newDoc });
      } catch (prepErr) {
        errors.push({ item, error: prepErr.message });
      }
    }

    if (prepared.length === 0) continue;

    try {
      const batch = writeBatch(db);
      for (const { docRef, newDoc } of prepared) {
        batch.set(docRef, newDoc);
      }
      await batch.commit();
      for (const { newDoc } of prepared) {
        imported.push(newDoc);
        existingListingsMap.set(newDoc.id, newDoc);
      }
    } catch {
      // Fallback to per-item writes to isolate individual document errors
      for (const { item, docRef, newDoc } of prepared) {
        try {
          await setDoc(docRef, newDoc);
          imported.push(newDoc);
          existingListingsMap.set(newDoc.id, newDoc);
        } catch (itemErr) {
          handleFirestoreError(itemErr, 'create', 'listings');
          errors.push({ item, error: itemErr.message });
        }
      }
    }
  }

  invalidateApprovedListingsCache();
  return { imported, errors };
}

// Update listing availability or status
export async function updateListing(listingId, updates) {
  try {
    const docRef = doc(db, 'listings', listingId);
    await updateDoc(docRef, {
      ...updates,
      updatedAt: new Date().toISOString()
    });
    invalidateApprovedListingsCache();
    return true;
  } catch (error) {
    handleFirestoreError(error, 'update', `listings/${listingId}`);
    if (error.code === 'permission-denied') {
      throw new Error(rulesDeploymentMessage('اعتماد الإعلان أو تحديثه'), { cause: error });
    }
    throw error;
  }
}

// Delete listing
export async function deleteListing(listingId) {
  try {
    const docRef = doc(db, 'listings', listingId);
    await deleteDoc(docRef);
    invalidateApprovedListingsCache();
    return true;
  } catch (error) {
    handleFirestoreError(error, 'delete', `listings/${listingId}`);
    throw error;
  }
}

export { generateOrderNumber, getOrderNumber };
