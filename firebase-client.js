import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.0.1/firebase-app.js';
import {
  getFirestore,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  query,
  where,
  getDocFromServer
} from 'https://www.gstatic.com/firebasejs/11.0.1/firebase-firestore.js';
import {
  getAuth,
  signInWithPopup,
  GoogleAuthProvider,
  signOut,
  onAuthStateChanged,
  signInAnonymously
} from 'https://www.gstatic.com/firebasejs/11.0.1/firebase-auth.js';

// Firebase configuration from firebase-applet-config.json
export const firebaseConfig = {
  projectId: "primal-reserve-g3rp2",
  appId: "1:647188688787:web:c8c98a440169601233c266",
  apiKey: "AIzaSyCKZ7sNilmebSnpVTrSh8FV8j2gJGAjeEM",
  authDomain: "primal-reserve-g3rp2.firebaseapp.com",
  firestoreDatabaseId: "ai-studio-usedspareparts-2f1a04b3-3bb1-4583-a0ef-80c33ee6c429",
  storageBucket: "primal-reserve-g3rp2.firebasestorage.app",
  messagingSenderId: "647188688787",
  oAuthClientId: "647188688787-i4vlf9lmrrf60dg4bdgip3frmuv04fl1.apps.googleusercontent.com"
};

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();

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
testConnection();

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
    sellerLocation: "مدينة الحرفيين - بلوك 9، القاهرة",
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
    sellerLocation: "مدينة الحرفيين - بلوك 9، القاهرة",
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
    sellerLocation: "مدينة الحرفيين - بلوك 9، القاهرة",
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
    sellerLocation: "صقر قريش - المعادي، القاهرة",
    status: "approved",
    isAvailable: true,
    lastVerifiedDate: "2026-11-05"
  }
];

// Seed listings if empty or requested
export async function seedInitialListingsIfEmpty() {
  try {
    const snap = await getDocs(collection(db, 'listings'));
    if (snap.empty) {
      console.log('Seeding initial approved listings...');
      for (const item of INITIAL_APPROVED_LISTINGS) {
        await setDoc(doc(db, 'listings', item.id), item);
      }
      console.log('Seeding complete.');
    }
  } catch (err) {
    console.warn('Initial seeding note:', err.message);
  }
}

// Ensure database has initial approved catalog
seedInitialListingsIfEmpty();

// Fetch approved & available listings for buyers with local case-insensitive matching
export async function fetchApprovedListings(filters = {}) {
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

    // Fallback if Firestore collection was just created and waiting
    if (results.length === 0) {
      results = INITIAL_APPROVED_LISTINGS;
    }

    // Apply case-insensitive text and parameter filtering
    const { queryText, make, model, year } = filters;
    if (make && make !== 'all' && make.trim() !== '') {
      results = results.filter(item => (item.make || '').toLowerCase() === make.toLowerCase());
    }
    if (model && model !== 'all' && model.trim() !== '') {
      results = results.filter(item => (item.model || '').toLowerCase() === model.toLowerCase());
    }
    if (year && year !== 'all' && year.trim() !== '') {
      results = results.filter(item => String(item.year || '').includes(String(year)));
    }
    if (queryText && queryText.trim() !== '') {
      const qLower = queryText.toLowerCase().trim();
      results = results.filter(item => {
        const nameMatch = (item.partName || '').toLowerCase().includes(qLower);
        const numberMatch = (item.partNumber || '').toLowerCase().includes(qLower);
        const makeMatch = (item.make || '').toLowerCase().includes(qLower);
        const modelMatch = (item.model || '').toLowerCase().includes(qLower);
        const fitmentMatch = (item.fitmentEvidence || '').toLowerCase().includes(qLower);
        return nameMatch || numberMatch || makeMatch || modelMatch || fitmentMatch;
      });
    }

    return results;
  } catch (error) {
    handleFirestoreError(error, 'list', 'listings');
    return INITIAL_APPROVED_LISTINGS;
  }
}

// Fetch single listing by ID
export async function fetchListingById(listingId) {
  try {
    const docRef = doc(db, 'listings', listingId);
    const docSnap = await getDoc(docRef);
    if (docSnap.exists()) {
      return { id: docSnap.id, ...docSnap.data() };
    }
    // Check in-memory initial listings fallback
    return INITIAL_APPROVED_LISTINGS.find(item => item.id === listingId) || null;
  } catch (error) {
    handleFirestoreError(error, 'get', `listings/${listingId}`);
    return INITIAL_APPROVED_LISTINGS.find(item => item.id === listingId) || null;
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
    return INITIAL_APPROVED_LISTINGS.filter(i => i.sellerId === sellerId);
  }
}

// Create new single listing
export async function createListing(listingData) {
  try {
    const docId = 'item_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5);
    const newDoc = {
      ...listingData,
      id: docId,
      status: listingData.status || 'pending',
      isAvailable: listingData.isAvailable ?? true,
      lastVerifiedDate: listingData.lastVerifiedDate || new Date().toISOString().split('T')[0],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    await setDoc(doc(db, 'listings', docId), newDoc);
    return newDoc;
  } catch (error) {
    handleFirestoreError(error, 'create', 'listings');
    throw error;
  }
}

// Batch import multiple listings
export async function batchImportListings(listingsArray) {
  const imported = [];
  const errors = [];
  for (const item of listingsArray) {
    try {
      const created = await createListing(item);
      imported.push(created);
    } catch (err) {
      errors.push({ item, error: err.message });
    }
  }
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
    return true;
  } catch (error) {
    handleFirestoreError(error, 'update', `listings/${listingId}`);
    throw error;
  }
}

// Delete listing
export async function deleteListing(listingId) {
  try {
    const docRef = doc(db, 'listings', listingId);
    await deleteDoc(docRef);
    return true;
  } catch (error) {
    handleFirestoreError(error, 'delete', `listings/${listingId}`);
    throw error;
  }
}
