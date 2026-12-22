  import {
    auth,
    onAuthStateChanged,
    waitForInitialAuthSession,
    getBuyerProfile,
    saveBuyerProfile,
    checkIsAdmin,
    getSessionAccessToken as getAccessToken
  } from "/src/features/auth/auth-api.js";
  import { fetchApprovedListings, fetchListingById, getAvailableListingQuantity } from "/src/features/listings/listings-api.js";
  import { createOrderRequest, fetchSellerPublicReviews } from "/src/features/orders/orders-api.js";
  import { recordListingView, attachTradePrices } from "/src/features/seller/seller-api.js";
  import { buildSellerWhatsAppNotificationUrl } from "/src/features/orders/order-notifications.js";
  import { apiUrl } from '/src/shared/lib/api-client.js';
  import { getSellerSpecialtyEntries } from "/src/features/seller/seller-specialties.js";
  import { escapeHtml, sanitizeImageUrl, sanitizeTelHref } from "/src/shared/lib/html-utils.js";
  import { selectAlternativeOffers, buildAlternativeOfferCardData, resolveShippingVideo, buildWhatsAppChatUrl } from "/src/features/listings/product-detail-helpers.js";
  import { mountCart } from "/src/features/cart/cart-ui.js";
  import { mountFavouriteSellers, favouriteSellerButtonHtml } from "/src/features/seller/favourite-sellers-ui.js";
  import { formatVehicleDisplay, getMakeLabel } from "/src/features/listings/vehicle-catalog.js";
  import {
    ENGINE_CC_SHOW_ALL_SENTINEL,
    formatEngineCCLabel,
    normalizeEngineCC,
    populateEngineCCSelect
  } from "/src/data/engineDisplacements.js";
  import { getSiblingDummyListings } from "/src/features/listings/dummy-catalog.js";
  import { renderStarsHtml } from "/src/features/orders/ratings.js";
  import { renderPhotoResponseBadge } from "/src/features/seller/photo-response-badge.js";
  import {
    getPartPlaceholderUrl,
    getRealProductPhotos,
    isPartPlaceholderUrl,
    resolveProductThumbnail
  } from "/src/shared/ui/part-placeholders.js";
  import { formatWarrantyDaysPhrase, formatWarrantyLabel } from "/src/features/listings/warranty-policy.js";
  import { formatPartConditionBadge, parsePartCondition } from "/src/features/listings/part-condition.js";
  import {
    formatPartWithPosition,
    getCategoryRecord,
    getPositionLabel,
    isConsumablePart,
    isListingEngineCCSensitive,
    resolveLegacyCategoryAndPart
  } from "/src/shared/lib/product-categories.js";
  import {
    EGYPT_GOVERNORATES,
    buildMarketplaceWhatsAppLeadMessage,
    isValidEgyptianMobilePhone,
    normalizeEgyptianPhone
  } from "/src/features/orders/order-leads-shipping.js";

  let currentListing = null;
  const orderForm = document.getElementById("buyer-order-form");
  const orderModal = document.getElementById("buyer-order-modal");
  const orderButton = document.getElementById("request-order-open");
  const closeOrderButton = document.getElementById("buyer-order-close");
  const orderQuantity = document.getElementById("buyer-order-quantity");
  const availabilityMessage = document.getElementById("buyer-order-availability");
  const orderMessage = document.getElementById("buyer-order-message");
  const listingChoiceWrap = document.getElementById("buyer-order-listing-wrap");
  const listingChoice = document.getElementById("buyer-order-listing");
  let listingLoadError = "";
  let listingLoadPromise;

  function showAvailabilityMessage(text) {
    if (!availabilityMessage) return;
    availabilityMessage.textContent = text;
    availabilityMessage.classList.remove("hidden");
  }

  const orderGovernorateSelect = document.getElementById("buyer-order-governorate");
  const orderAddressNotesInput = document.getElementById("buyer-order-address-notes");
  const orderEngineCCWrap = document.getElementById("buyer-order-engine-cc-wrap");
  const orderEngineCCSelect = document.getElementById("buyer-order-engine-cc");
  const orderEngineCCError = document.getElementById("buyer-order-engine-cc-error");
  let orderEngineCCShowAll = false;
  let orderEngineCCRequired = false;

  function getOrderEngineCCErrorText() {
    return String(document.documentElement.lang || "ar").toLowerCase().startsWith("en")
      ? "Please select your vehicle's Engine CC because this part depends on engine displacement."
      : "هذه القطعة تتأثر بسعة المحرك — يرجى تحديد سعة محرك سيارتك (CC) قبل إتمام الطلب.";
  }

  function clearOrderEngineCCError() {
    if (orderEngineCCError) {
      orderEngineCCError.textContent = "";
      orderEngineCCError.classList.add("hidden");
    }
    if (orderEngineCCSelect) {
      orderEngineCCSelect.classList.remove("border-rose-500", "ring-1", "ring-rose-500/30");
      orderEngineCCSelect.classList.add("border-amber-300");
      orderEngineCCSelect.removeAttribute("aria-invalid");
    }
  }

  function showOrderEngineCCError(message = getOrderEngineCCErrorText()) {
    if (orderEngineCCError) {
      orderEngineCCError.textContent = message;
      orderEngineCCError.classList.remove("hidden");
    }
    if (orderEngineCCSelect) {
      orderEngineCCSelect.classList.remove("border-amber-300");
      orderEngineCCSelect.classList.add("border-rose-500", "ring-1", "ring-rose-500/30");
      orderEngineCCSelect.setAttribute("aria-invalid", "true");
    }
  }

  function resolveInitialBuyerOrderEngineCC(item) {
    const listingNorm = normalizeEngineCC(item?.engineCC ?? item?.engine_cc ?? "");
    if (listingNorm && listingNorm !== "all") return listingNorm;
    try {
      const sp = new URLSearchParams(window.location.search);
      const urlCC = normalizeEngineCC(sp.get("engine_cc") || sp.get("engineCC") || sp.get("cc") || "");
      if (urlCC && urlCC !== "all") return urlCC;
    } catch {
      // Ignore URL parse error
    }
    try {
      const saved = JSON.parse(localStorage.getItem("souq_last_vehicle_v1") || "null");
      const savedCC = normalizeEngineCC(saved?.engineCC || saved?.engine_cc || "");
      if (savedCC && savedCC !== "all") return savedCC;
    } catch {
      // Ignore storage access errors
    }
    return "";
  }

  function syncOrderEngineCCField(listing, { preserveSelected = false } = {}) {
    if (!orderEngineCCWrap || !orderEngineCCSelect) return;
    const item = listing || currentListing;
    const needsCC = Boolean(item && isListingEngineCCSensitive(item));
    orderEngineCCRequired = needsCC;
    orderEngineCCWrap.classList.toggle("hidden", !needsCC);
    orderEngineCCSelect.required = needsCC;
    orderEngineCCSelect.setAttribute("aria-required", needsCC ? "true" : "false");
    clearOrderEngineCCError();

    if (!needsCC) {
      orderEngineCCSelect.value = "";
      return;
    }

    const lang = String(document.documentElement.lang || "ar").toLowerCase().startsWith("en") ? "en" : "ar";
    const currentSelected = preserveSelected && orderEngineCCSelect.value && orderEngineCCSelect.value !== ENGINE_CC_SHOW_ALL_SENTINEL
      ? orderEngineCCSelect.value
      : resolveInitialBuyerOrderEngineCC(item);

    populateEngineCCSelect(orderEngineCCSelect, {
      make: item?.make || "",
      model: item?.model || "",
      selectedValue: currentSelected,
      lang,
      includeEmptyOption: true,
      emptyLabelAr: "اختر سعة المحرك (مطلوب)...",
      emptyLabelEn: "Select Engine CC (Required)...",
      includeAllOption: false,
      showAll: orderEngineCCShowAll,
      includeShowAllEscapeHatch: !orderEngineCCShowAll
    });
  }

  orderEngineCCSelect?.addEventListener("change", () => {
    if (orderEngineCCSelect.value === ENGINE_CC_SHOW_ALL_SENTINEL) {
      orderEngineCCShowAll = true;
      syncOrderEngineCCField(currentListing, { preserveSelected: false });
      return;
    }
    if (orderEngineCCSelect.value) {
      clearOrderEngineCCError();
    }
  });

  function populateOrderGovernorates() {
    if (!orderGovernorateSelect) return;
    const isEn = String(document.documentElement.lang || "ar").toLowerCase().startsWith("en");
    const prevVal = orderGovernorateSelect.value || "";
    orderGovernorateSelect.innerHTML = [
      `<option value="" disabled ${prevVal ? "" : "selected"}>${isEn ? "Select shipping governorate" : "اختر المحافظة للشحن"}</option>`,
      ...EGYPT_GOVERNORATES.map(gov => `<option value="${escapeHtml(gov.ar)}" ${gov.ar === prevVal ? "selected" : ""}>${escapeHtml(isEn ? gov.en : gov.ar)}</option>`)
    ].join("");
  }
  populateOrderGovernorates();

  function populateOrderModalSummary(listing) {
    const partEl = document.getElementById("buyer-order-summary-part");
    const fitmentEl = document.getElementById("buyer-order-summary-fitment");
    const priceEl = document.getElementById("buyer-order-summary-price");
    const posWrap = document.getElementById("buyer-order-summary-position-wrap");
    const posEl = document.getElementById("buyer-order-summary-position");
    const item = listing || currentListing;
    const lang = String(document.documentElement.lang || "ar").toLowerCase().startsWith("en") ? "en" : "ar";

    if (partEl) {
      partEl.textContent = item?.partName || document.getElementById("detail-title")?.textContent?.trim() || (lang === "en" ? "Original Spare Part" : "قطعة غيار أصلية");
    }
    if (fitmentEl) {
      const fitment = item
        ? formatVehicleDisplay({ make: item.make, model: item.model, year: item.year, lang })
        : "";
      const normCC = normalizeEngineCC(item?.engineCC ?? item?.engine_cc ?? "");
      const ccText = normCC
        ? (normCC === "all"
            ? (lang === "en" ? "All Engines" : "جميع المحركات")
            : formatEngineCCLabel(normCC, lang, { compact: true }))
        : "";
      const combinedFitment = [fitment, ccText].filter(Boolean).join(" • ");
      fitmentEl.textContent = combinedFitment || (lang === "en" ? "Compatible with the listed vehicle" : "متوافقة مع السيارة الموضحة بالإعلان");
    }
    if (priceEl) {
      const numericPrice = Number(item?.price);
      priceEl.textContent = Number.isFinite(numericPrice) && numericPrice > 0
        ? `${numericPrice.toLocaleString("en-US")} ${lang === "en" ? "EGP" : "ج.م"}`
        : (lang === "en" ? "Contact for price" : "السعر عند التواصل");
    }
    if (posWrap && posEl) {
      const posLabel = item?.position ? getPositionLabel(item.position, lang) : "";
      if (posLabel) {
        posEl.textContent = lang === "en" ? `Position: ${posLabel}` : `الموضع: ${posLabel}`;
        posWrap.classList.remove("hidden");
      } else {
        posWrap.classList.add("hidden");
      }
    }
    orderEngineCCShowAll = false;
    syncOrderEngineCCField(item, { preserveSelected: false });
  }
  window.addEventListener("seller-language-changed", () => {
    populateOrderGovernorates();
    if (currentListing) {
      populateOrderModalSummary(currentListing);
    }
  });

  async function trackSellerLeadSilent(leadType) {
    const item = currentListing;
    if (!item?.sellerId) return;
    const payload = {
      seller_id: item.sellerId,
      product_id: item.id || null,
      part_name: String(item.partName || "").slice(0, 200),
      lead_type: leadType
    };
    try {
      let token = null;
      try {
        token = await getAccessToken();
      } catch {
        token = null;
      }
      if (!token && typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
        const blob = new Blob([JSON.stringify(payload)], { type: "application/json" });
        if (navigator.sendBeacon("/api/leads", blob)) {
          return;
        }
      }
      const headers = { "Content-Type": "application/json" };
      if (token) headers.Authorization = `Bearer ${token}`;
      fetch(apiUrl("/api/leads"), {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
        keepalive: true
      }).catch(() => {});
    } catch {
      // Never block user contact actions if silent tracking fails
    }
  }

  function isDesktopBrowser() {
    if (typeof window === "undefined") return false;
    const ua = navigator.userAgent || "";
    const isMobileUa = /Android|iPhone|iPad|iPod|IEMobile|Opera Mini/i.test(ua);
    const hasFinePointer = typeof window.matchMedia === "function" && window.matchMedia("(pointer: fine)").matches;
    return !isMobileUa && (hasFinePointer || window.innerWidth >= 768);
  }

  const phoneCopyToast = document.getElementById("detail-phone-copy-toast");
  const phoneCopyNumberEl = document.getElementById("detail-phone-copy-number");
  const phoneCopyBtn = document.getElementById("detail-phone-copy-btn");
  const phoneCopyBtnLabel = document.getElementById("detail-phone-copy-btn-label");
  const phoneCopyClose = document.getElementById("detail-phone-copy-close");

  phoneCopyClose?.addEventListener("click", () => phoneCopyToast?.classList.add("hidden"));
  phoneCopyBtn?.addEventListener("click", async () => {
    const phoneVal = phoneCopyNumberEl?.textContent?.trim() || "";
    if (!phoneVal) return;
    try {
      await navigator.clipboard.writeText(phoneVal);
      if (phoneCopyBtnLabel) {
        phoneCopyBtnLabel.textContent = "تم النسخ ✓";
        setTimeout(() => {
          phoneCopyBtnLabel.textContent = "نسخ الرقم";
        }, 2000);
      }
    } catch {
      // Fallback: select text via prompt-free range selection
      const range = document.createRange();
      if (phoneCopyNumberEl) {
        range.selectNodeContents(phoneCopyNumberEl);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
      }
    }
  });

  const detailWaBtnEl = document.getElementById("detail-whatsapp-btn");
  const detailShareWhatsAppBtnEl = document.getElementById("detail-share-whatsapp-btn");
  const updateWhatsAppShareLink = (shareText) => {
    if (!detailShareWhatsAppBtnEl) return;
    const text = String(shareText || "").trim() || `${document.title} ${window.location.href}`;
    detailShareWhatsAppBtnEl.href = `https://wa.me/?text=${encodeURIComponent(text)}`;
  };
  updateWhatsAppShareLink("");
  const detailTelBtnEl = document.getElementById("detail-tel-btn");
  const sellerContactAuthModal = document.getElementById("seller-contact-auth-modal");
  const sellerContactAuthClose = document.getElementById("seller-contact-auth-close");
  const sellerContactAuthRegister = document.getElementById("seller-contact-auth-register");
  const sellerContactAuthLogin = document.getElementById("seller-contact-auth-login");
  const sellerContactAuthOrderInstead = document.getElementById("seller-contact-auth-order-instead");

  const contactProtectionModal = document.getElementById("seller-contact-protection-modal");
  const contactProtectionClose = document.getElementById("contact-protection-close");
  const contactProtectionOrderNow = document.getElementById("contact-protection-order-now");
  const contactProtectionProceed = document.getElementById("contact-protection-proceed");
  const contactProtectionProceedLabel = document.getElementById("contact-protection-proceed-label");
  const postContactOrderReminder = document.getElementById("post-contact-order-reminder");
  const postContactOrderCta = document.getElementById("post-contact-order-cta");
  const postContactOrderClose = document.getElementById("post-contact-order-close");
  const phoneToastOrderBtn = document.getElementById("detail-phone-toast-order-btn");

  let resolvedSellerWaUrl = "";
  let resolvedSellerTelHref = "";
  let resolvedSellerPhoneDisplay = "";
  let resolvedOrderWaUrl = "";
  let lastGuestOrderPrefill = { phone: "", name: "" };
  let pendingContactChannel = "";
  let hasSubmittedWebsiteOrder = false;

  function getContactProtectionSessionKey() {
    const listingKey = String(currentListing?.id || new URLSearchParams(window.location.search).get("id") || "default").trim();
    return `souq_contact_protection_ack:${listingKey}`;
  }

  function hasAcknowledgedContactProtection() {
    try {
      return sessionStorage.getItem(getContactProtectionSessionKey()) === "1";
    } catch {
      return false;
    }
  }

  function markContactProtectionAcknowledged() {
    try {
      sessionStorage.setItem(getContactProtectionSessionKey(), "1");
    } catch {
      // Ignore storage failures in private browsing
    }
  }

  function revealPostContactReminder() {
    if (hasSubmittedWebsiteOrder) return;
    postContactOrderReminder?.classList.remove("hidden");
  }

  function showDesktopPhoneCopyToast() {
    if (!phoneCopyToast || !phoneCopyNumberEl) return false;
    const displayPhone = String(resolvedSellerPhoneDisplay || currentListing?.sellerContact || "").trim();
    if (!displayPhone) return false;
    phoneCopyNumberEl.textContent = displayPhone;
    if (phoneCopyBtnLabel) phoneCopyBtnLabel.textContent = "نسخ الرقم";
    phoneCopyToast.classList.remove("hidden");
    return true;
  }

  function openContactProtectionModal(channel) {
    pendingContactChannel = channel;
    const fallbackUrl = buildSellerContactAuthUrl("register");
    if (contactProtectionProceed) {
      if (channel === "whatsapp") {
        contactProtectionProceed.href = resolvedSellerWaUrl || detailWaBtnEl?.href || fallbackUrl;
        contactProtectionProceed.target = "_blank";
        contactProtectionProceed.rel = "noopener noreferrer";
        if (contactProtectionProceedLabel) contactProtectionProceedLabel.textContent = "متابعة إلى واتساب (وسأسجل الطلب هنا)";
      } else {
        contactProtectionProceed.href = resolvedSellerTelHref || detailTelBtnEl?.href || fallbackUrl;
        contactProtectionProceed.removeAttribute("target");
        contactProtectionProceed.removeAttribute("rel");
        if (contactProtectionProceedLabel) {
          contactProtectionProceedLabel.textContent = isDesktopBrowser()
            ? "إظهار رقم التاجر (وسأسجل الطلب هنا)"
            : "متابعة للاتصال المباشر (وسأسجل الطلب هنا)";
        }
      }
    }
    if (contactProtectionModal && typeof contactProtectionModal.showModal === "function") {
      if (!contactProtectionModal.open) contactProtectionModal.showModal();
      return true;
    }
    return false;
  }

  function isUserSignedInForContact() {
    return Boolean(auth.currentUser && !auth.currentUser.isAnonymous);
  }

  function buildProductReturnPath(resumeOrder = false, listing = currentListing) {
    const productParams = new URLSearchParams(window.location.search);
    if (listing?.id) productParams.set("id", listing.id);
    if (resumeOrder) productParams.set("order", "1");
    else productParams.delete("order");
    const productQuery = productParams.toString();
    return `${window.location.pathname}${productQuery ? `?${productQuery}` : ""}${window.location.hash}`;
  }

  function syncProductLoginLinks() {
    const params = new URLSearchParams({ returnTo: buildProductReturnPath() });
    document.querySelectorAll("[data-product-login]").forEach(link => {
      link.href = `/buyer_account?${params}`;
    });
  }
  syncProductLoginLinks();

  function buildSellerContactAuthUrl(mode = "register", prefill = null, resumeOrder = false) {
    const params = new URLSearchParams();
    if (mode === "register") params.set("mode", "register");
    params.set("reason", "seller_contact");
    params.set("returnTo", buildProductReturnPath(resumeOrder));
    const phone = String(prefill?.phone || "").trim();
    const name = String(prefill?.name || "").trim();
    if (phone) params.set("phone", phone);
    if (name) params.set("name", name);
    return `/buyer_account?${params.toString()}`;
  }

  function openSellerContactAuthModal(prefill = null, resumeOrder = false) {
    const regUrl = buildSellerContactAuthUrl("register", prefill, resumeOrder);
    const loginUrl = buildSellerContactAuthUrl("login", prefill, resumeOrder);
    if (sellerContactAuthRegister) sellerContactAuthRegister.href = regUrl;
    if (sellerContactAuthLogin) sellerContactAuthLogin.href = loginUrl;
    if (sellerContactAuthModal && typeof sellerContactAuthModal.showModal === "function") {
      if (!sellerContactAuthModal.open) sellerContactAuthModal.showModal();
    } else {
      window.location.assign(regUrl);
    }
  }

  function syncSellerContactAccess() {
    const signedIn = isUserSignedInForContact();
    const fallbackAuthUrl = buildSellerContactAuthUrl("register");

    if (detailWaBtnEl) {
      if (signedIn && resolvedSellerWaUrl) {
        detailWaBtnEl.href = resolvedSellerWaUrl;
        detailWaBtnEl.target = "_blank";
        detailWaBtnEl.rel = "noopener noreferrer";
      } else {
        detailWaBtnEl.href = fallbackAuthUrl;
        detailWaBtnEl.removeAttribute("target");
        detailWaBtnEl.removeAttribute("rel");
      }
    }

    if (detailTelBtnEl) {
      if (signedIn && resolvedSellerTelHref) {
        detailTelBtnEl.href = resolvedSellerTelHref;
        detailTelBtnEl.setAttribute("data-seller-phone", resolvedSellerPhoneDisplay);
      } else {
        detailTelBtnEl.href = fallbackAuthUrl;
        detailTelBtnEl.removeAttribute("data-seller-phone");
        phoneCopyToast?.classList.add("hidden");
        if (phoneCopyNumberEl) phoneCopyNumberEl.textContent = "";
      }
    }

    const orderSuccessWaEl = document.getElementById("buyer-order-success-whatsapp");
    const orderInlineWaEl = document.getElementById("buyer-order-whatsapp-notify");
    const orderFallbackAuthUrl = buildSellerContactAuthUrl("register", lastGuestOrderPrefill);
    [orderSuccessWaEl, orderInlineWaEl].forEach(el => {
      if (!el) return;
      if (signedIn && resolvedOrderWaUrl) {
        el.href = resolvedOrderWaUrl;
        el.target = "_blank";
        el.rel = "noopener noreferrer";
      } else {
        el.href = orderFallbackAuthUrl;
        el.removeAttribute("target");
        el.removeAttribute("rel");
      }
    });
  }

  sellerContactAuthClose?.addEventListener("click", () => sellerContactAuthModal?.close());
  sellerContactAuthModal?.addEventListener("click", event => {
    if (event.target === sellerContactAuthModal) sellerContactAuthModal.close();
  });


  contactProtectionClose?.addEventListener("click", () => contactProtectionModal?.close());
  contactProtectionModal?.addEventListener("click", event => {
    if (event.target === contactProtectionModal) contactProtectionModal.close();
  });
  contactProtectionOrderNow?.addEventListener("click", () => {
    markContactProtectionAcknowledged();
    contactProtectionModal?.close();
    openOrderModal();
  });
  contactProtectionProceed?.addEventListener("click", event => {
    markContactProtectionAcknowledged();
    const channel = pendingContactChannel || "whatsapp";
    trackSellerLeadSilent(channel);
    revealPostContactReminder();
    if (channel === "phone_call" && isDesktopBrowser()) {
      event.preventDefault();
      showDesktopPhoneCopyToast();
    }
    contactProtectionModal?.close();
  });

  postContactOrderClose?.addEventListener("click", () => postContactOrderReminder?.classList.add("hidden"));
  postContactOrderCta?.addEventListener("click", () => openOrderModal());
  phoneToastOrderBtn?.addEventListener("click", () => {
    phoneCopyToast?.classList.add("hidden");
    openOrderModal();
  });

  onAuthStateChanged(auth, () => {
    syncSellerContactAccess();
  });
  syncSellerContactAccess();

  detailWaBtnEl?.addEventListener("click", event => {
    if (!isUserSignedInForContact()) {
      event.preventDefault();
      openSellerContactAuthModal();
      return;
    }
    if (!hasAcknowledgedContactProtection() && openContactProtectionModal("whatsapp")) {
      event.preventDefault();
      return;
    }
    trackSellerLeadSilent("whatsapp");
    revealPostContactReminder();
  });

  detailTelBtnEl?.addEventListener("click", event => {
    if (!isUserSignedInForContact()) {
      event.preventDefault();
      openSellerContactAuthModal();
      return;
    }
    if (!hasAcknowledgedContactProtection() && openContactProtectionModal("phone_call")) {
      event.preventDefault();
      return;
    }
    trackSellerLeadSilent("phone_call");
    revealPostContactReminder();
    if (isDesktopBrowser() && phoneCopyToast && phoneCopyNumberEl) {
      event.preventDefault();
      showDesktopPhoneCopyToast();
    }
  });

  document.getElementById("buyer-order-success-whatsapp")?.addEventListener("click", event => {
    if (!isUserSignedInForContact()) {
      event.preventDefault();
      openSellerContactAuthModal(lastGuestOrderPrefill);
    }
  });

  document.getElementById("buyer-order-whatsapp-notify")?.addEventListener("click", event => {
    if (!isUserSignedInForContact()) {
      event.preventDefault();
      openSellerContactAuthModal(lastGuestOrderPrefill);
    }
  });

  const orderContactInput = document.getElementById("buyer-order-contact");
  const orderContactError = document.getElementById("buyer-order-contact-error");
  const EGYPT_PHONE_ERROR_AR = "يرجى إدخال رقم موبايل مصري صحيح (11 رقم يبدأ بـ 010 أو 011 أو 012 أو 015).";
  const EGYPT_PHONE_ERROR_EN = "Please enter a valid 11-digit Egyptian mobile number (starting with 010, 011, 012, or 015).";

  function getEgyptPhoneErrorText() {
    return String(document.documentElement.lang || "ar").toLowerCase().startsWith("en")
      ? EGYPT_PHONE_ERROR_EN
      : EGYPT_PHONE_ERROR_AR;
  }

  function clearOrderPhoneError() {
    if (orderContactError) {
      orderContactError.textContent = "";
      orderContactError.classList.add("hidden");
    }
    if (orderContactInput) {
      orderContactInput.classList.remove("border-rose-500", "ring-1", "ring-rose-500/30");
      orderContactInput.classList.add("border-outline-variant");
      orderContactInput.removeAttribute("aria-invalid");
    }
  }

  function showOrderPhoneError(message = getEgyptPhoneErrorText()) {
    if (orderContactError) {
      orderContactError.textContent = message;
      orderContactError.classList.remove("hidden");
    }
    if (orderContactInput) {
      orderContactInput.classList.remove("border-outline-variant");
      orderContactInput.classList.add("border-rose-500", "ring-1", "ring-rose-500/30");
      orderContactInput.setAttribute("aria-invalid", "true");
    }
  }

  orderContactInput?.addEventListener("input", () => {
    const val = orderContactInput.value.trim();
    if (!val || isValidEgyptianMobilePhone(val)) {
      clearOrderPhoneError();
    }
  });

  orderContactInput?.addEventListener("blur", () => {
    const val = orderContactInput.value.trim();
    if (val && !isValidEgyptianMobilePhone(val)) {
      showOrderPhoneError();
    }
  });

  async function openOrderModal() {
    try {
      await waitForInitialAuthSession();
      const activeUser = auth.currentUser;
      if (!activeUser || activeUser.isAnonymous) {
        openSellerContactAuthModal(null, true);
        return;
      }
      let profile = null;
      try {
        profile = await getBuyerProfile(activeUser.uid);
      } catch {
        profile = null;
      }
      const loginPhone = activeUser.email?.match(/^(\d{10,11})@buyer-login\.souqalasli\.com$/)?.[1] || "";
      const autoName = String(profile?.buyerName || activeUser.displayName || "").trim();
      const autoPhone = String(profile?.phone || activeUser.phoneNumber || (loginPhone ? normalizeEgyptianPhone(loginPhone) : "")).trim();
      const nameInput = document.getElementById("buyer-order-name");
      const phoneInput = document.getElementById("buyer-order-contact");
      if (nameInput && !nameInput.value.trim() && autoName) nameInput.value = autoName;
      if (phoneInput && !phoneInput.value.trim() && autoPhone) phoneInput.value = autoPhone;
    } catch {
      openSellerContactAuthModal(null, true);
      return;
    }

    orderMessage.classList.add("hidden");
    orderMessage.textContent = "";
    clearOrderPhoneError();
    populateOrderModalSummary(currentListing);

    if (orderModal && !orderModal.open) {
      orderModal.showModal();
    }
  }

  orderButton?.addEventListener("click", openOrderModal);

  closeOrderButton?.addEventListener("click", () => orderModal?.close());
  orderModal?.addEventListener("click", event => {
    if (event.target === orderModal) orderModal.close();
  });

  const successModal = document.getElementById("buyer-order-success-modal");
  const successModalClose = document.getElementById("buyer-order-success-close");
  const successModalDismissX = document.getElementById("buyer-order-success-dismiss-x");
  successModalClose?.addEventListener("click", () => successModal?.close());
  successModalDismissX?.addEventListener("click", () => successModal?.close());
  successModal?.addEventListener("click", event => {
    if (event.target === successModal) successModal.close();
  });

  listingChoice?.addEventListener("change", () => {
    currentListing = availableListings.find(item => item.id === listingChoice.value) || null;
    orderMessage.classList.add("hidden");
    orderMessage.textContent = "";
    if (currentListing) {
      orderQuantity.value = "1";
      populateOrderModalSummary(currentListing);
      const params = new URLSearchParams(window.location.search);
      params.set("id", currentListing.id);
      window.history.replaceState({}, "", `${window.location.pathname}?${params}`);
      syncProductLoginLinks();
    }
  });

  let availableListings = [];

  orderForm?.addEventListener("submit", async event => {
    event.preventDefault();
    const submitButton = document.getElementById("buyer-order-submit");
    if (!currentListing && listingChoiceWrap && !listingChoiceWrap.classList.contains("hidden") && !listingChoice?.value) {
      orderMessage.textContent = "اختر إعلان البائع المطابق للقطعة من القائمة قبل إرسال الطلب.";
      orderMessage.className = "text-sm font-bold text-error";
      listingChoice.focus();
      return;
    }

    const buyerName = document.getElementById("buyer-order-name")?.value.trim() || "";
    const buyerContact = document.getElementById("buyer-order-contact")?.value.trim() || "";
    const governorate = orderGovernorateSelect?.value.trim() || "";
    const addressNotes = orderAddressNotesInput?.value.trim() || "";
    const selectedOrderEngineCC = String(orderEngineCCSelect?.value || "").trim();
    const normalizedOrderEngineCC = selectedOrderEngineCC && selectedOrderEngineCC !== ENGINE_CC_SHOW_ALL_SENTINEL
      ? normalizeEngineCC(selectedOrderEngineCC)
      : "";

    if (orderEngineCCRequired && (!normalizedOrderEngineCC || normalizedOrderEngineCC === "all")) {
      const ccErr = getOrderEngineCCErrorText();
      showOrderEngineCCError(ccErr);
      orderMessage.textContent = ccErr;
      orderMessage.className = "text-sm font-bold text-error";
      orderEngineCCSelect?.focus();
      return;
    }
    clearOrderEngineCCError();

    if (buyerName.length < 2) {
      orderMessage.textContent = "يرجى إدخال الاسم بالكامل.";
      orderMessage.className = "text-sm font-bold text-error";
      return;
    }

    if (!isValidEgyptianMobilePhone(buyerContact)) {
      const phoneErr = getEgyptPhoneErrorText();
      showOrderPhoneError(phoneErr);
      orderMessage.textContent = phoneErr;
      orderMessage.className = "text-sm font-bold text-error";
      orderContactInput?.focus();
      return;
    }
    clearOrderPhoneError();
    const normalizedPhone = normalizeEgyptianPhone(buyerContact);

    if (!governorate) {
      orderMessage.textContent = "يرجى اختيار المحافظة للشحن.";
      orderMessage.className = "text-sm font-bold text-error";
      orderGovernorateSelect?.focus();
      return;
    }

    submitButton.disabled = true;
    submitButton.textContent = "جارٍ تسجيل الطلب...";
    try {
      const loadedListing = currentListing || await listingLoadPromise;
      if (!loadedListing) {
        throw new Error(listingLoadError || "اختر إعلانًا متاحًا قبل إرسال الطلب.");
      }
      if (loadedListing.status?.toLowerCase() !== "approved" || loadedListing.isAvailable !== true) {
        throw new Error("هذه القطعة غير متاحة للطلب حاليًا.");
      }

      const listingNeedsCC = isListingEngineCCSensitive(loadedListing);
      const listingNormCC = normalizeEngineCC(loadedListing.engineCC ?? loadedListing.engine_cc ?? "");
      const effectiveOrderCC = (normalizedOrderEngineCC && normalizedOrderEngineCC !== "all")
        ? normalizedOrderEngineCC
        : (listingNormCC && listingNormCC !== "all" ? listingNormCC : "");
      if (listingNeedsCC && !effectiveOrderCC) {
        syncOrderEngineCCField(loadedListing, { preserveSelected: false });
        const ccErr = getOrderEngineCCErrorText();
        showOrderEngineCCError(ccErr);
        orderEngineCCSelect?.focus();
        throw new Error(ccErr);
      }

      let accessToken = null;
      try {
        accessToken = await getAccessToken();
      } catch {
        accessToken = null;
      }

      const headers = { "Content-Type": "application/json" };
      if (accessToken) {
        headers.Authorization = `Bearer ${accessToken}`;
      }

      const response = await fetch(apiUrl("/api/orders/request"), {
        method: "POST",
        headers,
        body: JSON.stringify({
          listingId: loadedListing.id,
          buyerName,
          buyerPhone: normalizedPhone,
          governorate,
          addressNotes,
          quantity: Number(orderQuantity?.value || 1) || 1,
          ...(effectiveOrderCC ? { engineCC: effectiveOrderCC } : {})
        })
      });

      const responseData = await response.json().catch(() => ({}));
      if (!response.ok || !responseData?.order) {
        throw new Error(responseData?.error || "تعذر تسجيل طلب الشراء حاليًا.");
      }

      const createdOrder = responseData.order;
      const sellerPhone = loadedListing.sellerContact || createdOrder.sellerPhone || "";
      const waUrl = responseData.sellerWhatsAppUrl || buildSellerWhatsAppNotificationUrl({
        order: createdOrder,
        sellerPhone,
        quoteUrl: responseData.sellerQuoteUrl || "",
        language: document.documentElement.lang || "ar"
      });

      orderForm.reset();
      if (orderQuantity) orderQuantity.value = "1";
      hasSubmittedWebsiteOrder = true;
      postContactOrderReminder?.classList.add("hidden");
      orderModal.close();

      const successPanel = document.getElementById("buyer-order-success-panel");
      const successModalNumber = document.getElementById("buyer-order-success-modal-number");
      const successModalNumberWrap = document.getElementById("buyer-order-success-modal-number-wrap");
      const successModalWhatsApp = document.getElementById("buyer-order-success-whatsapp");
      const successGuestHint = document.getElementById("buyer-order-success-guest-hint");
      const successAuthActions = document.getElementById("buyer-order-success-auth-actions");
      const successGuestActions = document.getElementById("buyer-order-success-guest-actions");
      const successSignupLink = document.getElementById("buyer-order-success-signup");
      const successGuestTrackLink = document.getElementById("buyer-order-success-guest-track");
      const orderNum = createdOrder.orderNumber;
      const isSignedInOrder = Boolean(accessToken || isUserSignedInForContact());

      resolvedOrderWaUrl = waUrl || "";
      lastGuestOrderPrefill = { phone: normalizedPhone, name: buyerName };

      if (successModalNumber && orderNum) {
        successModalNumber.textContent = orderNum;
        if (successModalNumberWrap) successModalNumberWrap.classList.remove("hidden");
      } else if (successModalNumberWrap) {
        successModalNumberWrap.classList.add("hidden");
      }

      if (successGuestHint) {
        successGuestHint.classList.toggle("hidden", isSignedInOrder);
      }

      if (successAuthActions && successGuestActions) {
        successAuthActions.classList.toggle("hidden", !isSignedInOrder);
        successGuestActions.classList.toggle("hidden", isSignedInOrder);
      }

      if (!isSignedInOrder) {
        const signupParams = new URLSearchParams({ mode: "register" });
        signupParams.set("returnTo", buildProductReturnPath(false, loadedListing));
        if (normalizedPhone) signupParams.set("phone", normalizedPhone);
        if (buyerName) signupParams.set("name", buyerName);
        if (successSignupLink) {
          successSignupLink.href = `/buyer_account?${signupParams.toString()}#orders`;
        }
        const trackParams = new URLSearchParams();
        if (normalizedPhone) trackParams.set("phone", normalizedPhone);
        if (successGuestTrackLink) {
          const trackQuery = trackParams.toString();
          successGuestTrackLink.href = trackQuery ? `/buyer_account?${trackQuery}#orders` : "/buyer_account#orders";
        }
      }

      const isDirectCheckout = Boolean(createdOrder.directCheckout || responseData.proofUrl);
      const directPayUrl = responseData.proofUrl || (createdOrder.id ? `/order_proof?orderId=${encodeURIComponent(createdOrder.id)}` : "/buyer_account#orders");
      if (isDirectCheckout) {
        window.location.assign(directPayUrl);
        return;
      }

      const waNotification = responseData.whatsappNotification || null;
      const waAutoSent = Boolean(waNotification?.sent);
      const successModalMsg = document.getElementById("buyer-order-success-modal-message");
      const successProofHint = document.getElementById("buyer-order-success-proof-hint");
      const successTrackBtn = document.getElementById("buyer-order-success-track");
      const successModalWaLabel = successModalWhatsApp?.querySelector("span");
      const successInlineWaBtn = document.getElementById("buyer-order-whatsapp-notify");
      const successInlineWaLabel = successInlineWaBtn?.querySelector("span:last-child");

      if (successModalMsg) {
        if (isDirectCheckout) {
          successModalMsg.textContent = "تم تأكيد طلبك تلقائيًا (قطعة جديدة / استهلاكية) بدون انتظار موافقة التاجر.";
        } else if (waAutoSent) {
          successModalMsg.textContent = "تم إرسال إشعار واتساب تلقائيًا للتاجر برقم الطلب ورابط التسعير والتصوير الفوري (بدون تسجيل دخول).";
        } else {
          successModalMsg.textContent = "تم حفظ طلبك بنجاح — اضغط «إرسال الطلب للتاجر عبر واتساب» أدناه ليصله رابط تسعير وتصوير القطعة فورًا (بدون تسجيل دخول).";
        }
      }
      if (successProofHint) {
        successProofHint.textContent = isDirectCheckout
          ? "يمكنك الدفع مباشرة الآن، وسيضيف التاجر رقم الشحنة فور تسليمها لشركة الشحن (ويمكنك طلب صور إضافية من التاجر إذا احتجت)."
          : "سيصلك رابط معاينة صور وفيديو القطعة الفعلية والسعر النهائي قبل الشحن للموافقة عليها — بدون دفع مقدم.";
      }
      if (successTrackBtn) {
        successTrackBtn.href = isDirectCheckout ? directPayUrl : "/buyer_account#orders";
        successTrackBtn.textContent = isDirectCheckout ? "ادفع الآن" : "متابعة طلباتي";
      }

      if (successModalWaLabel) {
        successModalWaLabel.textContent = waAutoSent
          ? "فتح محادثة واتساب مع التاجر"
          : "إرسال الطلب للتاجر عبر واتساب (رابط تسعير وتصوير فوري)";
      }
      if (successInlineWaLabel) {
        successInlineWaLabel.textContent = waAutoSent
          ? "فتح محادثة واتساب مع التاجر"
          : "إخطار التاجر عبر واتساب بوصول الطلب فوراً";
      }

      if (successModalWhatsApp) {
        if (waUrl && !isDirectCheckout) {
          successModalWhatsApp.classList.remove("hidden");
        } else {
          successModalWhatsApp.classList.add("hidden");
        }
      }

      if (successPanel) {
        successPanel.classList.toggle("hidden", !(waUrl && !isDirectCheckout));
      }

      syncSellerContactAccess();

      if (successModal && typeof successModal.showModal === "function") {
        successModal.showModal();
      } else {
        showAvailabilityMessage(orderNum
          ? (isDirectCheckout ? `تم تأكيد طلبك برقم ${orderNum} وهو جاهز للدفع المباشر.` : `تم تسجيل طلبك برقم ${orderNum}. سيتواصل معك فريق المنصة والتاجر لتأكيد التوفر وتنسيق الشحن.`)
          : "تم تسجيل طلبك بنجاح.");
      }

      const successText = document.getElementById("buyer-order-success-text");
      if (successText && orderNum) {
        if (isDirectCheckout) {
          successText.innerHTML = `تم تأكيد طلبك برقم <strong class="font-mono font-bold" dir="ltr">${escapeHtml(orderNum)}</strong> وهو جاهز للدفع المباشر.`;
        } else if (waAutoSent) {
          successText.innerHTML = `تم تسجيل طلبك برقم <strong class="font-mono font-bold" dir="ltr">${escapeHtml(orderNum)}</strong> وإرسال رابط التسعير والتصوير تلقائيًا للتاجر عبر واتساب.`;
        } else {
          successText.innerHTML = `تم تسجيل طلبك برقم <strong class="font-mono font-bold" dir="ltr">${escapeHtml(orderNum)}</strong>. أرسل رابط الطلب للتاجر عبر واتساب لتسعير وتصوير القطعة فورًا.`;
        }
      }
      availabilityMessage?.classList.remove("text-error");
      availabilityMessage?.classList.add("text-emerald-700");
    } catch (error) {
      console.error("Failed to submit buyer order:", error);
      orderMessage.textContent = `تعذر تسجيل الطلب: ${error.message}`;
      orderMessage.className = "text-sm font-bold text-error";
    } finally {
      submitButton.disabled = false;
      submitButton.textContent = "تأكيد طلب الشراء";
    }
  });

  async function loadDetail() {
    const params = new URLSearchParams(window.location.search);
    let id = params.get("id") || params.get("listingId") || params.get("productId") || params.get("partId");
    if (!id) {
      try {
        const title = document.getElementById("detail-title")?.textContent.trim() || "";
        const normalize = value => String(value || "").toLowerCase()
          .normalize("NFKD")
          .replace(/[\u064B-\u065F\u0670]/g, "")
          .replace(/[^\p{L}\p{N}\s]/gu, " ")
          .replace(/\s+/g, " ")
          .trim();
        const normalizeVehicle = value => String(value || "").toLowerCase()
          .normalize("NFKD")
          .replace(/[\u064B-\u065F\u0670]/g, "")
          .replace(/[^\p{L}\p{N}\s]/gu, " ")
          .replace(/\s+/g, " ")
          .trim();
        const vehicle = normalizeVehicle(document.getElementById("detail-car-badge")?.textContent || "");
        const titleTokens = normalize(title).split(" ").filter(token => token.length > 2);
        availableListings = (await fetchApprovedListings())
          .filter(item => !item.isDemoListing && item.status?.toLowerCase() === "approved" && item.isAvailable === true && getAvailableListingQuantity(item) > 0);
        const candidates = availableListings
          .map(item => {
            const listingTokens = new Set(normalize(`${item.partName || ""}`).split(" "));
            const make = normalizeVehicle(item.make);
            const model = normalizeVehicle(item.model);
            const titleScore = titleTokens.length
              ? titleTokens.filter(token => listingTokens.has(token)).length / Math.min(titleTokens.length, listingTokens.size || 1)
              : 0;
            const vehicleMatches = [make, model].filter(Boolean).some(value => vehicle.includes(value));
            return { item, score: titleScore, vehicleMatches };
          })
          .filter(candidate => candidate.vehicleMatches && candidate.score > 0)
          .sort((a, b) => b.score - a.score);
        const bestCandidates = candidates.filter(candidate => candidate.score === candidates[0]?.score);
        if (bestCandidates.length === 1 && candidates[0].score >= 0.2) {
          id = candidates[0].item.id;
        } else if (availableListings.length > 0) {
          const options = bestCandidates.length > 0 ? bestCandidates.map(candidate => candidate.item) : availableListings;
          listingChoice.innerHTML = `<option value="">اختر إعلانًا معتمدًا ومتاحًا</option>${options.map(item => `<option value="${escapeHtml(item.id)}">${escapeHtml(`${item.partName} — ${formatVehicleDisplay({ make: item.make, model: item.model, year: item.year })} — ${Number(item.price || 0).toLocaleString()} ج.م`)}</option>`).join("")}`;
          listingChoiceWrap.classList.remove("hidden");
          listingLoadError = "";
        } else {
          listingLoadError = "لا توجد إعلانات بائعين معتمدة ومتاحة للطلب حاليًا.";
        }
        if (id) {
          params.set("id", id);
          window.history.replaceState({}, "", `${window.location.pathname}?${params}`);
        }
      } catch (error) {
        console.error("Could not match product detail to a listing:", error);
        listingLoadError = `تعذر العثور على الإعلان المرتبط بهذه القطعة: ${error.message || "خطأ غير معروف"}`;
        showAvailabilityMessage(listingLoadError);
        return null;
      }
    }
    if (!id) {
      if (listingLoadError) showAvailabilityMessage(listingLoadError);
      return null;
    }

    try {
      const item = await fetchListingById(id);
      if (!item) {
        listingLoadError = "لم يتم العثور على هذه القطعة أو لم تعد متاحة.";
        showAvailabilityMessage(listingLoadError);
        return null;
      }
      if (!item.isDemoListing && item.sellerIsVerified !== true) {
        const viewer = auth.currentUser || await waitForInitialAuthSession().catch(() => null);
        const isOwner = Boolean(viewer && !viewer.isAnonymous && viewer.uid === item.sellerId);
        const isAdminViewer = Boolean(viewer && !viewer.isAnonymous && await checkIsAdmin(viewer).catch(() => false));
        if (!isOwner && !isAdminViewer) {
          listingLoadError = "لم يتم العثور على هذه القطعة أو لم تعد متاحة.";
          showAvailabilityMessage(listingLoadError);
          return null;
        }
      }
      currentListing = item;
      listingLoadError = "";
      void recordListingView(item).catch(() => {});
      mountCart();
      mountFavouriteSellers();
      // Trade price for workshop/trader accounts only (RLS-gated fetch).
      try {
        const profile = auth.currentUser && !auth.currentUser.isAnonymous
          ? await getBuyerProfile().catch(() => null) : null;
        if (profile && (profile.accountType === "workshop" || profile.accountType === "trader")) {
          const [withTrade] = await attachTradePrices([item]);
          if (withTrade?.tradePrice > 0) {
            item.tradePrice = withTrade.tradePrice;
            const tradeEl = document.getElementById("detail-trade-price");
            if (tradeEl) {
              tradeEl.textContent = `سعر الورشة: ${Number(item.tradePrice).toLocaleString()} جنيه`;
              tradeEl.classList.remove("hidden");
            }
          }
        }
      } catch { /* retail view */ }
      const cartBtn = document.getElementById("detail-add-to-cart");
      if (cartBtn) {
        cartBtn.dataset.id = item.id;
        cartBtn.dataset.sellerId = item.sellerId || "";
        cartBtn.dataset.sellerName = item.sellerName || "";
        cartBtn.dataset.partName = item.partName || "";
        const cartPrice = Number(item.tradePrice) > 0 ? Number(item.tradePrice) : Number(item.price);
        cartBtn.dataset.price = cartPrice > 0 ? String(cartPrice) : "";
        cartBtn.dataset.priceType = Number(item.tradePrice) > 0 ? "trade" : "retail";
        cartBtn.dataset.photoUrl = getRealProductPhotos(item)[0] || "";
        cartBtn.dataset.make = item.make || "";
        cartBtn.dataset.model = item.model || "";
        cartBtn.dataset.category = item.category || "";
        cartBtn.dataset.subcategory = item.subcategory || "";
        cartBtn.dataset.listingEngineCc = item.engineCC || item.engine_cc || "";
        cartBtn.classList.remove("hidden");
        cartBtn.classList.add("flex");
      }
      const favSlot = document.getElementById("detail-favourite-seller-slot");
      if (favSlot && item.sellerId) {
        favSlot.innerHTML = favouriteSellerButtonHtml({
          sellerId: item.sellerId,
          storeName: item.sellerName || "",
          governorate: item.sellerGovernorate || "",
          area: item.sellerArea || "",
          isVerified: Boolean(item.sellerIsVerified)
        });
        mountFavouriteSellers();
      }

      document.title = (item.partName || "قطعة غيار") + " | سوق الأصلي";

      const titleEl = document.getElementById("detail-title");
      if (titleEl) titleEl.textContent = item.partName || "";

      const breadcrumbEl = document.getElementById("detail-breadcrumb-title");
      if (breadcrumbEl && item.partName) breadcrumbEl.textContent = item.partName;

      const carEl = document.getElementById("detail-car-badge");
      if (carEl) {
        carEl.setAttribute("data-preserve-language", "");
        carEl.textContent = formatVehicleDisplay({ make: item.make, model: item.model, year: item.year });
        carEl.classList.toggle("hidden", !carEl.textContent);
      }


      const cleanFitmentEvidence = String(item.fitmentEvidence || "").trim() === "مفحوص على جهاز الاختبار الفني قبل التسليم"
        ? ""
        : String(item.fitmentEvidence || "").trim();
      const descEl = document.getElementById("detail-description");
      if (descEl) descEl.textContent = cleanFitmentEvidence || "";

      const priceEl = document.getElementById("detail-price");
      const currencyEl = document.getElementById("detail-price-currency");
      if (priceEl) {
        if (Number(item.price) > 0) {
          priceEl.textContent = Number(item.price).toLocaleString();
          if (currencyEl) currencyEl.classList.remove("hidden");
        } else {
          // No price set: the buyer should contact the seller for a quote
          priceEl.textContent = "تواصل مع التاجر لمعرفة السعر";
          if (currencyEl) currencyEl.classList.add("hidden");
        }
      }

      const isDirectListing = (() => {
        if (!(Number(item.price || 0) > 0)) return false;
        const { partType } = parsePartCondition(item);
        if (partType === "new") return true;
        if (Boolean(item.isConsumable ?? item.is_consumable)) return true;
        return isConsumablePart(item.partName ?? item.part_name ?? "", item.category ?? "");
      })();
      const ctaLabelEl = orderButton?.querySelector("[data-cta-label]");
      const ctaHelperEl = document.getElementById("request-order-helper");
      const modalSubmitBtn = document.getElementById("buyer-order-submit");
      if (isDirectListing) {
        if (ctaLabelEl) ctaLabelEl.textContent = document.documentElement.lang === "en" ? "Order Request" : "طلب شراء";
        if (ctaHelperEl) ctaHelperEl.textContent = "اطلب القطعة وأكمل الدفع مباشرة بدون انتظار تأكيد التاجر";
        if (modalSubmitBtn) modalSubmitBtn.textContent = "متابعة للدفع";
      } else {
        if (ctaLabelEl) ctaLabelEl.textContent = "اطلب صور/فيديو وتأكيد الطلب";
        if (ctaHelperEl) ctaHelperEl.textContent = "عاين صور وفيديو القطعة الفعلية من التاجر أولاً، ثم أكّد طلبك قبل الشحن";
        if (modalSubmitBtn) modalSubmitBtn.textContent = "تأكيد طلب الشراء";
      }

      const availableQuantity = getAvailableListingQuantity(item);
      const canOrder = (item.isDemoListing === true || item.sellerIsVerified === true)
        && item.status?.toLowerCase() === "approved"
        && item.isAvailable === true
        && availableQuantity > 0;
      if (!canOrder) {
        showAvailabilityMessage(
          (!item.isDemoListing && item.sellerIsVerified !== true)
            ? "هذا التاجر لم يتم توثيقه بعد، لذلك لا تظهر القطعة للمشترين على السوق حتى يتم التوثيق من الإدارة."
            : item.status?.toLowerCase() !== "approved"
              ? "هذا الإعلان لم يعتمد بعد، لذلك لا يمكن إرسال طلب شراء."
              : "هذه القطعة غير متاحة للطلب حاليًا."
        );
      }
      const mainImg = document.getElementById("detail-main-img");
      const thumbsRow = document.getElementById("detail-thumbnails-row");
      const realPhotos = getRealProductPhotos(item);
      const partPlaceholder = getPartPlaceholderUrl(item);
      const resolvedMainPhoto = resolveProductThumbnail(item);
      if (mainImg) {
        mainImg.onerror = () => {
          mainImg.onerror = null;
          mainImg.src = partPlaceholder;
        };
        mainImg.src = resolvedMainPhoto;
        mainImg.alt = item.partName || "صورة القطعة";
        if (isPartPlaceholderUrl(resolvedMainPhoto)) {
          mainImg.classList.remove("p-4");
          mainImg.classList.add("p-0");
        } else {
          mainImg.classList.remove("p-0");
          mainImg.classList.add("p-4");
        }
      }
      if (thumbsRow) {
        if (realPhotos.length > 1) {
          thumbsRow.classList.remove("hidden");
          thumbsRow.innerHTML = realPhotos.slice(0, 5).map((photoUrl, idx) => `
            <button type="button" data-gallery-photo="${escapeHtml(photoUrl)}" class="${idx === 0 ? "border-2 border-secondary" : "border border-outline-variant hover:border-secondary"} rounded-lg p-1 bg-surface-container-lowest cursor-pointer transition-colors">
              <img alt="${escapeHtml(item.partName || "صورة القطعة")}" width="120" height="120" loading="lazy" decoding="async" class="aspect-square w-full object-cover rounded" src="${escapeHtml(photoUrl)}" onerror="this.onerror=null;this.src='${escapeHtml(partPlaceholder)}';">
            </button>
          `).join("");
          thumbsRow.querySelectorAll("[data-gallery-photo]").forEach(btn => {
            btn.addEventListener("click", () => {
              const targetUrl = btn.getAttribute("data-gallery-photo");
              if (mainImg && targetUrl) mainImg.src = targetUrl;
              thumbsRow.querySelectorAll("[data-gallery-photo]").forEach(el => {
                el.classList.remove("border-2", "border-secondary");
                el.classList.add("border", "border-outline-variant");
              });
              btn.classList.remove("border", "border-outline-variant");
              btn.classList.add("border-2", "border-secondary");
            });
          });
        } else {
          thumbsRow.classList.add("hidden");
        }
      }

      const shippingVideoBtn = document.getElementById("detail-shipping-video-btn");
      const shippingVideoLabel = document.getElementById("detail-shipping-video-label");
      const shippingVideoModal = document.getElementById("detail-shipping-video-modal");
      const shippingVideoPlayer = document.getElementById("detail-shipping-video-player");
      const shippingVideoClose = document.getElementById("detail-shipping-video-close");
      const capturedVideo = resolveShippingVideo(item);
      if (shippingVideoBtn) {
        if (capturedVideo) {
          if (shippingVideoLabel) {
            shippingVideoLabel.textContent = capturedVideo.duration
              ? `تشغيل فيديو فحص القطعة قبل الشحن (${capturedVideo.duration})`
              : "تشغيل فيديو فحص القطعة قبل الشحن";
          }
          shippingVideoBtn.classList.remove("hidden");
          shippingVideoBtn.classList.add("flex");
          shippingVideoBtn.onclick = () => {
            if (shippingVideoPlayer && shippingVideoModal) {
              shippingVideoPlayer.src = capturedVideo.url;
              if (!shippingVideoModal.open) shippingVideoModal.showModal();
              shippingVideoPlayer.play().catch(() => {});
            }
          };
        } else {
          shippingVideoBtn.classList.add("hidden");
          shippingVideoBtn.classList.remove("flex");
          shippingVideoBtn.onclick = null;
        }
      }
      if (shippingVideoClose && shippingVideoModal && !shippingVideoModal.dataset.boundClose) {
        shippingVideoModal.dataset.boundClose = "1";
        const closeVideoModal = () => {
          if (shippingVideoPlayer) {
            shippingVideoPlayer.pause();
            shippingVideoPlayer.removeAttribute("src");
            shippingVideoPlayer.load();
          }
          if (shippingVideoModal.open) shippingVideoModal.close();
        };
        shippingVideoClose.addEventListener("click", closeVideoModal);
        shippingVideoModal.addEventListener("close", () => {
          if (shippingVideoPlayer) shippingVideoPlayer.pause();
        });
        shippingVideoModal.addEventListener("click", (event) => {
          if (event.target === shippingVideoModal) closeVideoModal();
        });
      }

      const sellerEl = document.getElementById("detail-seller-name");
      const hasValidSellerUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(item.sellerId || "").trim());
      const sellerProfileHref = hasValidSellerUuid ? `/seller_profile?id=${encodeURIComponent(item.sellerId)}` : "";
      if (sellerEl && item.sellerName) {
        if (sellerProfileHref) {
          sellerEl.innerHTML = `<a href="${sellerProfileHref}" class="hover:underline" data-preserve-language>${escapeHtml(item.sellerName)}</a>`;
        } else {
          sellerEl.textContent = item.sellerName;
        }
      }
      const sellerProfileCta = document.getElementById("detail-seller-profile-cta");
      if (sellerProfileCta) {
        if (sellerProfileHref) {
          sellerProfileCta.href = sellerProfileHref;
          sellerProfileCta.classList.remove("hidden");
          sellerProfileCta.classList.add("inline-flex");
        } else {
          sellerProfileCta.classList.add("hidden");
          sellerProfileCta.classList.remove("inline-flex");
        }
      }

      const verifiedBadgeEl = document.getElementById("detail-seller-verified-badge");
      const verifiedNoteEl = document.getElementById("detail-seller-verified-note");
      const isSellerVerified = Boolean(item.sellerIsVerified);
      if (verifiedBadgeEl) {
        verifiedBadgeEl.classList.toggle("hidden", !isSellerVerified);
        verifiedBadgeEl.classList.toggle("inline-flex", isSellerVerified);
      }
      if (verifiedNoteEl) {
        verifiedNoteEl.textContent = isSellerVerified
          ? "تاجر موثق ومعتمد من إدارة سوق الأصلي"
          : "تاجر قطع غيار مسجل على سوق الأصلي";
      }

      const locEl = document.getElementById("detail-seller-location");
      if (locEl && item.sellerLocation) locEl.textContent = item.sellerLocation;

      const renderSellerSpecialties = () => {
        const wrapEl = document.getElementById("detail-seller-specialties-wrap");
        const listEl = document.getElementById("detail-seller-specialties-list");
        const labelEl = document.getElementById("detail-seller-specialties-label");
        if (!wrapEl || !listEl) return;
        const lang = String(document.documentElement.lang || "ar").toLowerCase().startsWith("en") ? "en" : "ar";
        const entries = getSellerSpecialtyEntries({
          stockedMakes: item.sellerStockedMakes || [],
          stockedModels: item.sellerStockedModels || {}
        }, lang);
        if (entries.length === 0) {
          wrapEl.classList.add("hidden");
          listEl.innerHTML = "";
          return;
        }
        if (labelEl) {
          labelEl.textContent = lang === "en"
            ? "Stocked car makes & models:"
            : "ماركات السيارات المتوفرة لدى التاجر:";
        }
        const sep = lang === "en" ? ", " : "، ";
        listEl.innerHTML = entries.map(entry => {
          const modelsText = entry.allModels
            ? ""
            : ` (${entry.models.map(m => m.label).join(sep)})`;
          return `<span class="inline-flex items-center px-2 py-0.5 rounded bg-surface-container-lowest border border-outline-variant text-[11px] font-bold text-on-surface">${escapeHtml(entry.makeLabel + modelsText)}</span>`;
        }).join("");
        wrapEl.classList.remove("hidden");
      };
      renderSellerSpecialties();
      window.addEventListener("seller-language-changed", renderSellerSpecialties);

      // Hydrate live automatic seller rating score & Super-Admin-approved customer reviews
      const hydrateSellerReviews = async (sellerId) => {
        const scoreEl = document.getElementById("detail-seller-rating-score");
        const countEl = document.getElementById("detail-seller-rating-count");
        const reviewsSection = document.getElementById("detail-seller-reviews-section");
        const reviewsList = document.getElementById("detail-seller-reviews-list");
        const reviewsBadge = document.getElementById("detail-seller-reviews-badge");
        if (!scoreEl || !countEl) return;
        const data = await fetchSellerPublicReviews(sellerId);
        const photoResponseEl = document.getElementById("detail-seller-photo-response");
        const renderPhotoResponse = () => {
          if (!photoResponseEl) return;
          const lang = String(document.documentElement.lang || "ar").toLowerCase().startsWith("en") ? "en" : "ar";
          photoResponseEl.innerHTML = renderPhotoResponseBadge(data?.photoResponseMinutes, lang);
          photoResponseEl.classList.toggle("hidden", !photoResponseEl.innerHTML);
        };
        renderPhotoResponse();
        window.addEventListener("seller-language-changed", renderPhotoResponse);
        const count = Number(data?.summary?.count || 0);
        const average = Number(data?.summary?.average || 0);
        const isEn = String(document.documentElement.lang || "ar").toLowerCase().startsWith("en");
        if (count > 0) {
          scoreEl.textContent = average.toFixed(1);
          countEl.textContent = isEn ? `(${count} verified ratings)` : `(${count} تقييم موثق)`;
        } else {
          scoreEl.textContent = isEn ? "New" : "جديد";
          countEl.textContent = isEn ? "No ratings yet" : "لا توجد تقييمات بعد";
        }
        const approvedReviews = Array.isArray(data?.reviews) ? data.reviews : [];
        if (reviewsSection && reviewsList) {
          if (approvedReviews.length > 0) {
            if (reviewsBadge) {
              reviewsBadge.textContent = isEn
                ? `${approvedReviews.length} published`
                : `${approvedReviews.length} مراجعة معتمدة`;
            }
            reviewsList.innerHTML = approvedReviews.map(rev => {
              const dateLabel = rev.createdAt
                ? new Date(rev.createdAt).toLocaleDateString(isEn ? "en-GB" : "ar-EG", { year: "numeric", month: "short", day: "numeric" })
                : "";
              return `<article class="rounded-lg border border-outline-variant/80 bg-surface-container-low/70 p-3 space-y-1.5">
                <div class="flex items-center justify-between gap-2 flex-wrap">
                  <div class="flex items-center gap-1.5 min-w-0">
                    <strong class="text-xs font-extrabold text-on-surface truncate" data-preserve-language>${escapeHtml(rev.buyerName)}</strong>
                    ${rev.partName ? `<span class="text-[11px] text-outline truncate" data-preserve-language>· ${escapeHtml(rev.partName)}</span>` : ""}
                  </div>
                  <div class="inline-flex items-center gap-1 shrink-0">
                    ${renderStarsHtml(rev.rating, { sizeClass: "text-[14px]" })}
                    <span class="text-[11px] font-bold text-on-surface tabular-nums" dir="ltr">${escapeHtml(rev.rating)}/5</span>
                  </div>
                </div>
                <p class="text-xs leading-relaxed text-on-surface-variant whitespace-pre-line" data-preserve-language>${escapeHtml(rev.reviewText)}</p>
                ${dateLabel ? `<span class="block text-[10px] text-outline">${escapeHtml(dateLabel)}</span>` : ""}
              </article>`;
            }).join("");
            reviewsSection.classList.remove("hidden");
          } else {
            reviewsList.innerHTML = "";
            reviewsSection.classList.add("hidden");
          }
        }
      };
      hydrateSellerReviews(item.sellerId);

      // Contact setup (requires sign-in/registration to access seller WhatsApp or direct phone call)
      const carDetails = formatVehicleDisplay({ make: item.make, model: item.model, year: item.year, lang: "ar" });
      const waMessageText = buildMarketplaceWhatsAppLeadMessage({
        partTitle: item.partName || "",
        carFitment: carDetails,
        engineCC: item.engineCC || item.engine_cc || "",
        price: item.price
      });
      const displayTel = String(item.sellerContact || "").trim();
      resolvedSellerWaUrl = buildWhatsAppChatUrl(displayTel, waMessageText) || "";
      resolvedSellerTelHref = displayTel ? sanitizeTelHref(displayTel, "") : "";
      resolvedSellerPhoneDisplay = displayTel;
      syncSellerContactAccess();

      populateOrderModalSummary(item);

      // Dynamic seller-backed warranty banner title & part type/condition badge
      const updateWarrantyAndCondition = () => {
        const lang = String(document.documentElement.lang || "ar").toLowerCase().startsWith("en") ? "en" : "ar";
        const bannerTitleEl = document.getElementById("detail-warranty-banner-title");
        if (bannerTitleEl) {
          bannerTitleEl.textContent = lang === "en"
            ? `Full Replacement & Refund Seller Warranty (${formatWarrantyDaysPhrase(item.warrantyDays, "en")})`
            : `ضمان استبدال واسترجاع كامل لمدة ${formatWarrantyDaysPhrase(item.warrantyDays, "ar")} بالفاتورة`;
        }
        const condBadgeEl = document.getElementById("detail-condition-badge");
        if (condBadgeEl) {
          const badge = formatPartConditionBadge(item, lang);
          condBadgeEl.className = `inline-flex items-center gap-1 border px-2.5 py-0.5 rounded text-xs font-bold ${badge.badgeClass}`;
          condBadgeEl.innerHTML = `<span class="material-symbols-outlined text-[14px]">${escapeHtml(badge.icon)}</span><span>${escapeHtml(badge.detailLabel)}</span>`;
        }
        const resolvedTax = resolveLegacyCategoryAndPart(item.category, item.subcategory, item.position);
        const catRec = resolvedTax.category ? getCategoryRecord(resolvedTax.category) : null;
        const mainCatText = resolvedTax.category
          ? (lang === "en" ? (catRec?.name_en || resolvedTax.category) : resolvedTax.category)
          : "";
        const catBadgeEl = document.getElementById("detail-category-badge");
        if (catBadgeEl) {
          if (mainCatText) {
            catBadgeEl.textContent = mainCatText;
            catBadgeEl.setAttribute("data-preserve-language", "");
            catBadgeEl.classList.remove("hidden");
          } else {
            catBadgeEl.classList.add("hidden");
          }
        }
        const breadcrumbCatEl = document.getElementById("detail-breadcrumb-category");
        if (breadcrumbCatEl && resolvedTax.category) {
          breadcrumbCatEl.textContent = mainCatText;
          breadcrumbCatEl.setAttribute("href", `/listing_page?category=${encodeURIComponent(resolvedTax.category)}`);
        }
        const engineCCBadgeEl = document.getElementById("detail-engine-cc-badge");
        if (engineCCBadgeEl) {
          const normCC = normalizeEngineCC(item.engineCC ?? item.engine_cc ?? "");
          if (normCC && normCC !== "all") {
            engineCCBadgeEl.className = "inline-flex items-center gap-1 px-2.5 py-0.5 rounded text-xs font-bold font-mono bg-slate-100 text-[#0F172A] border border-slate-200";
            engineCCBadgeEl.setAttribute("dir", "ltr");
            engineCCBadgeEl.setAttribute("data-preserve-language", "");
            engineCCBadgeEl.textContent = formatEngineCCLabel(normCC, lang, { compact: true });
          } else if (normCC === "all") {
            engineCCBadgeEl.className = "inline-flex items-center gap-1 px-2.5 py-0.5 rounded text-xs font-semibold bg-emerald-50/80 text-emerald-800 border border-emerald-200/80";
            engineCCBadgeEl.removeAttribute("dir");
            engineCCBadgeEl.setAttribute("data-preserve-language", "");
            engineCCBadgeEl.textContent = lang === "en" ? "Compatible with all engines" : "متوافق مع جميع المحركات";
          } else {
            engineCCBadgeEl.classList.add("hidden");
          }
        }
        const partPosText = resolvedTax.subcategory
          ? formatPartWithPosition(resolvedTax.subcategory, resolvedTax.position, lang)
          : "";
        const partPosBadgeEl = document.getElementById("detail-part-position-badge");
        if (partPosBadgeEl) {
          if (partPosText) {
            partPosBadgeEl.textContent = partPosText;
            partPosBadgeEl.setAttribute("data-preserve-language", "");
            partPosBadgeEl.classList.remove("hidden");
          } else {
            partPosBadgeEl.classList.add("hidden");
          }
        }
      };
      updateWarrantyAndCondition();
      window.addEventListener("seller-language-changed", updateWarrantyAndCondition);

      // Dynamically sync SEO meta tags, canonical URL, and Product Schema.org JSON-LD
      const partTitle = item.partName || "قطعة غيار أصلية";
      const vehicleLabel = formatVehicleDisplay({ make: item.make, model: item.model, year: item.year });
      const dynamicWarrantyText = formatWarrantyLabel(item.warrantyDays, "ar");
      const fullSeoTitle = `${partTitle}${vehicleLabel ? " - " + vehicleLabel : ""} | سوق الأصلي`;
      const fullSeoDesc = `${partTitle}${vehicleLabel ? " متوافق مع " + vehicleLabel : ""} — ${cleanFitmentEvidence || `قطعة غيار أصلية مع ${dynamicWarrantyText} من تجار سوق الأصلي المعتمدين.`}`.slice(0, 160);
      const canonicalHref = `${window.location.origin}/product_info_page?id=${encodeURIComponent(item.id)}`;
      updateWhatsAppShareLink(
        `${partTitle}${vehicleLabel ? " — " + vehicleLabel : ""}${Number(item.price) > 0 ? ` بسعر ${Number(item.price).toLocaleString("en-US")} جنيه` : ""} | سوق الأصلي\n${canonicalHref}`
      );
      const canonicalEl = document.querySelector('link[rel="canonical"]');
      if (canonicalEl) canonicalEl.setAttribute("href", canonicalHref);
      const descMeta = document.querySelector('meta[name="description"]');
      if (descMeta) descMeta.setAttribute("content", fullSeoDesc);
      const ogTitle = document.querySelector('meta[property="og:title"]');
      if (ogTitle) ogTitle.setAttribute("content", fullSeoTitle);
      const ogDesc = document.querySelector('meta[property="og:description"]');
      if (ogDesc) ogDesc.setAttribute("content", fullSeoDesc);
      const ogImage = document.querySelector('meta[property="og:image"]');
      const primaryPhoto = item.photoUrls?.[0] ? sanitizeImageUrl(item.photoUrls[0], "") : "";
      if (ogImage && primaryPhoto) ogImage.setAttribute("content", primaryPhoto);
      const jsonLdEl = document.getElementById("product-jsonld");
      if (jsonLdEl) {
        const parsedConditionForSeo = formatPartConditionBadge(item, "ar");
        const offerObj = {
          "@type": "Offer",
          url: canonicalHref,
          priceCurrency: "EGP",
          availability: canOrder ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
          itemCondition: parsedConditionForSeo.partType === "new" ? "https://schema.org/NewCondition" : "https://schema.org/UsedCondition",
          seller: { "@type": "Organization", name: item.sellerName || "سوق الأصلي" }
        };
        if (Number(item.price) > 0) offerObj.price = String(Number(item.price));
        jsonLdEl.textContent = JSON.stringify({
          "@context": "https://schema.org",
          "@graph": [
            {
              "@type": "Product",
              name: partTitle,
              sku: item.id,
              description: fullSeoDesc,
              image: primaryPhoto ? [primaryPhoto] : undefined,
              brand: { "@type": "Brand", name: getMakeLabel(item.make, "ar") || item.make || "سوق الأصلي" },
              offers: offerObj
            },
            {
              "@type": "BreadcrumbList",
              itemListElement: [
                { "@type": "ListItem", position: 1, name: "الرئيسية", item: `${window.location.origin}/` },
                { "@type": "ListItem", position: 2, name: "قطع الغيار", item: `${window.location.origin}/listing_page` },
                { "@type": "ListItem", position: 3, name: partTitle, item: canonicalHref }
              ]
            }
          ]
        });
      }

      return item;

    } catch (err) {
      console.error("Failed to load listing detail:", err);
      listingLoadError = `تعذر تحميل بيانات القطعة من قاعدة البيانات: ${err.message || "خطأ غير معروف"}`;
      showAvailabilityMessage(listingLoadError);
      return null;
    } finally {
      delete document.documentElement.dataset.detailLoading;
      const skeleton = document.getElementById("detail-loading-skeleton");
      if (skeleton) {
        skeleton.setAttribute("aria-busy", "false");
        skeleton.setAttribute("aria-hidden", "true");
      }
    }
  }

  function renderAlternativeOffers(item, allListings) {
    const section = document.getElementById("alternative-offers-section");
    const grid = document.getElementById("alternative-offers-grid");
    const allLink = document.getElementById("alternative-offers-all-link");
    const allLabel = document.getElementById("alternative-offers-all-label");
    if (!section || !grid) return;

    const matches = selectAlternativeOffers(item, allListings, { maxCount: 4 });
    if (matches.length === 0) {
      section.classList.add("hidden");
      grid.innerHTML = "";
      return;
    }

    const searchParams = new URLSearchParams();
    if (item?.make) searchParams.set("make", item.make);
    if (item?.model) searchParams.set("model", item.model);
    if (allLink) {
      const qs = searchParams.toString();
      allLink.href = qs ? `/listing_page?${qs}` : "/listing_page";
    }
    if (allLabel) {
      allLabel.textContent = `عرض كافة النتائج (${matches.length} ${matches.length === 1 ? "عرض" : "عروض"})`;
    }

    grid.innerHTML = matches.map(match => {
      const card = buildAlternativeOfferCardData(match);
      const safePhoto = resolveProductThumbnail(card);
      const fallbackThumb = getPartPlaceholderUrl(card);
      return `
        <article class="bg-surface-container-lowest border border-outline-variant rounded-xl p-4 sm:p-5 hover:border-secondary transition-all shadow-sm flex flex-col justify-between gap-4" data-alt-listing-id="${escapeHtml(card.id)}">
          <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-3 sm:gap-4">
            <div class="flex items-center gap-3 min-w-0">
              <div class="w-12 h-12 shrink-0 rounded-lg bg-surface-container border border-outline-variant overflow-hidden flex items-center justify-center">
                <img alt="${escapeHtml(card.partName)}" width="48" height="48" loading="lazy" decoding="async" class="w-full h-full object-cover" src="${escapeHtml(safePhoto)}" onerror="this.onerror=null;this.src='${escapeHtml(fallbackThumb)}';" data-preserve-language>
              </div>
              <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-1.5">
                  <h4 class="font-headline-sm text-headline-sm font-bold text-on-surface leading-snug" data-preserve-language>${escapeHtml(card.sellerName)}</h4>
                  ${card.sellerIsVerified ? `<span data-verified-seller-badge class="inline-flex items-center gap-0.5 bg-emerald-50 text-emerald-700 border border-emerald-200 px-1.5 py-0.5 rounded text-[10px] font-bold"><span class="material-symbols-outlined text-[13px]" style="font-variation-settings: &quot;FILL&quot; 1;">verified</span><span>تاجر موثق</span></span>` : ""}
                </div>
                <p class="text-xs text-on-surface-variant font-medium truncate" data-preserve-language>${escapeHtml(card.partName)}</p>
                ${card.sellerLocation ? `<p class="text-xs text-outline flex items-center gap-1 mt-0.5">
                  <span class="material-symbols-outlined text-sm shrink-0">location_on</span>
                  <span data-preserve-language>${escapeHtml(card.sellerLocation)}</span>
                </p>` : ""}
                ${card.warrantyText ? `<div class="flex flex-wrap items-center gap-1.5 text-xs text-emerald-700 font-bold mt-1">
                  <span class="material-symbols-outlined text-sm" style="font-variation-settings: &quot;FILL&quot; 1;">verified_user</span>
                  <span>${escapeHtml(card.warrantyText)}</span>
                </div>` : ""}
              </div>
            </div>
            <div class="text-right sm:text-left shrink-0 border-t sm:border-t-0 border-outline-variant/60 pt-2 sm:pt-0">
              <span class="text-xs text-outline block">السعر</span>
              ${card.hasPrice ? `
                <span class="font-headline-sm text-headline-sm font-bold text-on-surface"><span dir="ltr" class="ltr-isolate tabular-nums">${escapeHtml(card.formattedPrice)}</span> <span class="text-xs font-normal">ج.م</span></span>
              ` : `
                <span class="text-xs font-bold text-amber-700">السعر عند التواصل</span>
              `}
            </div>
          </div>
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-outline-variant text-body-sm">
            <span class="text-xs text-on-surface-variant">${escapeHtml(card.deliveryText)}</span>
            <div class="flex items-center w-full sm:w-auto">
              <a class="flex-1 sm:flex-none min-h-[44px] inline-flex items-center justify-center px-4 py-2 border border-outline text-on-surface rounded text-label-md font-label-md hover:bg-surface-container-low transition-colors" href="${escapeHtml(card.detailUrl)}">عرض التفاصيل</a>
            </div>
          </div>
        </article>
      `;
    }).join("");

    section.classList.remove("hidden");
  }

  async function loadAlternativeOffers(item) {
    if (!item) return;
    try {
      const siblingDummies = getSiblingDummyListings(item.id);
      const dbPool = availableListings.length > 0 ? availableListings : await fetchApprovedListings();
      const pool = siblingDummies.length > 0 ? [...dbPool, ...siblingDummies] : dbPool;
      renderAlternativeOffers(item, pool);
    } catch (err) {
      console.warn("Could not load alternative offers:", err);
      const section = document.getElementById("alternative-offers-section");
      if (section) section.classList.add("hidden");
    }
  }

  listingLoadPromise = loadDetail();
  listingLoadPromise.finally(() => {
    delete document.documentElement.dataset.detailLoading;
  });
  listingLoadPromise.then(async item => {
    syncProductLoginLinks();
    if (item) {
      loadAlternativeOffers(item);
    }
    const params = new URLSearchParams(window.location.search);
    const prefillQty = Number(params.get("qty"));
    if (params.get("order") === "1") {
      params.delete("order");
      params.delete("qty");
      const nextSearch = params.toString();
      window.history.replaceState({}, "", `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ""}${window.location.hash}`);
      if (item) {
        if (orderQuantity && Number.isInteger(prefillQty) && prefillQty >= 1) orderQuantity.value = String(prefillQty);
        await openOrderModal();
      }
    }
  });
  // Mobile header menu & search toggle on product page
  const productMenuBtn = document.getElementById("product-mobile-menu-btn");
  const productMobileMenu = document.getElementById("product-mobile-menu");
  const productSearchBtn = document.getElementById("product-mobile-search-btn");
  const productSearchBar = document.getElementById("product-mobile-search-bar");
  const productSearchInput = document.getElementById("product-mobile-search-input");

  const toggleProductMenu = open => {
    if (!productMobileMenu || !productMenuBtn) return;
    productMobileMenu.classList.toggle("hidden", !open);
    productMenuBtn.setAttribute("aria-expanded", String(open));
    if (open && productSearchBar) {
      productSearchBar.classList.add("hidden");
      productSearchBtn?.setAttribute("aria-expanded", "false");
    }
  };
  const toggleProductSearch = open => {
    if (!productSearchBar || !productSearchBtn) return;
    productSearchBar.classList.toggle("hidden", !open);
    productSearchBtn.setAttribute("aria-expanded", String(open));
    if (open) {
      toggleProductMenu(false);
      productSearchInput?.focus();
    }
  };

  productMenuBtn?.addEventListener("click", () => toggleProductMenu(productMobileMenu?.classList.contains("hidden")));
  productSearchBtn?.addEventListener("click", () => toggleProductSearch(productSearchBar?.classList.contains("hidden")));
  document.getElementById("product-bottom-search-btn")?.addEventListener("click", () => {
    window.scrollTo({ top: 0, behavior: "smooth" });
    toggleProductSearch(true);
  });
  document.addEventListener("keydown", e => {
    if (e.key === "Escape") {
      toggleProductMenu(false);
      toggleProductSearch(false);
    }
  });
  window.addEventListener("seller-language-changed", () => {
    if (!currentListing) return;
    const carEl = document.getElementById("detail-car-badge");
    if (carEl) {
      carEl.textContent = formatVehicleDisplay({
        make: currentListing.make,
        model: currentListing.model,
        year: currentListing.year
      });
    }
  });
