  import { APPROVED_LISTINGS_INVALIDATED_AT_KEY, getAvailableListingQuantity } from "/src/features/listings/listings-api.js";
  import { attachTradePrices } from "/src/features/seller/seller-api.js";
  import { auth, getBuyerProfile } from "/src/features/auth/auth-api.js";
  import { mountCart } from "/src/features/cart/cart-ui.js";
  import { getFavouriteSellers, mountFavouriteSellers } from "/src/features/seller/favourite-sellers-ui.js";
  import { LISTING_GOVERNORATES } from "/src/features/listings/listing-query.js";
  import {
    buildListingShareUrl,
    clearCompareListings,
    groupCompareCandidates,
    isFavouriteListing,
    isInCompareListings,
    loadCompareListings,
    loadFavouriteListings,
    loadRecentlyViewedListings,
    recordRecentlyViewedListing,
    toggleCompareListing,
    toggleFavouriteListing
  } from "/src/features/listings/listing-library.js";
  import { escapeHtml, lockPageScroll, sanitizeImageUrl, unlockPageScroll } from "/src/shared/lib/html-utils.js";
  import {
    LEGACY_CATEGORY_MAP,
    LEGACY_PART_MAP,
    buildZeroResultFallback,
    detectEngineCCSensitivePart,
    extractSearchIntent,
    sanitizeQueryInput,
    saveLastVehicle,
    saveRecentSearch
  } from "/src/features/listings/parts-search.js";
  import {
    formatPartWithPosition,
    getCategoryRecord,
    getPartRecord,
    getPositionLabel,
    resolveLegacyCategoryAndPart
  } from "/src/shared/lib/product-categories.js";
  import {
    getOrderPage,
    parsePageParam,
    parsePageSizeParam,
    renderPaginationControls,
    scrollSectionIntoView
  } from "/src/features/orders/order-pagination.js";
  import {
    formatVehicleDisplay,
    getMakeLabel,
    getModelLabel
  } from "/src/features/listings/vehicle-catalog.js";
  import {
    ENGINE_CC_OPTIONS,
    formatEngineCCLabel,
    getEngineCCOptionsForModel,
    normalizeEngineCC
  } from "/src/data/engineDisplacements.js";
  import {
    getPartPlaceholderUrl,
    hasUploadedProductPhoto,
    isPartPlaceholderUrl,
    resolveProductThumbnail
  } from "/src/shared/ui/part-placeholders.js";
  import { formatWarrantyLabel } from "/src/features/listings/warranty-policy.js";
  import { formatPartConditionBadge, parsePartCondition } from "/src/features/listings/part-condition.js";
  import { renderMarketplaceProductCard } from "/src/features/listings/product-card.js";
  import { apiUrl } from "/src/shared/lib/api-client.js";
  import {
    hasLoggedInSession,
    loadSavedCarForLoggedInUser,
    normalizeSavedCarFilterFlag,
    savedCarLabel
  } from "/src/features/visual-finder/saved-car.js";
  import { mountSavedCarBar } from "/src/features/visual-finder/saved-car-ui.js";
  import {
    EGYPT_AREA_COORDINATES,
    calculateDistanceKm,
    isValidCoordinatePair,
    resolveEgyptAreaById,
    resolveEgyptLocationCoordinates
  } from "/src/features/seller/seller-location-map.js";

  const LISTING_SORT_OPTIONS = ["recommended", "newest", "photos_first", "price_asc", "price_desc", "nearest"];
  const LISTING_PAGE_SIZE_OPTIONS = [24, 48, 96];

  function normalizeSortOption(raw) {
    const value = String(raw || "").trim().toLowerCase();
    return LISTING_SORT_OPTIONS.includes(value) ? value : "recommended";
  }

  function normalizePartTypeFilter(raw) {
    const value = String(raw || "").trim().toLowerCase();
    if (value === "used" || value === "imported") return "used";
    if (value === "new") return "new";
    return "";
  }

  function normalizeConditionGradeFilter(raw) {
    const value = String(raw || "").trim().toLowerCase();
    return ["perfect", "good", "fair"].includes(value) ? value : "";
  }

  function normalizePriceBound(raw) {
    const text = String(raw ?? "").trim();
    if (!text) return null;
    const num = Number(text);
    if (!Number.isFinite(num) || num < 0) return null;
    return Math.round(num);
  }

  function normalizeBooleanFilter(raw) {
    if (raw === true || raw === 1) return true;
    const text = String(raw ?? "").trim().toLowerCase();
    return text === "1" || text === "true" || text === "yes";
  }

  function normalizeYearFilter(raw) {
    const text = String(raw ?? "").trim();
    return /^\d{4}$/.test(text) ? text : "";
  }

  const LISTINGS_PAGE_SIZE = 24;
  let loadedListings = [];
  let listingPageResult = null;
  let listingRequestSeq = 0;
  let hasLoadedListings = false;
  let isFetchingListings = true;
  let currentPage = parsePageParam(window.location.search);
  let currentPageSize = parsePageSizeParam(window.location.search, LISTING_PAGE_SIZE_OPTIONS, LISTINGS_PAGE_SIZE);
  let desktopSearchWidget = null;
  let mobileSearchWidget = null;
  let buyerLocation = null;
  let sellerLocationsById = {};
  let sellerLocationsLoaded = false;
  let savedCarBar = null;
  let savedCarCounts = { matched: null, total: null };
  let topBarLocationStatusMessage = "";
  let topBarLocationStatusIsError = false;

  const sellerNameByKey = new Map();

  function getUrlParams() {
    const params = new URLSearchParams(window.location.search);
    const rawCat = params.get("category") || params.get("categoryId") || "";
    const rawPart = params.get("part") || params.get("partId") || "";
    const rawPos = params.get("position") || "";
    const rawCC = params.get("engine_cc") || params.get("engineCC") || params.get("cc") || "";
    const normCC = normalizeEngineCC(rawCC);
    const mappedCat = LEGACY_CATEGORY_MAP[rawCat] || rawCat;
    const mappedPart = LEGACY_PART_MAP[rawPart] || rawPart;
    const resolved = resolveLegacyCategoryAndPart(mappedCat, mappedPart, rawPos);
    const minPrice = normalizePriceBound(params.get("minPrice") || params.get("min_price"));
    const maxPrice = normalizePriceBound(params.get("maxPrice") || params.get("max_price"));
    const partType = normalizePartTypeFilter(params.get("partType") || params.get("part_type"));
    const conditionGrade = partType === "new" ? "" : normalizeConditionGradeFilter(params.get("conditionGrade") || params.get("condition_grade"));
    const seller = String(params.get("seller") || params.get("sellerId") || params.get("seller_id") || "").trim();
    return {
      queryText: sanitizeQueryInput(params.get("q") || params.get("query") || ""),
      make: params.get("make") || "",
      model: params.get("model") || "",
      year: params.get("year") || "",
      yearFrom: normalizeYearFilter(params.get("yearFrom") || params.get("year_from")),
      yearTo: normalizeYearFilter(params.get("yearTo") || params.get("year_to")),
      engineCC: normCC === "all" ? "" : normCC,
      category: resolved.category || mappedCat,
      part: resolved.subcategory || mappedPart,
      position: resolved.position || "",
      sort: normalizeSortOption(params.get("sort")),
      partType,
      minPrice: minPrice !== null ? String(minPrice) : "",
      maxPrice: maxPrice !== null ? String(maxPrice) : "",
      conditionGrade,
      seller,
      verifiedOnly: normalizeBooleanFilter(params.get("verified")),
      hasPhotos: normalizeBooleanFilter(params.get("photos")),
      governorate: String(params.get("governorate") || "").trim(),
      favouritesOnly: normalizeBooleanFilter(params.get("favourites") || params.get("favorites")),
      fitsMyCar: normalizeSavedCarFilterFlag(params.get("myCar"))
    };
  }

  function syncUrlPageParam(page, replace = false) {
    const currentUrl = new URL(window.location.href);
    if (page > 1) {
      currentUrl.searchParams.set("page", String(page));
    } else {
      currentUrl.searchParams.delete("page");
    }
    if (currentPageSize !== LISTINGS_PAGE_SIZE) {
      currentUrl.searchParams.set("perPage", String(currentPageSize));
    } else {
      currentUrl.searchParams.delete("perPage");
    }
    if (currentUrl.href === window.location.href) return;
    if (replace) {
      window.history.replaceState({}, "", currentUrl);
    } else {
      window.history.pushState({}, "", currentUrl);
    }
  }

  function applyStructuredFilters(nextFilters, { pushHistory = true } = {}) {
    const currentUrl = new URL(window.location.href);
    const currentParams = getUrlParams();
    const merged = { ...currentParams, ...nextFilters };
    const normCC = normalizeEngineCC(merged.engineCC ?? merged.engine_cc ?? "");
    const sortVal = normalizeSortOption(merged.sort);
    const partTypeVal = normalizePartTypeFilter(merged.partType);
    const minPriceVal = normalizePriceBound(merged.minPrice);
    const maxPriceVal = normalizePriceBound(merged.maxPrice);
    const conditionGradeVal = partTypeVal === "new" ? "" : normalizeConditionGradeFilter(merged.conditionGrade);
    const sellerVal = String(merged.seller ?? "").trim();
    const verifiedVal = normalizeBooleanFilter(merged.verifiedOnly);
    const photosVal = normalizeBooleanFilter(merged.hasPhotos);
    const governorateVal = String(merged.governorate ?? "").trim();
    const favouritesVal = normalizeBooleanFilter(merged.favouritesOnly);
    let yearFromVal = normalizeYearFilter(merged.yearFrom);
    let yearToVal = normalizeYearFilter(merged.yearTo);
    if (yearFromVal && yearToVal && Number(yearFromVal) > Number(yearToVal)) {
      [yearFromVal, yearToVal] = [yearToVal, yearFromVal];
    }
    const fitsMyCarVal = normalizeSavedCarFilterFlag(merged.fitsMyCar);
    const map = {
      q: sanitizeQueryInput(merged.queryText ?? ""),
      make: String(merged.make ?? "").trim(),
      model: String(merged.model ?? "").trim(),
      year: String(merged.year ?? "").trim(),
      yearFrom: yearFromVal,
      yearTo: yearToVal,
      engine_cc: normCC === "all" ? "" : normCC,
      category: String(merged.category ?? "").trim(),
      part: String(merged.part ?? "").trim(),
      position: String(merged.position ?? "").trim(),
      sort: sortVal !== "recommended" ? sortVal : "",
      partType: partTypeVal,
      minPrice: minPriceVal !== null ? String(minPriceVal) : "",
      maxPrice: maxPriceVal !== null ? String(maxPriceVal) : "",
      conditionGrade: conditionGradeVal,
      seller: sellerVal,
      verified: verifiedVal ? "1" : "",
      photos: photosVal ? "1" : "",
      governorate: governorateVal,
      favourites: favouritesVal ? "1" : "",
      myCar: fitsMyCarVal ? "1" : ""
    };
    if (!map.category) {
      map.part = "";
      map.position = "";
    } else if (!map.part) {
      map.position = "";
    }
    currentUrl.searchParams.delete("query");
    currentUrl.searchParams.delete("engineCC");
    currentUrl.searchParams.delete("cc");
    currentUrl.searchParams.delete("part_type");
    currentUrl.searchParams.delete("min_price");
    currentUrl.searchParams.delete("max_price");
    currentUrl.searchParams.delete("condition_grade");
    currentUrl.searchParams.delete("sellerId");
    currentUrl.searchParams.delete("seller_id");
    currentUrl.searchParams.delete("year_from");
    currentUrl.searchParams.delete("year_to");
    currentUrl.searchParams.delete("favorites");
    for (const [k, v] of Object.entries(map)) {
      if (v) currentUrl.searchParams.set(k, v);
      else currentUrl.searchParams.delete(k);
    }
    currentUrl.searchParams.delete("page");
    if (pushHistory) {
      window.history.pushState({}, "", currentUrl);
    } else {
      window.history.replaceState({}, "", currentUrl);
    }

    syncSearchInputs(map.q);
    syncSidebarFormToFilters({ ...map, engineCC: map.engine_cc });
    syncTopFilterBar({
      sort: sortVal,
      partType: partTypeVal,
      minPrice: map.minPrice,
      maxPrice: map.maxPrice,
      conditionGrade: conditionGradeVal,
      seller: sellerVal,
      verifiedOnly: verifiedVal,
      hasPhotos: photosVal,
      governorate: governorateVal,
      favouritesOnly: favouritesVal,
      fitsMyCar: fitsMyCarVal
    });
    updateMobileFilterBadge();
    syncSavedCarBar({ fitsMyCar: fitsMyCarVal });
    if (map.make) {
      saveLastVehicle({ make: map.make, model: map.model, year: map.year, engineCC: map.engine_cc });
    }
    currentPage = 1;
    if (hasLoadedListings) {
      filterLoadedListings({ resetPage: true });
    }
  }

  function syncSidebarFormToFilters(filters) {
    const form = document.querySelector("form[data-parts-search]");
    if (!form) return;
    if (form.__vehicleComboboxPair) {
      form.__vehicleComboboxPair.setValues({
        make: filters.make || "",
        model: filters.model || "",
        year: filters.year || ""
      }, { silent: true });
    }
    if (typeof form.__syncEngineCC === "function") {
      form.__syncEngineCC(filters.engineCC ?? filters.engine_cc ?? "");
    } else if (form.elements.engine_cc && form.elements.engine_cc.tagName === "SELECT") {
      form.elements.engine_cc.value = filters.engineCC ?? filters.engine_cc ?? "";
    }
    if (typeof form.__syncCategoryPartPosition === "function") {
      form.__syncCategoryPartPosition({
        category: filters.category || "",
        part: filters.part || "",
        position: filters.position || ""
      });
    } else {
      const setSelect = (name, value) => {
        const sel = form.elements[name];
        if (!sel || sel.tagName !== "SELECT") return;
        sel.value = value || "";
        if (value && sel.value !== value) {
          const opt = new Option(value, value, true, true);
          opt.setAttribute("data-preserve-language", "");
          sel.add(opt);
        }
        if (name === "part") sel.disabled = !filters.category && !value;
        if (name === "position") sel.disabled = !filters.part && !value;
      };
      if (!form.__vehicleComboboxPair) {
        setSelect("make", filters.make);
        setSelect("model", filters.model);
        setSelect("year", filters.year);
      }
      setSelect("category", filters.category);
      setSelect("part", filters.part);
      setSelect("position", filters.position);
    }
    if (form.elements.q) form.elements.q.value = filters.q ?? filters.queryText ?? "";
    const yearFromSel = document.getElementById("filter-year-from");
    const yearToSel = document.getElementById("filter-year-to");
    if (yearFromSel) yearFromSel.value = filters.yearFrom || "";
    if (yearToSel) yearToSel.value = filters.yearTo || "";
    syncFilterSubmitState();
  }

  function syncFilterSubmitState() {
    const form = document.querySelector("form[data-parts-search]");
    const btn = form?.querySelector("[data-parts-search-submit]");
    if (!form || !btn) return;
    const applied = getUrlParams();
    const curCC = normalizeEngineCC(form.elements?.engine_cc?.value || "");
    const normalizedCurCC = curCC === "all" ? "" : curCC;
    const hasChanges = (
      String(form.elements?.make?.value || "").trim() !== String(applied.make || "").trim()
      || String(form.elements?.model?.value || "").trim() !== String(applied.model || "").trim()
      || String(form.elements?.year?.value || "").trim() !== String(applied.year || "").trim()
      || String(document.getElementById("filter-year-from")?.value || "").trim() !== String(applied.yearFrom || "").trim()
      || String(document.getElementById("filter-year-to")?.value || "").trim() !== String(applied.yearTo || "").trim()
      || String(form.elements?.category?.value || "").trim() !== String(applied.category || "").trim()
      || String(form.elements?.part?.value || "").trim() !== String(applied.part || "").trim()
      || String(form.elements?.position?.value || "").trim() !== String(applied.position || "").trim()
      || normalizedCurCC !== String(applied.engineCC || "").trim()
    );
    btn.setAttribute("data-filter-dirty", hasChanges ? "true" : "false");
    btn.className = hasChanges
      ? "w-full min-h-[48px] rounded-lg bg-[#0F172A] hover:bg-black px-4 py-3 text-white font-bold shadow-sm hover:shadow transition-all flex items-center justify-center gap-2 cursor-pointer"
      : "w-full min-h-[48px] rounded-lg bg-slate-200 hover:bg-slate-300 px-4 py-3 text-slate-500 font-bold transition-all flex items-center justify-center gap-2 cursor-pointer";
  }

  let lastLoadedListingsAt = 0;

  async function loadData({ forceRefresh = true } = {}) {
    const filters = { ...getUrlParams(), queryText: getActiveSearchValue() || getUrlParams().queryText };
    currentPage = parsePageParam(window.location.search);
    currentPageSize = parsePageSizeParam(window.location.search, LISTING_PAGE_SIZE_OPTIONS, LISTINGS_PAGE_SIZE);
    syncSearchInputs(filters.queryText || "");
    if (filters.make) {
      saveLastVehicle({ make: filters.make, model: filters.model, year: filters.year, engineCC: filters.engineCC });
    }
    await refreshListingPage(filters, { forceRefresh });
  }

  // Dynamic import: a stale/partial deploy missing listing-data.js must
  // surface as an immediate error state, not kill the whole module and
  // leave the skeleton spinning until the watchdog fires.
  let fetchListingPagePromise = null;
  function loadFetchListingPage() {
    if (!fetchListingPagePromise) {
      fetchListingPagePromise = import("/src/features/listings/listing-data.js")
        .then(mod => mod.fetchListingPage)
        .catch(err => { fetchListingPagePromise = null; throw err; });
    }
    return fetchListingPagePromise;
  }

  // Server-narrowed page fetch (see /src/features/listings/listing-data.js): exact total,
  // 24 cards per page by default, stale responses dropped by sequence.
  async function refreshListingPage(activeFilters, { forceRefresh = false } = {}) {
    const seq = ++listingRequestSeq;
    isFetchingListings = true;
    const container = document.getElementById("listings-container");
    if (container) container.setAttribute("aria-busy", "true");
    try {
      const fetchListingPage = await loadFetchListingPage();
      const result = await fetchListingPage(activeFilters, {
        page: currentPage,
        perPage: currentPageSize,
        favouriteIds: loadFavouriteListings().map(item => item.id),
        savedCar: activeFilters.fitsMyCar ? loadSavedCarForLoggedInUser() : null,
        userLocation: buyerLocation,
        sellerLocationsById,
        forceRefresh
      });
      if (seq !== listingRequestSeq) return null;
      // Workshop/trader accounts see trade prices on cards (RLS-gated).
      try {
        if (auth.currentUser && !auth.currentUser.isAnonymous) {
          const profile = await getBuyerProfile().catch(() => null);
          if (profile && (profile.accountType === "workshop" || profile.accountType === "trader")) {
            result.items = (await attachTradePrices(result.items))
              .map(item => item.tradePrice > 0 ? { ...item, showTradePrice: true } : item);
          }
        }
      } catch { /* retail cards */ }
      // Favourite-sellers filter (?favouriteSellers=1) applied client-side.
      if (new URLSearchParams(window.location.search).get("favouriteSellers") === "1") {
        const favIds = new Set(getFavouriteSellers().map(entry => entry.sellerId));
        result.items = result.items.filter(item => favIds.has(item.sellerId));
        result.total = result.items.length;
      }
      listingPageResult = result;
      loadedListings = result.relatedCandidates;
      lastLoadedListingsAt = Date.now();
      hasLoadedListings = true;
      currentPage = result.page;
      currentPageSize = result.perPage;
      savedCarCounts = activeFilters.fitsMyCar
        ? { matched: result.total, total: result.baseTotal }
        : { matched: null, total: null };
      syncSavedCarBar(activeFilters);
      populateFacetControls(result, activeFilters);
      desktopSearchWidget?.refresh();
      mobileSearchWidget?.refresh();
      renderCards(result.items, activeFilters, result);
      return result;
    } catch (err) {
      if (seq !== listingRequestSeq) return null;
      console.error("Error loading approved listings:", err);
      const paginationEl = document.getElementById("listings-pagination");
      const resultsBar = document.getElementById("listings-results-bar");
      if (paginationEl) paginationEl.classList.add("hidden");
      if (resultsBar) resultsBar.classList.add("hidden");
      if (container) {
        container.innerHTML = `
          <div class="p-8 text-center text-error bg-surface rounded-xl border border-outline-variant space-y-3">
            <p class="font-bold">تعذر تحميل القطع من قاعدة بيانات المتجر</p>
            <p class="text-xs text-on-surface-variant">${escapeHtml(err.message || "")}</p>
            <button type="button" onclick="window.__listingHardReload()" class="inline-flex items-center justify-center min-h-[44px] px-4 py-2 rounded-lg bg-primary text-white text-xs font-bold cursor-pointer">إعادة المحاولة</button>
          </div>
        `;
      }
      return null;
    } finally {
      if (seq === listingRequestSeq) {
        if (window.__listingWatchdog) { clearTimeout(window.__listingWatchdog); window.__listingWatchdog = null; }
        isFetchingListings = false;
        if (container) container.setAttribute("aria-busy", "false");
      }
    }
  }

  function populateFacetControls(result, activeFilters) {
    const facets = result?.facets;
    if (!facets) return;
    const en = document.documentElement.lang === "en";
    // Seller options with real counts from the facet pool.
    if (topSellerSelect) {
      const entries = Object.values(facets.seller || {})
        .sort((a, b) => (b.count - a.count) || String(a.name).localeCompare(String(b.name), en ? "en" : "ar"));
      for (const entry of entries) sellerNameByKey.set(entry.key, entry.name);
      const selected = activeFilters.seller || "";
      if (selected && !entries.some(entry => entry.key === selected)) {
        entries.push({ key: selected, name: sellerNameByKey.get(selected) || (selected.startsWith("name:") ? selected.slice(5) : (en ? "Selected seller" : "تاجر محدد")), count: 0 });
      }
      topSellerSelect.innerHTML = [
        `<option value="">${escapeHtml(en ? `All sellers (${facets.total})` : `كل التجار (${facets.total})`)}</option>`,
        ...entries.map(entry => `<option value="${escapeHtml(entry.key)}">${escapeHtml(entry.count > 0 ? `${entry.name} (${entry.count})` : entry.name)}</option>`)
      ].join("");
      topSellerSelect.value = selected;
    }
    // Governorate options: only governorates with real listings, with counts.
    const govSelect = document.getElementById("top-filter-governorate");
    if (govSelect) {
      const selected = activeFilters.governorate || "";
      const options = LISTING_GOVERNORATES
        .map(gov => ({ ...gov, count: facets.governorate?.[gov.id] || 0 }))
        .filter(gov => gov.count > 0 || gov.id === selected)
        .sort((a, b) => b.count - a.count);
      govSelect.innerHTML = [
        `<option value="">${escapeHtml(en ? "All governorates" : "كل المحافظات")}</option>`,
        ...options.map(gov => `<option value="${escapeHtml(gov.id)}">${escapeHtml(`${en ? gov.en : gov.ar} (${gov.count})`)}</option>`)
      ].join("");
      govSelect.value = selected;
      govSelect.classList.toggle("hidden", options.length === 0 && !selected);
    }
    // Condition counts.
    if (topConditionSelect) {
      const labels = en
        ? ["All conditions", "Like New", "Very Good", "Good (Used)"]
        : ["كل الحالات", "ممتازة (كسر زيرو)", "جيدة جداً", "جيدة (اقتصادية)"];
      const counts = [null, facets.conditionGrade?.perfect || 0, facets.conditionGrade?.good || 0, facets.conditionGrade?.fair || 0];
      [...topConditionSelect.options].forEach((opt, idx) => {
        if (labels[idx]) opt.textContent = counts[idx] === null ? labels[idx] : `${labels[idx]} (${counts[idx]})`;
      });
    }
    // Part-type counts on the segmented buttons.
    topPartTypeButtons.forEach(btn => {
      const val = btn.getAttribute("data-top-part-type") || "";
      const base = val === "used" ? (en ? "Imported" : "استيراد") : val === "new" ? (en ? "New" : "جديد") : (en ? "All" : "الكل");
      const count = val === "used" ? facets.partType?.used : val === "new" ? facets.partType?.new : facets.total;
      btn.textContent = Number.isFinite(count) ? `${base} (${count})` : base;
    });
    const verifiedLabel = document.getElementById("top-filter-verified-label");
    if (verifiedLabel) verifiedLabel.textContent = en ? `Verified seller (${facets.verified || 0})` : `تاجر موثق (${facets.verified || 0})`;
    const photosLabel = document.getElementById("top-filter-photos-label");
    if (photosLabel) photosLabel.textContent = en ? `With photos (${facets.photos || 0})` : `بصور (${facets.photos || 0})`;
    const favouritesLabel = document.getElementById("top-filter-favourites-label");
    if (favouritesLabel) favouritesLabel.textContent = en ? `Favourites (${facets.favourites || 0})` : `المفضلة (${facets.favourites || 0})`;
  }

  function renderActiveFilterChips(activeFilters) {
    const bar = document.getElementById("active-filters-bar");
    if (!bar) return;
    const lang = document.documentElement.lang || "ar";
    const en = lang === "en";

    const chips = [];
    if (activeFilters.queryText) chips.push({ key: "queryText", label: en ? `Search: ${activeFilters.queryText}` : `البحث: ${activeFilters.queryText}` });
    if (activeFilters.make) {
      const makeLabel = getMakeLabel(activeFilters.make, lang);
      chips.push({ key: "make", label: en ? `Make: ${makeLabel}` : `الماركة: ${makeLabel}` });
    }
    if (activeFilters.model) {
      const modelLabel = getModelLabel(activeFilters.make, activeFilters.model, lang);
      chips.push({ key: "model", label: en ? `Model: ${modelLabel}` : `الموديل: ${modelLabel}` });
    }
    if (activeFilters.year) chips.push({ key: "year", label: en ? `Year: ${activeFilters.year}` : `السنة: ${activeFilters.year}` });
    if (activeFilters.yearFrom || activeFilters.yearTo) {
      const rangeLabel = activeFilters.yearFrom && activeFilters.yearTo
        ? `${activeFilters.yearFrom}–${activeFilters.yearTo}`
        : activeFilters.yearFrom
          ? `${en ? "From" : "من"} ${activeFilters.yearFrom}`
          : `${en ? "Up to" : "إلى"} ${activeFilters.yearTo}`;
      chips.push({ key: "yearRange", label: en ? `Years: ${rangeLabel}` : `السنوات: ${rangeLabel}` });
    }
    if (activeFilters.governorate) {
      const gov = LISTING_GOVERNORATES.find(g => g.id === activeFilters.governorate);
      chips.push({ key: "governorate", label: en ? `Governorate: ${gov?.en || activeFilters.governorate}` : `المحافظة: ${gov?.ar || activeFilters.governorate}` });
    }
    if (activeFilters.favouritesOnly) {
      chips.push({ key: "favouritesOnly", label: en ? "My favourites" : "المفضلة بتاعتي" });
    }
    if (activeFilters.engineCC && activeFilters.engineCC !== "all") {
      const ccLabel = formatEngineCCLabel(activeFilters.engineCC, lang, { compact: true });
      chips.push({ key: "engineCC", label: en ? `Engine: ${ccLabel}` : `المحرك: ${ccLabel}` });
    }
    if (activeFilters.category) {
      const catRec = getCategoryRecord(activeFilters.category);
      const catLabel = en ? (catRec?.name_en || activeFilters.category) : (catRec?.name_ar || activeFilters.category);
      chips.push({ key: "category", label: en ? `Category: ${catLabel}` : `التصنيف: ${catLabel}` });
    }
    if (activeFilters.part) {
      const partRec = getPartRecord(activeFilters.part, activeFilters.category);
      const partLabel = en ? (partRec?.name_en || activeFilters.part) : (partRec?.name_ar || activeFilters.part);
      chips.push({ key: "part", label: en ? `Part: ${partLabel}` : `النوع: ${partLabel}` });
    }
    if (activeFilters.position) {
      const posLabel = getPositionLabel(activeFilters.position, lang) || activeFilters.position;
      chips.push({ key: "position", label: en ? `Position: ${posLabel}` : `الجهة: ${posLabel}` });
    }
    if (activeFilters.partType) {
      const typeLabel = activeFilters.partType === "new"
        ? (en ? "New" : "جديد")
        : (en ? "Imported (Used)" : "استيراد");
      chips.push({ key: "partType", label: en ? `Type: ${typeLabel}` : `النوع: ${typeLabel}` });
    }
    if (activeFilters.minPrice || activeFilters.maxPrice) {
      const priceLabel = activeFilters.minPrice && activeFilters.maxPrice
        ? `${activeFilters.minPrice}–${activeFilters.maxPrice} ${en ? "EGP" : "ج.م"}`
        : activeFilters.minPrice
          ? `${en ? "From" : "من"} ${activeFilters.minPrice} ${en ? "EGP" : "ج.م"}`
          : `${en ? "Up to" : "حتى"} ${activeFilters.maxPrice} ${en ? "EGP" : "ج.م"}`;
      chips.push({ key: "priceRange", label: en ? `Price: ${priceLabel}` : `السعر: ${priceLabel}` });
    }
    if (activeFilters.conditionGrade) {
      const gradeMap = {
        perfect: en ? "Like New" : "ممتازة (كسر زيرو)",
        good: en ? "Very Good" : "جيدة جداً",
        fair: en ? "Good (Used)" : "جيدة"
      };
      chips.push({ key: "conditionGrade", label: en ? `Condition: ${gradeMap[activeFilters.conditionGrade] || activeFilters.conditionGrade}` : `الحالة: ${gradeMap[activeFilters.conditionGrade] || activeFilters.conditionGrade}` });
    }
    if (activeFilters.seller) {
      const sellerLabel = sellerNameByKey.get(activeFilters.seller)
        || (activeFilters.seller.startsWith("name:") ? activeFilters.seller.slice(5) : (en ? "Selected seller" : "تاجر محدد"));
      chips.push({ key: "seller", label: en ? `Seller: ${sellerLabel}` : `التاجر: ${sellerLabel}` });
    }
    if (activeFilters.verifiedOnly) {
      chips.push({ key: "verifiedOnly", label: en ? "Verified sellers only" : "تاجر موثق فقط" });
    }
    if (activeFilters.hasPhotos) {
      chips.push({ key: "hasPhotos", label: en ? "With photos" : "بصور" });
    }
    if (activeFilters.fitsMyCar && hasLoggedInSession()) {
      const carLabel = savedCarLabel(loadSavedCarForLoggedInUser(), lang);
      chips.push({
        key: "fitsMyCar",
        label: carLabel
          ? (en ? `Fits my car: ${carLabel}` : `يناسب عربيتي: ${carLabel}`)
          : (en ? "Fits my car (no car saved yet)" : "يناسب عربيتي (لسه ما حفظتش عربية)")
      });
    }
    if (activeFilters.sort && activeFilters.sort !== "recommended") {
      const sortMap = {
        newest: en ? "Newest first" : "الأحدث",
        photos_first: en ? "With photos first" : "بصور أولاً",
        price_asc: en ? "Price: Low to High" : "السعر: من الأقل للأعلى",
        price_desc: en ? "Price: High to Low" : "السعر: من الأعلى للأقل",
        nearest: en ? "Nearest seller" : "الأقرب لموقعي"
      };
      chips.push({ key: "sort", label: en ? `Sort: ${sortMap[activeFilters.sort] || activeFilters.sort}` : `الترتيب: ${sortMap[activeFilters.sort] || activeFilters.sort}` });
    }

    if (chips.length === 0) {
      bar.classList.add("hidden");
      bar.innerHTML = "";
      return;
    }

    bar.innerHTML = chips.map(chip => `
      <button type="button" data-remove-filter="${escapeHtml(chip.key)}" class="inline-flex items-center gap-1.5 min-h-[44px] px-2.5 py-1 rounded-lg border border-outline-variant bg-surface-container-low hover:bg-surface-container text-xs font-bold text-on-surface transition-colors cursor-pointer">
        <span>${escapeHtml(chip.label)}</span>
        <span class="material-symbols-outlined text-[15px] text-outline" aria-hidden="true">close</span>
      </button>
    `).join("") + `
      <button type="button" data-clear-all-filters class="inline-flex items-center min-h-[44px] px-2.5 py-1 text-xs font-bold text-secondary hover:underline cursor-pointer">
        ${en ? "Clear all filters" : "مسح كل الفلاتر"}
      </button>
    `;
    bar.classList.remove("hidden");
  }

  function renderAutoIntentBanner(activeFilters) {
    const banner = document.getElementById("search-intent-banner");
    if (!banner) return;
    if (!activeFilters.queryText) {
      banner.classList.add("hidden");
      banner.innerHTML = "";
      return;
    }
    const intent = listingPageResult?.intent || extractSearchIntent(activeFilters.queryText, loadedListings);
    const alreadyApplied = intent
      && (!intent.make || activeFilters.make)
      && (!intent.model || activeFilters.model)
      && (!intent.year || activeFilters.year)
      && (!intent.engineCC || activeFilters.engineCC)
      && (!intent.category || activeFilters.category);

    if (!intent || alreadyApplied) {
      banner.classList.add("hidden");
      banner.innerHTML = "";
      return;
    }

    const lang = document.documentElement.lang || "ar";
    const en = lang === "en";
    const intentPartRec = intent.part ? getPartRecord(intent.part, intent.category) : null;
    const intentCatRec = intent.category ? getCategoryRecord(intent.category) : null;
    const intentPartOrCat = intent.part
      ? (en ? (intentPartRec?.name_en || intent.part) : (intentPartRec?.name_ar || intent.part))
      : intent.category
        ? (en ? (intentCatRec?.name_en || intent.category) : (intentCatRec?.name_ar || intent.category))
        : "";
    const summary = [
      intent.make ? getMakeLabel(intent.make, lang) : "",
      intent.model ? getModelLabel(intent.make, intent.model, lang) : "",
      intent.year,
      intent.engineCC && intent.engineCC !== "all" ? formatEngineCCLabel(intent.engineCC, lang, { compact: true }) : "",
      intentPartOrCat
    ].filter(Boolean).join(" · ");
    banner.dataset.intentJson = JSON.stringify(intent);
    banner.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs">
        <div class="flex items-center gap-2 min-w-0">
          <span class="material-symbols-outlined text-[18px] text-amber-700 shrink-0" aria-hidden="true">auto_awesome</span>
          <span class="font-medium text-on-surface">${en ? "Filter precisely for:" : "هل تقصد تصفية النتائج بدقة لـ:"} <strong class="font-bold text-primary">${escapeHtml(summary)}</strong></span>
        </div>
        <button type="button" data-apply-intent class="inline-flex items-center justify-center min-h-[44px] px-3 py-1 rounded-lg bg-primary text-white text-xs font-bold hover:bg-surface-dark transition-colors shrink-0 cursor-pointer">
          ${en ? "Apply structured filter" : "تطبيق التصفية الذكية"}
        </button>
      </div>
    `;
    banner.classList.remove("hidden");
  }

  function renderEngineCCRequiredBanner(activeFilters) {
    const banner = document.getElementById("engine-cc-required-banner");
    if (!banner) return;
    const normCC = normalizeEngineCC(activeFilters?.engineCC || "");
    const hasSpecificCC = Boolean(normCC && normCC !== "all");
    if (hasSpecificCC) {
      banner.classList.add("hidden");
      banner.innerHTML = "";
      return;
    }

    const sensitivePart = detectEngineCCSensitivePart(activeFilters, loadedListings);
    if (!sensitivePart) {
      banner.classList.add("hidden");
      banner.innerHTML = "";
      return;
    }

    const lang = document.documentElement.lang || "ar";
    const en = lang === "en";
    const partLabel = en ? (sensitivePart.name_en || sensitivePart.name_ar) : (sensitivePart.name_ar || sensitivePart.name_en);
    const modelCCs = getEngineCCOptionsForModel(activeFilters?.make || "", activeFilters?.model || "", {
      includeAllOption: false,
      showAll: false
    });
    const allSpecificCCs = ENGINE_CC_OPTIONS.filter(opt => opt.code !== "all");
    const chipOptions = modelCCs.length > 0 && modelCCs.length <= 8
      ? modelCCs
      : allSpecificCCs.filter(opt => ["1300", "1400", "1500", "1500T", "1600", "1600T", "1800", "2000"].includes(opt.code));

    banner.innerHTML = `
      <div class="rounded-xl border border-amber-300 bg-amber-50/90 p-3.5 sm:p-4 space-y-3 shadow-xs">
        <div class="flex items-start gap-2.5">
          <span class="w-8 h-8 rounded-lg bg-amber-100 text-amber-800 flex items-center justify-center shrink-0 mt-0.5">
            <span class="material-symbols-outlined text-[18px]" aria-hidden="true">speed</span>
          </span>
          <div class="min-w-0 flex-1">
            <p class="text-xs sm:text-sm font-extrabold text-amber-950">
              ${en
                ? `Select your Engine CC (Required for ${escapeHtml(partLabel)})`
                : `حدد سعة محرك سيارتك (مطلوب لقطعة: ${escapeHtml(partLabel)})`}
            </p>
            <p class="text-[11px] sm:text-xs text-amber-900/80 mt-0.5">
              ${en
                ? "This part varies by engine displacement. Pick your CC below to see exact compatible parts."
                : "تختلف هذه القطعة حسب سعة المحرك (CC). اختر سعة محرك سيارتك لعرض القطع المطابقة بدقة:"}
            </p>
          </div>
        </div>
        <div class="flex flex-wrap items-center gap-1.5">
          ${chipOptions.map(opt => `
            <button type="button" data-pick-required-cc="${escapeHtml(opt.code)}" class="inline-flex items-center justify-center min-h-[44px] px-3 py-1 rounded-lg border border-amber-300 bg-white hover:bg-amber-600 hover:text-white hover:border-amber-600 text-xs font-bold text-amber-950 transition-colors cursor-pointer">
              ${escapeHtml(en ? opt.shortEn : opt.shortAr)}
            </button>
          `).join("")}
          <select data-pick-required-cc-select aria-label="${en ? "All engine displacements" : "اختر من جميع سعات المحرك"}" class="min-h-[44px] px-2.5 py-1 rounded-lg border border-amber-300 bg-white text-xs font-bold text-amber-950 cursor-pointer">
            <option value="">${en ? "Other CC..." : "سعة أخرى..."}</option>
            ${allSpecificCCs.map(opt => `<option value="${escapeHtml(opt.code)}">${escapeHtml(en ? opt.en : opt.ar)}</option>`).join("")}
          </select>
        </div>
      </div>
    `;
    banner.classList.remove("hidden");
  }

  function renderZeroResultState(container, activeFilters) {
    const lang = document.documentElement.lang || "ar";
    const en = lang === "en";
    const fallback = buildZeroResultFallback(loadedListings, activeFilters);
    const defaultImg = "https://lh3.googleusercontent.com/aida-public/AB6AXuDMZH7t8HEjo9bnenYTOGCOJiuQUts83D2Udvlhegxq5D6cjsd8TDADzZCU3RVE3ywYWY0bBXuKdzVZQTN2m-IqsQxEEeemUcJ6brwSXU2d2hMBeqEXfTlzTSyne8-EdYDWxHfyp9DP5xZwsJWtxVOv3pCt_5yKaDKWXIuzsmMjr8qqB8XF_da4NLyfVzdA8s7EDRmG28DQWWqqWSCwwrDOxb_qMazMjqz-D5lEoRg";

    const savedCar = loadSavedCarForLoggedInUser();
    const myCarActive = Boolean(activeFilters.fitsMyCar && savedCar);
    const savedCarText = myCarActive ? savedCarLabel(savedCar, lang) : "";
    const didYouMeanHtml = !myCarActive && fallback.didYouMean.length > 0
      ? `
        <div class="pt-2">
          <p class="text-xs font-bold text-on-surface-variant mb-2">${en ? "Did you mean:" : "هل تقصد:"}</p>
          <div class="flex flex-wrap items-center justify-center gap-2">
            ${fallback.didYouMean.map(item => `
              <button type="button" data-did-you-mean="${escapeHtml(item.term)}" class="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-1.5 rounded-lg border border-secondary bg-surface-container-low hover:bg-surface-container text-xs font-bold text-primary transition-colors cursor-pointer">
                <span>${escapeHtml(item.term)}</span>
                <span class="text-[11px] text-secondary tabular-nums">(${item.count})</span>
              </button>
            `).join("")}
          </div>
        </div>
      `
      : "";

    const relaxationsHtml = !myCarActive && fallback.relaxations.length > 0
      ? `
        <div class="pt-3 border-t border-outline-variant/60">
          <p class="text-xs font-bold text-on-surface-variant mb-2">${en ? "Broaden your search to see available stock:" : "وسّع بحثك بخطوة واحدة لعرض القطع المتوفرة:"}</p>
          <div class="flex flex-wrap items-center justify-center gap-2">
            ${fallback.relaxations.map((step, idx) => `
              <button type="button" data-relax-index="${idx}" class="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-1.5 rounded-lg border border-outline-variant bg-surface-container-lowest hover:border-primary hover:bg-surface-container-low text-xs font-bold text-on-surface transition-colors cursor-pointer">
                <span class="material-symbols-outlined text-[16px] text-secondary" aria-hidden="true">filter_alt_off</span>
                <span>${escapeHtml(en ? step.labelEn : step.labelAr)}</span>
                <span class="text-[11px] font-extrabold text-emerald-700 tabular-nums">(${step.count} ${en ? "parts" : "قطعة"})</span>
              </button>
            `).join("")}
          </div>
        </div>
      `
      : "";

    const localizedVehicle = formatVehicleDisplay({
      make: activeFilters.make,
      model: activeFilters.model,
      year: activeFilters.year
    }, lang);

    const reqParams = new URLSearchParams();
    if (localizedVehicle) reqParams.set("car", localizedVehicle);
    else if (fallback.customRequestPrefill.car) reqParams.set("car", fallback.customRequestPrefill.car);
    else if (savedCarText) reqParams.set("car", savedCarText);
    if (activeFilters.make) reqParams.set("make", activeFilters.make);
    else if (savedCar?.make) reqParams.set("make", savedCar.make);
    if (activeFilters.model) reqParams.set("model", activeFilters.model);
    else if (savedCar?.model) reqParams.set("model", savedCar.model);
    if (activeFilters.year) reqParams.set("year", activeFilters.year);
    else if (savedCar?.year) reqParams.set("year", savedCar.year);
    if (fallback.customRequestPrefill.part) reqParams.set("part", fallback.customRequestPrefill.part);
    const customRequestHref = `/${reqParams.toString() ? `?${reqParams.toString()}` : ""}#custom-request-section`;

    const waQuery = [fallback.customRequestPrefill.part, localizedVehicle || fallback.customRequestPrefill.car].filter(Boolean).join(" - ") || "قطعة غيار استيراد";
    const waConciergeHref = customRequestHref;

    const relatedHtml = fallback.relatedListings.length > 0
      ? `
        <div class="space-y-3">
          <div class="flex items-center justify-between gap-2">
            <h3 class="font-heading text-sm font-bold text-primary">${en ? "Available parts you may be interested in" : "قطع متوفرة قد تهمك الآن"}</h3>
            <a href="/listing_page" class="text-xs font-bold text-secondary hover:underline">${en ? "Browse all" : "عرض الكل"}</a>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            ${fallback.relatedListings.map(item => {
              const photo = resolveProductThumbnail(item);
              const fallbackPhoto = getPartPlaceholderUrl(item);
              const car = formatVehicleDisplay({ make: item.make, model: item.model, year: item.year }, lang);
              return `
                <a href="/product_info_page?id=${encodeURIComponent(item.id)}" class="flex items-center gap-3 p-3 rounded-xl border border-outline-variant bg-surface hover:border-primary hover:shadow-sm transition-all">
                  <img src="${escapeHtml(photo)}" alt="${escapeHtml(item.partName || "")}" width="64" height="64" loading="lazy" decoding="async" onerror="this.onerror=null;this.src='${escapeHtml(fallbackPhoto)}';" class="w-16 h-16 rounded-lg object-cover border border-outline-variant bg-surface-container-low shrink-0">
                  <div class="min-w-0 flex-1">
                    <p class="text-[11px] font-semibold text-secondary truncate" data-preserve-language>${escapeHtml(car)}</p>
                    <p class="text-xs font-bold text-primary truncate" data-preserve-language>${escapeHtml(item.partName || "")}</p>
                    ${Number(item.price) > 0
                      ? `<p dir="ltr" class="text-xs font-extrabold text-on-surface font-mono tabular-nums mt-1 text-right">${Number(item.price).toLocaleString()} <span class="font-sans text-[10px] font-bold text-secondary">ج.م</span></p>`
                      : `<p class="text-[11px] font-bold text-amber-700 mt-1">السعر عند التواصل</p>`}
                  </div>
                </a>
              `;
            }).join("")}
          </div>
        </div>
      `
      : "";

    const emptyHeading = myCarActive
      ? (en
          ? `No parts currently fit your car (${savedCarText})`
          : `مفيش قطع متاحة دلوقتي تناسب عربيتك (${savedCarText})`)
      : localizedVehicle
      ? (en
          ? `No matching results for ${localizedVehicle}`
          : `لا توجد نتائج مطابقة حالياً لسيارة ${localizedVehicle}`)
      : (en
          ? "No matching results found"
          : "لا توجد نتائج مطابقة لبحثك أو الفلاتر المحددة حالياً");

    const requestCtaLabel = localizedVehicle
      ? (en
          ? `Ask us to find a part for ${localizedVehicle}`
          : `ابعتلنا طلب قطعة لـ ${localizedVehicle}`)
      : (en
          ? "Ask us to find your part"
          : "ابعتلنا طلب البحث عن قطعتك");

    container.dataset.relaxationsJson = JSON.stringify(fallback.relaxations.map(r => r.nextFilters));
    container.innerHTML = `
      <div class="space-y-5">
        <div class="p-6 sm:p-8 text-center bg-surface rounded-xl border border-outline-variant space-y-3" data-preserve-language>
          <span class="material-symbols-outlined text-5xl text-outline" aria-hidden="true">search_off</span>
          <h3 class="font-heading font-bold text-base text-primary">${escapeHtml(emptyHeading)}</h3>
          <p class="text-xs text-on-surface-variant max-w-lg mx-auto">
            ${en
              ? "Try a suggested correction below or relax one filter, or send us the part details and our team will find it and connect you with an approved seller."
              : "جرّب أحد الاقتراحات أدناه أو وسّع التصفية، أو ابعتلنا بيانات القطعة وفريقنا هيدور عليها ويجيبلك عرض من تاجر معتمد."}
          </p>
          ${myCarActive ? `
          <p class="text-xs font-bold text-emerald-800 tabular-nums" data-preserve-language>
            ${en
              ? `The "Fits my car" filter is on: 0 of ${savedCarCounts.total ?? 0} parts match. Clear it to see everything.`
              : `فلتر "يناسب عربيتي" شغال: 0 من ${savedCarCounts.total ?? 0} قطعة مطابقة. شيله عشان تشوف كل القطع.`}
          </p>
          <div class="pt-1">
            <button type="button" data-clear-my-car class="inline-flex items-center justify-center gap-1.5 min-h-[48px] px-5 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-lg transition-colors shadow-sm cursor-pointer">
              <span class="material-symbols-outlined text-[18px]" aria-hidden="true">filter_alt_off</span>
              <span>${en ? "Show all parts (clear my-car filter)" : "شوف كل القطع (إلغاء فلتر عربيتي)"}</span>
            </button>
          </div>` : ""}
          ${didYouMeanHtml}
          ${relaxationsHtml}
          <div class="pt-3 flex flex-wrap items-center justify-center gap-2.5">
            <a href="${escapeHtml(customRequestHref)}" class="inline-flex items-center justify-center gap-1.5 min-h-[48px] px-5 py-2.5 bg-primary text-white text-xs font-bold rounded-lg hover:bg-surface-dark transition-colors shadow-sm">
              <span class="material-symbols-outlined text-[18px]" aria-hidden="true">campaign</span>
              <span>${escapeHtml(requestCtaLabel)}</span>
            </a>
            <a href="${escapeHtml(waConciergeHref)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center justify-center gap-1.5 min-h-[48px] px-4 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-lg transition-colors shadow-sm">
              <span class="material-symbols-outlined text-[16px]" aria-hidden="true">chat</span>
              <span>${en ? "Request this part" : "اطلب القطعة دي"}</span>
            </a>
            <a href="/listing_page" class="inline-flex items-center justify-center min-h-[48px] px-4 py-2.5 border border-outline-variant bg-surface-container-lowest hover:bg-surface-container text-on-surface text-xs font-bold rounded-lg transition-colors">
              ${en ? "Show all verified parts" : "عرض كافة القطع المعتمدة"}
            </a>
          </div>
        </div>
        ${relatedHtml}
      </div>
    `;
  }

  function buildCustomRequestHref(activeFilters, lang = document.documentElement.lang || "ar") {
    const filters = activeFilters || {};
    const savedCar = !filters.make ? loadSavedCarForLoggedInUser() : null;
    const vehicle = {
      make: filters.make || savedCar?.make || "",
      model: filters.model || savedCar?.model || "",
      year: filters.year || savedCar?.year || ""
    };
    const localizedVehicle = formatVehicleDisplay(vehicle, lang);
    const reqParams = new URLSearchParams();
    if (localizedVehicle) reqParams.set("car", localizedVehicle);
    if (vehicle.make) reqParams.set("make", vehicle.make);
    if (vehicle.model) reqParams.set("model", vehicle.model);
    if (vehicle.year) reqParams.set("year", vehicle.year);
    if (filters.engineCC && filters.engineCC !== "all") reqParams.set("engine_cc", filters.engineCC);
    const rawPart = (filters.part || filters.queryText || "").trim();
    const partValue = filters.part && filters.position
      ? formatPartWithPosition(filters.part, filters.position, lang)
      : rawPart;
    if (partValue) reqParams.set("part", partValue);
    return `/${reqParams.toString() ? `?${reqParams.toString()}` : ""}#custom-request-section`;
  }

  function updateCustomRequestLinks(activeFilters) {
    const href = buildCustomRequestHref(activeFilters);
    document.querySelectorAll("a[data-custom-request-link]").forEach(link => {
      link.setAttribute("href", href);
    });
    const expParams = new URLSearchParams();
    const expSavedCar = !activeFilters?.make ? loadSavedCarForLoggedInUser() : null;
    const expMake = activeFilters?.make || expSavedCar?.make || "";
    const expModel = activeFilters?.model || expSavedCar?.model || "";
    const expYear = activeFilters?.year || expSavedCar?.year || "";
    if (expMake) expParams.set("make", expMake);
    if (expModel) expParams.set("model", expModel);
    if (expYear) expParams.set("year", expYear);
    if (activeFilters?.engineCC && activeFilters.engineCC !== "all") expParams.set("engine_cc", activeFilters.engineCC);
    const explorerHref = expParams.toString() ? `/explorer?${expParams.toString()}` : "/explorer";
    document.querySelectorAll("a[data-explorer-link]").forEach(link => {
      link.setAttribute("href", explorerHref);
    });
  }

  function updateFilterSubmitLabel(total) {
    const label = document.querySelector("[data-parts-search-submit-label]");
    if (!label) return;
    const en = document.documentElement.lang === "en";
    label.textContent = Number.isFinite(total)
      ? (en ? `Show results (${total})` : `عرض النتائج (${total})`)
      : (en ? "Show results" : "عرض النتائج");
  }

  function renderCards(listings, activeFilters = null, pageResult = listingPageResult) {
    const container = document.getElementById("listings-container");
    const paginationEl = document.getElementById("listings-pagination");
    const resultsBar = document.getElementById("listings-results-bar");
    const resultsSummary = document.getElementById("listings-results-summary");
    const pageIndicator = document.getElementById("listings-page-indicator");
    const customRequestBanner = document.getElementById("listings-custom-request-banner");
    if (!container) return;
    container.setAttribute("aria-busy", "false");

    const effectiveFilters = activeFilters || { ...getUrlParams(), queryText: getActiveSearchValue() };
    updateCustomRequestLinks(effectiveFilters);
    renderActiveFilterChips(effectiveFilters);
    renderAutoIntentBanner(effectiveFilters);
    renderEngineCCRequiredBanner(effectiveFilters);

    if (!listings || listings.length === 0 || (pageResult && pageResult.total === 0)) {
      if (paginationEl) {
        paginationEl.classList.add("hidden");
        paginationEl.innerHTML = "";
      }
      if (resultsSummary) {
        resultsSummary.textContent = document.documentElement.lang === "en" ? "0 parts" : "0 قطعة متاحة";
      }
      updateFilterSubmitLabel(0);
      if (customRequestBanner) customRequestBanner.classList.add("hidden");
      renderZeroResultState(container, effectiveFilters);
      return;
    }

    if (customRequestBanner) customRequestBanner.classList.remove("hidden");

    const lang = document.documentElement.lang || "ar";
    const totalCount = pageResult ? pageResult.total : listings.length;
    const pageInfo = renderPaginationControls(paginationEl, {
      total: totalCount,
      page: currentPage,
      pageSize: currentPageSize,
      pageSizeOptions: LISTING_PAGE_SIZE_OPTIONS,
      pageSizeSelectId: "listings-page-size",
      lang,
      itemLabelAr: "قطعة",
      itemLabelEn: "parts",
      summaryId: "listings-page-summary",
      prevId: "listings-previous",
      nextId: "listings-next",
      onPageChange: nextPage => {
        currentPage = nextPage;
        syncUrlPageParam(nextPage, false);
        filterLoadedListings({ resetPage: false });
        scrollSectionIntoView(document.getElementById("listings-section"));
      },
      onPageSizeChange: nextSize => {
        currentPageSize = nextSize;
        currentPage = 1;
        syncUrlPageParam(1, false);
        filterLoadedListings({ resetPage: false });
        scrollSectionIntoView(document.getElementById("listings-section"));
      }
    });
    currentPage = pageInfo.page;
    syncUrlPageParam(currentPage, true);

    updateFilterSubmitLabel(totalCount);
    const pageSizeHeader = document.getElementById("listings-page-size-header");
    if (pageSizeHeader) pageSizeHeader.value = String(currentPageSize);
    if (resultsBar && resultsSummary && pageIndicator) {
      resultsSummary.textContent = lang === "en"
        ? `Showing ${pageInfo.start + 1}–${pageInfo.end} of ${totalCount} verified parts`
        : `عرض ${pageInfo.start + 1}–${pageInfo.end} من ${totalCount} قطعة متاحة`;
      pageIndicator.textContent = pageInfo.pageCount > 1
        ? (lang === "en" ? `Page ${pageInfo.page} of ${pageInfo.pageCount}` : `الصفحة ${pageInfo.page} من ${pageInfo.pageCount}`)
        : "";
    }

    const visibleListings = pageResult ? listings : listings.slice(pageInfo.start, pageInfo.end);

    container.innerHTML = visibleListings
      .map((item, idx) => renderMarketplaceProductCard(item, {
        lang,
        index: idx,
        variant: "full",
        isFavourite: isFavouriteListing(item.id),
        isCompared: isInCompareListings(item.id),
        shareUrl: buildListingShareUrl(window.location.origin, item.id)
      }))
      .join("");
    renderRecentlyViewedStrip();
    renderCompareBar();
  }

  // Hook search submission (desktop + mobile inputs + clear buttons + enhanced combobox/voice/overlay kept in sync)
  const searchForm = document.getElementById("header-search-form");
  const searchInput = document.getElementById("header-search-input");
  const searchClearBtn = document.getElementById("header-search-clear-btn");
  const searchVoiceBtn = document.getElementById("header-search-voice-btn");
  const searchVoiceStatus = document.getElementById("header-search-voice-status");
  const mobileSearchForm = document.getElementById("mobile-search-form");
  const mobileSearchInput = document.getElementById("mobile-search-input");
  const mobileSearchClearBtn = document.getElementById("mobile-search-clear-btn");
  const mobileSearchVoiceBtn = document.getElementById("mobile-search-voice-btn");
  const mobileSearchVoiceStatus = document.getElementById("mobile-search-voice-status");
  const sidebarQueryInput = document.querySelector('form[data-parts-search] input[name="q"]');

  function syncSearchInputs(value, sourceInput = null) {
    const nextValue = String(value ?? "");
    if (searchInput && searchInput !== sourceInput) searchInput.value = nextValue;
    if (mobileSearchInput && mobileSearchInput !== sourceInput) mobileSearchInput.value = nextValue;
    if (sidebarQueryInput) sidebarQueryInput.value = nextValue.trim();
    if (searchClearBtn) {
      searchClearBtn.classList.toggle("hidden", nextValue.length === 0);
    }
    if (mobileSearchClearBtn) {
      mobileSearchClearBtn.classList.toggle("hidden", nextValue.length === 0);
    }
  }

  function getActiveSearchValue() {
    return sanitizeQueryInput(mobileSearchInput?.value || searchInput?.value || "");
  }

  function syncSavedCarBar(filters = getUrlParams()) {
    savedCarBar?.setFilterState({
      active: Boolean(filters.fitsMyCar),
      matched: savedCarCounts.matched,
      total: savedCarCounts.total
    });
  }

  function filterLoadedListings({ resetPage = false } = {}) {
    if (resetPage) currentPage = 1;
    const activeFilters = { ...getUrlParams(), queryText: getActiveSearchValue() };
    syncTopFilterBar(activeFilters);
    return refreshListingPage(activeFilters);
  }

  function updateUrlQuery(val) {
    const currentUrl = new URL(window.location.href);
    const cleaned = sanitizeQueryInput(val);
    if (cleaned) {
      currentUrl.searchParams.set("q", cleaned);
    } else {
      currentUrl.searchParams.delete("q");
    }
    currentUrl.searchParams.delete("page");
    window.history.pushState({}, "", currentUrl);
  }

  async function tryRelaxStaleCategoryForQuery(val, result) {
    if (!val || !result || result.total > 0) return false;
    const curParams = getUrlParams();
    if (!curParams.category && !curParams.part && !curParams.position) return false;
    const relaxedParams = { ...curParams, category: "", part: "", position: "", queryText: val };
    const fetchListingPage = await loadFetchListingPage();
    const relaxed = await fetchListingPage(relaxedParams, {
      page: 1,
      perPage: 1,
      favouriteIds: loadFavouriteListings().map(item => item.id)
    }).catch(() => null);
    if (relaxed && relaxed.total > 0) {
      applyStructuredFilters(relaxedParams);
      saveRecentSearch({ ...relaxedParams, query: val });
      return true;
    }
    return false;
  }

  function handleSearchSubmit(e, sourceInput) {
    e.preventDefault();
    const val = sanitizeQueryInput(sourceInput?.value || "");
    sourceInput?.blur?.();
    desktopSearchWidget?.close();
    mobileSearchWidget?.close();
    syncSearchInputs(val, sourceInput);
    updateUrlQuery(val);
    currentPage = 1;
    if (hasLoadedListings) {
      void filterLoadedListings().then(result => {
        if (!result) return;
        void tryRelaxStaleCategoryForQuery(val, result).then(relaxed => {
          if (!relaxed && val && result.total > 0) {
            saveRecentSearch({ ...getUrlParams(), query: val });
          }
        });
      });
    } else {
      if (val) saveRecentSearch({ ...getUrlParams(), query: val });
      loadData();
    }
  }

  let searchInputDebounceTimer = null;
  function scheduleFilterLoadedListings() {
    if (searchInputDebounceTimer !== null) clearTimeout(searchInputDebounceTimer);
    searchInputDebounceTimer = setTimeout(() => {
      searchInputDebounceTimer = null;
      const val = getActiveSearchValue();
      // Avoid thrashing full grid on single-character inputs while autocomplete still updates immediately
      if (val.length === 1) return;
      filterLoadedListings({ resetPage: true });
    }, 150);
  }

  searchInput?.addEventListener("input", () => {
    syncSearchInputs(searchInput.value, searchInput);
    scheduleFilterLoadedListings();
  });
  mobileSearchInput?.addEventListener("input", () => {
    syncSearchInputs(mobileSearchInput.value, mobileSearchInput);
    scheduleFilterLoadedListings();
  });
  searchClearBtn?.addEventListener("click", () => {
    syncSearchInputs("");
    updateUrlQuery("");
    if (hasLoadedListings) {
      filterLoadedListings({ resetPage: true });
    }
    searchInput?.focus();
  });
  mobileSearchClearBtn?.addEventListener("click", () => {
    syncSearchInputs("");
    updateUrlQuery("");
    if (hasLoadedListings) {
      filterLoadedListings({ resetPage: true });
    }
    mobileSearchInput?.focus();
  });
  searchForm?.addEventListener("submit", e => handleSearchSubmit(e, searchInput));
  mobileSearchForm?.addEventListener("submit", e => handleSearchSubmit(e, mobileSearchInput));

  // Wire enhanced autocomplete, recent searches, voice input, and mobile full-screen overlay
  const sharedSearchCallbacks = {
    getListings: () => loadedListings,
    isLoadingListings: () => isFetchingListings,
    onSelectQuery: q => {
      const cleaned = sanitizeQueryInput(q);
      syncSearchInputs(cleaned);
      updateUrlQuery(cleaned);
      currentPage = 1;
      if (hasLoadedListings) {
        void filterLoadedListings({ resetPage: true }).then(result => {
          if (result) void tryRelaxStaleCategoryForQuery(cleaned, result);
        });
      }
    },
    onSelectFilters: next => {
      applyStructuredFilters(next);
    }
  };

  // Enhanced search (autocomplete/voice/overlay) is lazy-loaded after first
  // paint so its ~49KB module stays out of the critical path.
  function initEnhancedSearch() {
    if (desktopSearchWidget || mobileSearchWidget) return;
    import("/src/features/listings/search-bar-enhanced.js").then(({ attachEnhancedSearchBar }) => {
      desktopSearchWidget = attachEnhancedSearchBar({
        form: searchForm,
        input: searchInput,
        clearBtn: searchClearBtn,
        voiceBtn: searchVoiceBtn,
        statusEl: searchVoiceStatus,
        enableMobileOverlay: false,
        ...sharedSearchCallbacks
      });
      mobileSearchWidget = attachEnhancedSearchBar({
        form: mobileSearchForm,
        input: mobileSearchInput,
        clearBtn: mobileSearchClearBtn,
        voiceBtn: mobileSearchVoiceBtn,
        statusEl: mobileSearchVoiceStatus,
        enableMobileOverlay: true,
        ...sharedSearchCallbacks
      });
    }).catch(() => {});
  }
  if ("requestIdleCallback" in window) {
    requestIdleCallback(initEnhancedSearch, { timeout: 2500 });
  } else {
    setTimeout(initEnhancedSearch, 1200);
  }
  searchInput?.addEventListener("focus", initEnhancedSearch, { once: true });
  mobileSearchInput?.addEventListener("focus", initEnhancedSearch, { once: true });

  // Delegated handlers for active filter chips, auto-intent banner, and zero-result recovery
  document.addEventListener("click", e => {
    if (!e.target?.closest?.("[data-clear-all-filters]")) return;
    setTopBarLocationStatus("");
    applyStructuredFilters({
      queryText: "", make: "", model: "", year: "", yearFrom: "", yearTo: "", engineCC: "",
      category: "", part: "", position: "",
      sort: "recommended", partType: "", minPrice: "", maxPrice: "",
      conditionGrade: "", seller: "", verifiedOnly: false, hasPhotos: false,
      governorate: "", favouritesOnly: false, fitsMyCar: false
    });
  });
  document.getElementById("active-filters-bar")?.addEventListener("click", e => {
    const btn = e.target?.closest?.("[data-remove-filter]");
    if (!btn) return;
    const key = btn.getAttribute("data-remove-filter");
    const cur = { ...getUrlParams(), queryText: getActiveSearchValue() };
    if (key === "make") {
      cur.make = "";
      cur.model = "";
      cur.year = "";
      cur.engineCC = "";
    } else if (key === "model") {
      cur.model = "";
      cur.year = "";
      cur.engineCC = "";
    } else if (key === "category") {
      cur.category = "";
      cur.part = "";
      cur.position = "";
    } else if (key === "part") {
      cur.part = "";
      cur.position = "";
    } else if (key === "yearRange") {
      cur.yearFrom = "";
      cur.yearTo = "";
    } else if (key === "priceRange") {
      cur.minPrice = "";
      cur.maxPrice = "";
    } else if (key === "verifiedOnly" || key === "hasPhotos" || key === "fitsMyCar" || key === "favouritesOnly") {
      cur[key] = false;
    } else if (key === "sort") {
      cur.sort = "recommended";
      setTopBarLocationStatus("");
    } else if (key) {
      cur[key] = "";
    }
    applyStructuredFilters(cur);
  });

  document.getElementById("search-intent-banner")?.addEventListener("click", e => {
    const btn = e.target?.closest?.("[data-apply-intent]");
    if (!btn) return;
    const banner = document.getElementById("search-intent-banner");
    try {
      const intent = JSON.parse(banner?.dataset.intentJson || "{}");
      applyStructuredFilters({
        make: intent.make || "",
        model: intent.model || "",
        year: intent.year || "",
        engineCC: intent.engineCC || "",
        category: intent.category || "",
        part: intent.part || "",
        queryText: ""
      });
    } catch {
      // Ignore malformed intent data
    }
  });

  document.getElementById("engine-cc-required-banner")?.addEventListener("click", e => {
    const btn = e.target?.closest?.("[data-pick-required-cc]");
    if (!btn) return;
    const chosenCC = btn.getAttribute("data-pick-required-cc") || "";
    if (!chosenCC) return;
    const cur = { ...getUrlParams(), queryText: getActiveSearchValue() };
    applyStructuredFilters({ ...cur, engineCC: chosenCC });
  });

  document.getElementById("engine-cc-required-banner")?.addEventListener("change", e => {
    const sel = e.target?.closest?.("[data-pick-required-cc-select]");
    if (!sel || !sel.value) return;
    const cur = { ...getUrlParams(), queryText: getActiveSearchValue() };
    applyStructuredFilters({ ...cur, engineCC: sel.value });
  });

  document.getElementById("listings-container")?.addEventListener("click", e => {
    if (e.target?.closest?.("[data-clear-my-car]")) {
      applyStructuredFilters({ fitsMyCar: false });
      return;
    }
    const dymBtn = e.target?.closest?.("[data-did-you-mean]");
    if (dymBtn) {
      const term = dymBtn.getAttribute("data-did-you-mean") || "";
      const cur = getUrlParams();
      saveRecentSearch({ ...cur, query: term });
      applyStructuredFilters({ ...cur, queryText: term });
      return;
    }
    const relaxBtn = e.target?.closest?.("[data-relax-index]");
    if (relaxBtn) {
      const idx = Number.parseInt(relaxBtn.getAttribute("data-relax-index") || "-1", 10);
      const container = document.getElementById("listings-container");
      try {
        const list = JSON.parse(container?.dataset.relaxationsJson || "[]");
        if (idx >= 0 && list[idx]) {
          applyStructuredFilters(list[idx]);
        }
      } catch {
        // Ignore malformed relaxation payload
      }
    }
  });

  window.addEventListener("popstate", () => {
    if (!hasLoadedListings) {
      window.location.reload();
      return;
    }
    const filters = getUrlParams();
    currentPage = parsePageParam(window.location.search);
    currentPageSize = parsePageSizeParam(window.location.search, LISTING_PAGE_SIZE_OPTIONS, LISTINGS_PAGE_SIZE);
    syncSearchInputs(filters.queryText || "");
    syncSidebarFormToFilters(filters);
    syncTopFilterBar(filters);
    filterLoadedListings({ resetPage: false });
  });

  window.addEventListener("seller-language-changed", () => {
    if (mobileSearchForm) {
      mobileSearchForm.dir = document.documentElement.dir || "rtl";
    }
    syncTopFilterBar(getUrlParams());
    if (hasLoadedListings) {
      filterLoadedListings({ resetPage: false });
    }
  });
  if (mobileSearchForm && document.documentElement.dir) {
    mobileSearchForm.dir = document.documentElement.dir;
  }

  // Mobile Navigation Drawer & Slide-Over Filter Drawer
  const listingMenuBtn = document.getElementById("listing-mobile-menu-btn");
  const listingMobileMenu = document.getElementById("listing-mobile-menu");
  if (listingMenuBtn && listingMobileMenu) {
    const setMenuOpen = open => {
      listingMobileMenu.classList.toggle("hidden", !open);
      listingMenuBtn.setAttribute("aria-expanded", String(open));
    };
    listingMenuBtn.addEventListener("click", () => setMenuOpen(listingMobileMenu.classList.contains("hidden")));
    listingMobileMenu.querySelectorAll("a").forEach(a => a.addEventListener("click", () => setMenuOpen(false)));
    document.addEventListener("keydown", e => { if (e.key === "Escape") setMenuOpen(false); });
  }

  const filterAside = document.getElementById("listing-filters-aside");
  const filterBackdrop = document.getElementById("listing-filters-backdrop");
  const filterPanel = document.getElementById("listing-filters-panel");
  const filterOpenBtn = document.getElementById("mobile-filter-open-btn");
  const filterCloseBtn = document.getElementById("mobile-filter-close-btn");
  const filterBadge = document.getElementById("mobile-filter-badge");
  const mobileSortSlot = document.getElementById("mobile-sort-slot");
  const desktopSortSlot = document.getElementById("desktop-sort-slot");
  const mobileLocationBannerSlot = document.getElementById("mobile-location-banner-slot");
  const sidebarLocationBannerSlot = document.getElementById("sidebar-location-banner-slot");
  const sidebarControls = document.getElementById("listing-sidebar-controls");
  const quickChips = document.getElementById("listing-quick-chips");
  const topPartTypeButtons = Array.from(document.querySelectorAll("button[data-top-part-type]"));
  const topMinPriceInput = document.getElementById("top-filter-min-price");
  const topMaxPriceInput = document.getElementById("top-filter-max-price");
  const topNearestBtn = document.getElementById("top-filter-nearest-btn");
  const topNearestLabel = document.getElementById("top-filter-nearest-label");
  const topSortSelect = document.getElementById("top-filter-sort");
  const topConditionSelect = document.getElementById("top-filter-condition");
  const topSellerSelect = document.getElementById("top-filter-seller");
  const topVerifiedBtn = document.getElementById("top-filter-verified-btn");
  const topPhotosBtn = document.getElementById("top-filter-photos-btn");
  const topLocationBanner = document.getElementById("listing-location-banner");
  const topLocationStatus = document.getElementById("top-filter-location-status");
  const locationManualAreaWrap = document.getElementById("location-manual-area-wrap");
  const locationManualAreaSelect = document.getElementById("location-manual-area-select");
  const locationRetryGpsBtn = document.getElementById("location-retry-gps-btn");
  const locationClearBtn = document.getElementById("location-clear-btn");
  const topPriceWrap = document.getElementById("top-filter-price-wrap");
  const topSortWrap = document.getElementById("top-filter-sort-wrap");

  function syncSidebarComboboxPlaceholders() {
    const form = document.querySelector("form[data-parts-search]");
    const pair = form?.__vehicleComboboxPair;
    if (!pair) return;
    const en = document.documentElement.lang === "en";
    if (pair.make?.textInput) {
      pair.make.textInput.placeholder = en ? "Select make..." : "اختر الماركة...";
    }
    if (pair.model?.textInput) {
      pair.model.textInput.placeholder = en ? "Select model..." : "اختر الموديل...";
    }
  }

  function scheduleComboboxPlaceholderSync() {
    syncSidebarComboboxPlaceholders();
    requestAnimationFrame(syncSidebarComboboxPlaceholders);
    setTimeout(syncSidebarComboboxPlaceholders, 0);
  }

  function syncLocationBannerHost() {
    if (!topLocationBanner) return;
    const isDesktop = window.innerWidth >= 1024;
    const isDrawerOpen = Boolean(filterPanel?.classList?.contains("is-mobile-drawer"));
    const host = (isDesktop || isDrawerOpen) ? sidebarLocationBannerSlot : mobileLocationBannerSlot;
    if (host && topLocationBanner.parentNode !== host) host.appendChild(topLocationBanner);
    const hidden = topLocationBanner.classList.contains("hidden");
    topLocationBanner.className = (hidden ? "hidden " : "")
      + ((isDesktop || isDrawerOpen)
        ? "mt-1 rounded-lg border border-outline-variant/60 bg-surface-container-low p-2.5 space-y-2"
        : "mb-1 rounded-xl border border-outline-variant bg-surface p-3 shadow-sm space-y-2");
  }

  const SIDEBAR_COLLAPSED_STORAGE_KEY = "souq_listing_sidebar_collapsed_v1";
  const listingMainGrid = document.getElementById("listing-main-grid");
  const desktopSidebarCollapseBtn = document.getElementById("desktop-sidebar-collapse-btn");
  const desktopSidebarExpandBtn = document.getElementById("desktop-sidebar-expand-btn");
  const desktopFilterBadge = document.getElementById("desktop-filter-badge");

  function readSidebarCollapsedPref() {
    try {
      return localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === "1";
    } catch {
      return false;
    }
  }

  function applyDesktopSidebarCollapsed(collapsed, { persist = true, focusTarget = false } = {}) {
    const isCollapsed = Boolean(collapsed);
    listingMainGrid?.classList.toggle("is-sidebar-collapsed", isCollapsed);
    desktopSidebarCollapseBtn?.setAttribute("aria-expanded", String(!isCollapsed));
    if (desktopSidebarExpandBtn) {
      desktopSidebarExpandBtn.setAttribute("aria-expanded", String(!isCollapsed));
      desktopSidebarExpandBtn.classList.toggle("lg:inline-flex", isCollapsed);
    }
    if (persist) {
      try {
        if (isCollapsed) localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, "1");
        else localStorage.removeItem(SIDEBAR_COLLAPSED_STORAGE_KEY);
      } catch {}
    }
    if (focusTarget) {
      (isCollapsed ? desktopSidebarExpandBtn : desktopSidebarCollapseBtn)?.focus?.();
    }
  }

  desktopSidebarCollapseBtn?.addEventListener("click", () => {
    applyDesktopSidebarCollapsed(true, { persist: true, focusTarget: true });
  });
  desktopSidebarExpandBtn?.addEventListener("click", () => {
    applyDesktopSidebarCollapsed(false, { persist: true, focusTarget: true });
  });
  applyDesktopSidebarCollapsed(readSidebarCollapsedPref(), { persist: false, focusTarget: false });

  function syncResponsiveFilterLayout() {
    const isDesktop = window.innerWidth >= 1024;
    if (isDesktop) {
      if (desktopSortSlot && topSortWrap && topSortWrap.parentNode !== desktopSortSlot) {
        desktopSortSlot.appendChild(topSortWrap);
      }
      filterAside?.classList.remove("hidden");
      filterBackdrop?.classList.add("hidden");
      filterPanel?.classList.remove("is-mobile-drawer");
      filterPanel?.removeAttribute("role");
      filterPanel?.removeAttribute("aria-modal");
      filterOpenBtn?.setAttribute("aria-expanded", "false");
      unlockPageScroll("listing-filter-drawer");
    } else {
      if (mobileSortSlot && topSortWrap && topSortWrap.parentNode !== mobileSortSlot) {
        mobileSortSlot.appendChild(topSortWrap);
      }
      if (!filterPanel?.classList?.contains("is-mobile-drawer")) {
        filterAside?.classList.add("hidden");
      }
    }
    syncLocationBannerHost();
  }

  function updateMobileFilterBadge() {
    const f = getUrlParams();
    const count = [
      f.make, f.model, f.year, f.yearFrom, f.yearTo, f.engineCC, f.category, f.part, f.position,
      f.partType, f.minPrice, f.maxPrice, f.conditionGrade, f.seller, f.governorate,
      f.verifiedOnly ? "1" : "", f.hasPhotos ? "1" : "", f.favouritesOnly ? "1" : "", f.fitsMyCar ? "1" : ""
    ].filter(Boolean).length;
    for (const badge of [filterBadge, desktopFilterBadge]) {
      if (!badge) continue;
      badge.textContent = String(count);
      badge.classList.toggle("hidden", count === 0);
    }
  }

  let filterDrawerReturnFocus = null;
  function setMobileFiltersOpen(open) {
    if (!filterAside || !filterPanel || !filterBackdrop) return;
    if (window.innerWidth >= 1024) return;
    syncResponsiveFilterLayout();
    filterAside.classList.toggle("hidden", !open);
    filterBackdrop.classList.toggle("hidden", !open);
    filterPanel.classList.toggle("is-mobile-drawer", open);
    if (open) {
      filterPanel.setAttribute("role", "dialog");
      filterPanel.setAttribute("aria-modal", "true");
      filterPanel.setAttribute("aria-label", document.documentElement.lang === "en" ? "Filters" : "الفلاتر");
    } else {
      filterPanel.removeAttribute("role");
      filterPanel.removeAttribute("aria-modal");
    }
    filterOpenBtn?.setAttribute("aria-expanded", String(open));
    syncLocationBannerHost();
    if (open) {
      filterDrawerReturnFocus = document.activeElement;
      lockPageScroll("listing-filter-drawer");
      scheduleComboboxPlaceholderSync();
      filterCloseBtn?.focus();
    } else {
      unlockPageScroll("listing-filter-drawer");
      if (filterDrawerReturnFocus && document.contains(filterDrawerReturnFocus)) {
        filterDrawerReturnFocus.focus();
      }
      filterDrawerReturnFocus = null;
    }
  }

  function readAllFiltersFromUi() {
    const form = document.querySelector("form[data-parts-search]");
    const activeTypeBtn = topPartTypeButtons.find(btn => btn.getAttribute("aria-pressed") === "true");
    const partType = normalizePartTypeFilter(activeTypeBtn?.getAttribute("data-top-part-type") || "");
    const rawCondition = topConditionSelect?.value ?? "";
    return {
      queryText: getActiveSearchValue(),
      make: String(form?.elements?.make?.value || "").trim(),
      model: String(form?.elements?.model?.value || "").trim(),
      year: String(form?.elements?.year?.value || "").trim(),
      yearFrom: String(document.getElementById("filter-year-from")?.value || "").trim(),
      yearTo: String(document.getElementById("filter-year-to")?.value || "").trim(),
      category: String(form?.elements?.category?.value || "").trim(),
      part: String(form?.elements?.part?.value || "").trim(),
      position: String(form?.elements?.position?.value || "").trim(),
      engineCC: String(form?.elements?.engine_cc?.value || "").trim(),
      partType,
      minPrice: topMinPriceInput?.value ?? "",
      maxPrice: topMaxPriceInput?.value ?? "",
      seller: String(topSellerSelect?.value || "").trim(),
      conditionGrade: partType === "new" ? "" : normalizeConditionGradeFilter(rawCondition),
      verifiedOnly: topVerifiedBtn?.getAttribute("aria-pressed") === "true",
      hasPhotos: topPhotosBtn?.getAttribute("aria-pressed") === "true",
      governorate: String(document.getElementById("top-filter-governorate")?.value || "").trim(),
      favouritesOnly: document.getElementById("top-filter-favourites-btn")?.getAttribute("aria-pressed") === "true",
      fitsMyCar: getUrlParams().fitsMyCar,
      sort: normalizeSortOption(topSortSelect?.value)
    };
  }

  filterOpenBtn?.addEventListener("click", () => setMobileFiltersOpen(true));
  filterCloseBtn?.addEventListener("click", () => setMobileFiltersOpen(false));
  filterBackdrop?.addEventListener("click", () => setMobileFiltersOpen(false));
  document.addEventListener("keydown", e => {
    const drawerOpen = filterPanel?.classList.contains("is-mobile-drawer");
    if (e.key === "Escape" && drawerOpen) setMobileFiltersOpen(false);
    if (e.key === "Tab" && drawerOpen && filterPanel) {
      const focusables = [...filterPanel.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])')]
        .filter(el => el.offsetParent !== null);
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  });
  document.querySelector("form[data-parts-search]")?.addEventListener("change", syncFilterSubmitState);
  document.querySelector("form[data-parts-search]")?.addEventListener("input", syncFilterSubmitState);
  document.querySelector("form[data-parts-search]")?.addEventListener("parts-search-hydrated", syncFilterSubmitState);
  syncFilterSubmitState();

  // Run in document bubble phase so parts-search-ui.js validates Engine CC before we handle submit
  document.addEventListener("submit", e => {
    const targetForm = e.target;
    if (!targetForm?.matches?.("form[data-parts-search]")) return;
    if (e.defaultPrevented) return;
    e.preventDefault();
    const nextFilters = readAllFiltersFromUi();
    applyStructuredFilters(nextFilters);
    setMobileFiltersOpen(false);
    updateMobileFilterBadge();
    const scrollTarget = (!document.getElementById("active-filters-bar")?.classList.contains("hidden") && document.getElementById("active-filters-bar"))
      || (!document.getElementById("listings-results-bar")?.classList.contains("hidden") && document.getElementById("listings-results-bar"))
      || document.getElementById("listings-container")
      || document.getElementById("listings-section");
    scrollTarget?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  });
  window.addEventListener("resize", syncResponsiveFilterLayout);
  syncResponsiveFilterLayout();
  updateMobileFilterBadge();

  document.getElementById("listing-bottom-search-btn")?.addEventListener("click", () => {
    if (mobileSearchWidget?.openMobileOverlay) {
      mobileSearchWidget.openMobileOverlay();
    } else {
      mobileSearchInput?.focus();
    }
  });

  // Refresh immediately if another tab (e.g. Admin or Seller Dashboard) approves/edits listings
  function refreshIfInvalidatedAcrossTabs() {
    if (isFetchingListings) return;
    try {
      const invalidatedAt = Number(localStorage.getItem(APPROVED_LISTINGS_INVALIDATED_AT_KEY) || 0);
      if (invalidatedAt > lastLoadedListingsAt) {
        void loadData({ forceRefresh: true });
      }
    } catch {
      // Ignore storage access restrictions
    }
  }

  window.addEventListener("storage", event => {
    if (event.key === APPROVED_LISTINGS_INVALIDATED_AT_KEY) {
      void loadData({ forceRefresh: true });
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      refreshIfInvalidatedAcrossTabs();
    }
  });

  const BUYER_LOCATION_STORAGE_KEY = "souq_buyer_location_v1";

  function saveBuyerLocation(loc) {
    if (!isValidCoordinatePair(loc)) return;
    try {
      localStorage.setItem(BUYER_LOCATION_STORAGE_KEY, JSON.stringify({
        lat: Number(loc.lat),
        lng: Number(loc.lng),
        areaId: String(loc.areaId || ""),
        labelAr: String(loc.labelAr || ""),
        labelEn: String(loc.labelEn || ""),
        source: String(loc.source || "manual")
      }));
    } catch {
      // Ignore storage access restrictions
    }
  }

  function clearSavedBuyerLocation() {
    buyerLocation = null;
    try {
      localStorage.removeItem(BUYER_LOCATION_STORAGE_KEY);
    } catch {
      // Ignore storage access restrictions
    }
    if (locationManualAreaSelect) locationManualAreaSelect.value = "";
  }

  function restoreSavedBuyerLocation() {
    try {
      const raw = localStorage.getItem(BUYER_LOCATION_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!isValidCoordinatePair(parsed)) return null;
      return {
        lat: Number(parsed.lat),
        lng: Number(parsed.lng),
        areaId: String(parsed.areaId || ""),
        labelAr: String(parsed.labelAr || ""),
        labelEn: String(parsed.labelEn || ""),
        source: String(parsed.source || "manual")
      };
    } catch {
      return null;
    }
  }

  function populateManualAreaSelect() {
    if (!locationManualAreaSelect) return;
    const en = document.documentElement.lang === "en";
    const greaterCairo = EGYPT_AREA_COORDINATES.filter(a => a.group === "greater_cairo");
    const governorates = EGYPT_AREA_COORDINATES.filter(a => a.group === "governorate");
    const currentValue = buyerLocation?.areaId || locationManualAreaSelect.value || "";

    locationManualAreaSelect.innerHTML = [
      `<option value="">${escapeHtml(en ? "Choose area or governorate..." : "اختر المنطقة أو المحافظة...")}</option>`,
      `<optgroup label="${escapeHtml(en ? "Greater Cairo" : "القاهرة الكبرى")}">`,
      ...greaterCairo.map(a => `<option value="${escapeHtml(a.id)}">${escapeHtml(en ? a.en : a.ar)}</option>`),
      `</optgroup>`,
      `<optgroup label="${escapeHtml(en ? "Governorates" : "باقي المحافظات")}">`,
      ...governorates.map(a => `<option value="${escapeHtml(a.id)}">${escapeHtml(en ? a.en : a.ar)}</option>`),
      `</optgroup>`
    ].join("");
    locationManualAreaSelect.value = currentValue;
  }

  function setTopBarLocationStatus(
    message = "",
    isError = false,
    { showManualPicker = false, showRetryGps = false } = {}
  ) {
    const en = document.documentElement.lang === "en";
    topBarLocationStatusMessage = String(message || "").trim();
    topBarLocationStatusIsError = Boolean(isError);
    if (!topLocationBanner || !topLocationStatus) return;

    const areaLabelEl = document.getElementById("location-manual-area-label");
    if (areaLabelEl) areaLabelEl.textContent = en ? "Or select your area:" : "أو اختر منطقتك:";
    const retryGpsLabelEl = document.getElementById("location-retry-gps-label");
    if (retryGpsLabelEl) retryGpsLabelEl.textContent = en ? "Use GPS" : "تحديد تلقائي (GPS)";
    const clearLabelEl = document.getElementById("location-clear-label");
    if (clearLabelEl) clearLabelEl.textContent = en ? "Clear location" : "مسح الموقع";

    if (!topBarLocationStatusMessage && !showManualPicker) {
      topLocationBanner.classList.add("hidden");
      topLocationStatus.textContent = "";
      locationManualAreaWrap?.classList.add("hidden");
      locationRetryGpsBtn?.classList.add("hidden");
      locationClearBtn?.classList.add("hidden");
      return;
    }

    topLocationStatus.textContent = topBarLocationStatusMessage;
    topLocationStatus.className = isError
      ? "text-[11px] font-bold text-amber-800"
      : "text-[11px] font-semibold text-emerald-800";
    if (locationManualAreaWrap) {
      locationManualAreaWrap.classList.toggle("hidden", !showManualPicker);
      if (showManualPicker) populateManualAreaSelect();
    }
    if (locationRetryGpsBtn) {
      locationRetryGpsBtn.classList.toggle("hidden", !showRetryGps);
    }
    if (locationClearBtn) {
      locationClearBtn.classList.toggle("hidden", !buyerLocation);
    }
    topLocationBanner.classList.remove("hidden");
    syncLocationBannerHost();
  }

  function syncTopFilterBar(filters = getUrlParams()) {
    const en = document.documentElement.lang === "en";
    const partType = normalizePartTypeFilter(filters.partType);
    const sort = normalizeSortOption(filters.sort);
    const conditionGrade = partType === "new" ? "" : normalizeConditionGradeFilter(filters.conditionGrade);
    const seller = String(filters.seller || "").trim();
    const verifiedOnly = normalizeBooleanFilter(filters.verifiedOnly);
    const hasPhotos = normalizeBooleanFilter(filters.hasPhotos);
    const minPrice = filters.minPrice ? String(filters.minPrice) : "";
    const maxPrice = filters.maxPrice ? String(filters.maxPrice) : "";

    topPartTypeButtons.forEach(btn => {
      const val = btn.getAttribute("data-top-part-type") || "";
      const active = val === partType;
      btn.setAttribute("aria-pressed", String(active));
      if (!/\(\d+\)/.test(btn.textContent || "")) {
        btn.textContent = val === "used"
          ? (en ? "Imported" : "استيراد")
          : val === "new"
            ? (en ? "New" : "جديد")
            : (en ? "All" : "الكل");
      }
      btn.className = active
        ? "relative inline-flex items-center justify-center h-8 px-2.5 sm:px-3 rounded-full text-xs font-bold bg-zinc-900 text-white transition-colors cursor-pointer whitespace-nowrap after:content-[''] after:absolute after:-inset-y-1 after:inset-x-0 md:after:hidden"
        : "relative inline-flex items-center justify-center h-8 px-2.5 sm:px-3 rounded-full border border-outline-variant bg-white text-xs font-bold text-on-surface-variant hover:text-on-surface transition-colors cursor-pointer whitespace-nowrap after:content-[''] after:absolute after:-inset-y-1 after:inset-x-0 md:after:hidden";
    });

    const priceLabelEl = document.getElementById("top-filter-price-label");
    if (priceLabelEl) priceLabelEl.textContent = en ? "Price:" : "السعر:";
    const priceFromEl = document.getElementById("top-filter-price-from-label");
    if (priceFromEl) priceFromEl.textContent = en ? "Price from" : "السعر من";
    const priceToEl = document.getElementById("top-filter-price-to-label");
    if (priceToEl) priceToEl.textContent = en ? "To" : "إلى";

    const hasPriceFilter = Boolean(minPrice || maxPrice);
    if (topPriceWrap) {
      topPriceWrap.className = hasPriceFilter
        ? "grid grid-cols-2 gap-2 rounded-lg ring-1 ring-zinc-900/30 p-1.5 -m-1.5"
        : "grid grid-cols-2 gap-2";
    }
    if (topMinPriceInput) {
      topMinPriceInput.placeholder = en ? "Min" : "الأدنى";
      if (document.activeElement !== topMinPriceInput) topMinPriceInput.value = minPrice;
    }
    if (topMaxPriceInput) {
      topMaxPriceInput.placeholder = en ? "Max" : "الأعلى";
      if (document.activeElement !== topMaxPriceInput) topMaxPriceInput.value = maxPrice;
    }

    if (topNearestBtn && topNearestLabel) {
      const nearestActive = sort === "nearest";
      topNearestBtn.setAttribute("aria-pressed", String(nearestActive));
      topNearestLabel.textContent = en ? "Nearest seller" : "الأقرب لموقعي";
      topNearestBtn.className = nearestActive
        ? "w-full inline-flex items-center justify-center gap-1.5 min-h-[48px] px-3 py-2 rounded-lg bg-zinc-900 text-sm font-bold text-white transition-colors cursor-pointer"
        : "w-full inline-flex items-center justify-center gap-1.5 min-h-[48px] px-3 py-2 rounded-lg border border-outline-variant bg-white hover:bg-surface-container-low text-sm font-bold text-on-surface transition-colors cursor-pointer";
    }

    if (topSortWrap) {
      const sortActive = sort !== "recommended";
      topSortWrap.className = sortActive
        ? "inline-flex items-center gap-1.5 bg-zinc-900 border border-zinc-900 rounded-xl px-2.5 min-h-[46px] text-xs font-bold text-white transition-colors [&_select]:text-white"
        : "inline-flex items-center gap-1.5 bg-white border border-outline-variant rounded-xl px-2.5 min-h-[46px] text-xs font-bold text-on-surface transition-colors";
    }
    if (topSortSelect) {
      const opts = topSortSelect.options;
      if (opts[0]) opts[0].textContent = en ? "Sort: Recommended" : "الترتيب: الأنسب";
      if (opts[1]) opts[1].textContent = en ? "Newest first" : "الأحدث";
      if (opts[2]) opts[2].textContent = en ? "With photos first" : "بصور أولاً";
      if (opts[3]) opts[3].textContent = en ? "Price: Low to High" : "السعر: من الأقل للأعلى";
      if (opts[4]) opts[4].textContent = en ? "Price: High to Low" : "السعر: من الأعلى للأقل";
      if (opts[5]) opts[5].textContent = en ? "Nearest seller" : "الأقرب لموقعي";
      topSortSelect.value = sort;
    }

    if (topConditionSelect) {
      const opts = topConditionSelect.options;
      if (opts[0]) opts[0].textContent = en ? "All conditions" : "كل الحالات";
      if (opts[1]) opts[1].textContent = en ? "Like New" : "ممتازة (كسر زيرو)";
      if (opts[2]) opts[2].textContent = en ? "Very Good" : "جيدة جداً";
      if (opts[3]) opts[3].textContent = en ? "Good (Used)" : "جيدة (اقتصادية)";
      topConditionSelect.value = conditionGrade;
      const condDisabled = partType === "new";
      topConditionSelect.disabled = condDisabled;
      const condActive = Boolean(conditionGrade) && !condDisabled;
      topConditionSelect.className = condActive
        ? "mt-1 w-full min-h-[48px] rounded-lg border border-zinc-900 bg-zinc-50 px-3 py-2 text-base lg:text-sm font-bold text-on-surface cursor-pointer transition-colors"
        : "mt-1 w-full min-h-[48px] rounded-lg border border-outline-variant bg-white px-3 py-2 text-base lg:text-sm font-bold text-on-surface cursor-pointer transition-colors";
      topConditionSelect.classList.toggle("opacity-50", condDisabled);
    }

    if (topSellerSelect) {
      if (topSellerSelect.options[0]) {
        topSellerSelect.options[0].textContent = en ? "All sellers" : "كل التجار";
      }
      if (seller && ![...topSellerSelect.options].some(o => o.value === seller)) {
        const fallbackLabel = sellerNameByKey.get(seller)
          || (seller.startsWith("name:") ? seller.slice(5) : (en ? "Selected seller" : "تاجر محدد"));
        topSellerSelect.add(new Option(fallbackLabel, seller, true, true));
      }
      topSellerSelect.value = seller;
      topSellerSelect.className = seller
        ? "mt-1 w-full min-h-[48px] rounded-lg border border-zinc-900 bg-zinc-50 px-3 py-2 text-base lg:text-sm font-bold text-on-surface cursor-pointer transition-colors truncate"
        : "mt-1 w-full min-h-[48px] rounded-lg border border-outline-variant bg-white px-3 py-2 text-base lg:text-sm font-bold text-on-surface cursor-pointer transition-colors truncate";
    }

    const syncToggleBtn = (btn, labelEl, active, arText, enText, variant = "chip") => {
      if (!btn) return;
      btn.setAttribute("aria-pressed", String(active));
      if (labelEl) labelEl.textContent = en ? enText : arText;
      const shape = variant === "sidebar"
        ? "w-full inline-flex items-center gap-2 min-h-[48px] px-3 py-2 rounded-lg text-sm"
        : "relative inline-flex items-center gap-1 h-8 px-2.5 sm:px-3 rounded-full text-xs whitespace-nowrap shrink-0 after:content-[''] after:absolute after:-inset-y-1 after:inset-x-0 md:after:hidden";
      btn.className = active
        ? `${shape} font-bold bg-zinc-900 text-white transition-colors cursor-pointer`
        : `${shape} font-bold border border-outline-variant bg-white text-on-surface hover:bg-surface-container-low transition-colors cursor-pointer`;
      const icon = btn.querySelector(".material-symbols-outlined");
      if (icon && variant === "chip") {
        if (btn.id === "top-filter-favourites-btn") {
          icon.className = `material-symbols-outlined text-[15px] ${active ? "text-red-400" : "text-red-700"}`;
          icon.style.fontVariationSettings = active ? '"FILL" 1' : '"FILL" 0';
        } else if (btn.id === "top-filter-photos-btn") {
          icon.className = `material-symbols-outlined text-[15px] ${active ? "text-white" : "text-zinc-700"}`;
        }
      }
    };

    syncToggleBtn(topVerifiedBtn, null, verifiedOnly, "تاجر موثق", "Verified seller", "sidebar");
    syncToggleBtn(topPhotosBtn, null, hasPhotos, "بصور", "With photos");
    const govSelect = document.getElementById("top-filter-governorate");
    if (govSelect) {
      const govVal = String(filters.governorate || "").trim();
      if (govVal && ![...govSelect.options].some(o => o.value === govVal)) {
        const gov = LISTING_GOVERNORATES.find(g => g.id === govVal);
        govSelect.add(new Option(en ? (gov?.en || govVal) : (gov?.ar || govVal), govVal, true, true));
        govSelect.classList.remove("hidden");
      }
      govSelect.value = govVal;
      govSelect.className = govVal
        ? "mt-1 w-full min-h-[48px] rounded-lg border border-zinc-900 bg-zinc-50 px-3 py-2 text-base lg:text-sm font-bold text-on-surface cursor-pointer transition-colors truncate"
        : "mt-1 w-full min-h-[48px] rounded-lg border border-outline-variant bg-white px-3 py-2 text-base lg:text-sm font-bold text-on-surface cursor-pointer transition-colors truncate";
    }
    syncToggleBtn(
      document.getElementById("top-filter-favourites-btn"),
      null,
      normalizeBooleanFilter(filters.favouritesOnly),
      "المفضلة",
      "Favourites"
    );
    if (desktopSidebarCollapseBtn) {
      const collapseTitle = en ? "Hide filters" : "إخفاء الفلاتر";
      desktopSidebarCollapseBtn.setAttribute("aria-label", collapseTitle);
      desktopSidebarCollapseBtn.setAttribute("title", collapseTitle);
    }
    const expandLabelEl = desktopSidebarExpandBtn?.querySelector("[data-sidebar-expand-label]");
    if (expandLabelEl) expandLabelEl.textContent = en ? "Show filters" : "إظهار الفلاتر";

    if (sort === "nearest" && !buyerLocation && !topBarLocationStatusMessage) {
      setTopBarLocationStatus(
        en ? "Choose your area or tap GPS to sort listings by nearest seller." : "اختر منطقتك أو اضغط تحديد الموقع لترتيب النتائج حسب الأقرب إليك.",
        false,
        { showManualPicker: true, showRetryGps: true }
      );
    } else if (sort === "nearest" && buyerLocation && !topBarLocationStatusMessage) {
      const areaName = en ? buyerLocation.labelEn : buyerLocation.labelAr;
      setTopBarLocationStatus(
        areaName
          ? (en ? `Sorted by nearest seller to ${areaName}.` : `تم ترتيب النتائج حسب الأقرب إلى: ${areaName}.`)
          : (en ? "Sorted by nearest seller to your location." : "تم ترتيب النتائج حسب أقرب تاجر لموقعك."),
        false,
        { showManualPicker: true, showRetryGps: buyerLocation.source !== "gps" }
      );
    }

    scheduleComboboxPlaceholderSync();
  }

  function requestTopBarGeolocation() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation || typeof navigator.geolocation.getCurrentPosition !== "function") {
        reject(new Error("GEOLOCATION_UNSUPPORTED"));
        return;
      }
      navigator.geolocation.getCurrentPosition(
        pos => {
          const lat = Number(pos?.coords?.latitude);
          const lng = Number(pos?.coords?.longitude);
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
            reject(new Error("GEOLOCATION_INVALID"));
            return;
          }
          resolve({ lat, lng, source: "gps" });
        },
        err => reject(err),
        { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 }
      );
    });
  }

  async function ensureSellerLocationsLoaded() {
    if (sellerLocationsLoaded) return sellerLocationsById;
    const lang = document.documentElement.lang === "en" ? "en" : "ar";
    try {
      const res = await fetch(apiUrl(`/api/sellers/map-locations?lang=${encodeURIComponent(lang)}`), {
        headers: { Accept: "application/json" }
      });
      const payload = await res.json().catch(() => ({}));
      if (payload?.locations && typeof payload.locations === "object") {
        sellerLocationsById = payload.locations;
      }
      sellerLocationsLoaded = true;
    } catch {
      sellerLocationsLoaded = true;
    }
    return sellerLocationsById;
  }

  function hasAnyResolvableSellerCoords() {
    if (Object.keys(sellerLocationsById || {}).length > 0) return true;
    return (loadedListings || []).some(item =>
      Boolean(resolveEgyptLocationCoordinates(item?.sellerLocation || item?.seller_location || ""))
    );
  }

  async function activateNearestSellerSort(previousSort = "recommended", { forceGps = false } = {}) {
    const en = document.documentElement.lang === "en";
    if (topNearestBtn) topNearestBtn.disabled = true;
    if (locationRetryGpsBtn) locationRetryGpsBtn.disabled = true;
    setTopBarLocationStatus(
      en ? "Locating nearest sellers..." : "جاري تحديد موقعك والبحث عن أقرب التجار...",
      false,
      { showManualPicker: false, showRetryGps: false }
    );

    try {
      const [coords] = await Promise.all([
        !forceGps && isValidCoordinatePair(buyerLocation)
          ? Promise.resolve(buyerLocation)
          : requestTopBarGeolocation(),
        ensureSellerLocationsLoaded()
      ]);
      buyerLocation = coords;
      saveBuyerLocation(coords);
      const areaName = en ? coords.labelEn : coords.labelAr;
      const hasCoords = hasAnyResolvableSellerCoords();
      setTopBarLocationStatus(
        hasCoords
          ? (areaName
              ? (en ? `Sorted by nearest seller to ${areaName}.` : `تم ترتيب النتائج حسب الأقرب إلى: ${areaName}.`)
              : (en ? "Sorted by nearest seller to your location." : "تم ترتيب النتائج حسب أقرب تاجر لموقعك."))
          : (en ? "Your location is set. Seller map coordinates are currently unavailable." : "تم تحديد موقعك. إحداثيات مواقع التجار غير متوفرة حالياً."),
        false,
        { showManualPicker: true, showRetryGps: coords.source !== "gps" }
      );
      applyStructuredFilters({ sort: "nearest" });
    } catch (err) {
      const code = err?.code;
      const msg = code === 1
        ? (en
            ? "Automatic browser location is blocked or denied. Allow location access or choose your area below to sort by nearest seller:"
            : "تم رفض أو حظر إذن الموقع التلقائي في المتصفح. يمكنك السماح بالموقع أو اختيار منطقتك مباشرة للترتيب حسب الأقرب:")
        : (en
            ? "Could not detect GPS location automatically. Choose your area below to sort by nearest seller:"
            : "تعذر تحديد موقعك تلقائياً حالياً. اختر منطقتك أدناه لترتيب النتائج حسب الأقرب:");
      setTopBarLocationStatus(msg, true, { showManualPicker: true, showRetryGps: true });
      if (topSortSelect && !buyerLocation) {
        topSortSelect.value = previousSort === "nearest" ? "recommended" : previousSort;
      }
      if (!buyerLocation && getUrlParams().sort === "nearest") {
        applyStructuredFilters({ sort: previousSort === "nearest" ? "recommended" : previousSort });
      }
    } finally {
      if (topNearestBtn) topNearestBtn.disabled = false;
      if (locationRetryGpsBtn) locationRetryGpsBtn.disabled = false;
    }
  }

  async function applyManualAreaSelection(areaId) {
    const en = document.documentElement.lang === "en";
    const resolved = resolveEgyptAreaById(areaId);
    if (!resolved) return;
    buyerLocation = { ...resolved, source: "manual" };
    saveBuyerLocation(buyerLocation);
    await ensureSellerLocationsLoaded();
    const areaName = en ? resolved.labelEn : resolved.labelAr;
    setTopBarLocationStatus(
      en ? `Sorted by nearest seller to ${areaName}.` : `تم ترتيب النتائج حسب الأقرب إلى: ${areaName}.`,
      false,
      { showManualPicker: true, showRetryGps: true }
    );
    applyStructuredFilters({ sort: "nearest" });
  }

  locationManualAreaSelect?.addEventListener("change", () => {
    const val = String(locationManualAreaSelect?.value || "").trim();
    if (val) void applyManualAreaSelection(val);
  });

  locationRetryGpsBtn?.addEventListener("click", () => {
    void activateNearestSellerSort(getUrlParams().sort, { forceGps: true });
  });

  locationClearBtn?.addEventListener("click", () => {
    clearSavedBuyerLocation();
    setTopBarLocationStatus("");
    if (getUrlParams().sort === "nearest") {
      applyStructuredFilters({ sort: "recommended" });
    } else if (hasLoadedListings) {
      filterLoadedListings({ resetPage: false });
    }
  });

  const handleFilterControlClick = e => {
    const partTypeBtn = e.target?.closest?.("button[data-top-part-type]");
    if (partTypeBtn) {
      const nextType = partTypeBtn.getAttribute("data-top-part-type") || "";
      applyStructuredFilters({
        partType: nextType,
        ...(nextType === "new" ? { conditionGrade: "" } : {})
      });
      return;
    }

    if (e.target?.closest?.("#top-filter-nearest-btn")) {
      const curSort = getUrlParams().sort;
      if (curSort === "nearest" && buyerLocation) {
        setTopBarLocationStatus("");
        applyStructuredFilters({ sort: "recommended" });
      } else {
        void activateNearestSellerSort(curSort);
      }
      return;
    }

    if (e.target?.closest?.("#top-filter-verified-btn")) {
      applyStructuredFilters({ verifiedOnly: !getUrlParams().verifiedOnly });
      return;
    }

    if (e.target?.closest?.("#top-filter-photos-btn")) {
      applyStructuredFilters({ hasPhotos: !getUrlParams().hasPhotos });
      return;
    }

    if (e.target?.closest?.("#top-filter-favourites-btn")) {
      applyStructuredFilters({ favouritesOnly: !getUrlParams().favouritesOnly });
    }
  };
  sidebarControls?.addEventListener("click", handleFilterControlClick);
  quickChips?.addEventListener("click", handleFilterControlClick);

  document.getElementById("listings-page-size-header")?.addEventListener("change", e => {
    const nextSize = Number(e.target?.value);
    if (!LISTING_PAGE_SIZE_OPTIONS.includes(nextSize)) return;
    currentPageSize = nextSize;
    currentPage = 1;
    syncUrlPageParam(1, false);
    filterLoadedListings({ resetPage: false });
  });

  topSortSelect?.addEventListener("change", () => {
    const nextSort = normalizeSortOption(topSortSelect?.value);
    const prevSort = getUrlParams().sort;
    if (nextSort === "nearest" && !buyerLocation) {
      void activateNearestSellerSort(prevSort);
      return;
    }
    if (nextSort === "nearest" && buyerLocation) {
      void ensureSellerLocationsLoaded().then(() => {
        applyStructuredFilters({ sort: "nearest" });
      });
      return;
    }
    if (nextSort !== "nearest") setTopBarLocationStatus("");
    applyStructuredFilters({ sort: nextSort });
  });

  topConditionSelect?.addEventListener("change", () => {
    applyStructuredFilters({ conditionGrade: topConditionSelect?.value ?? "" });
  });

  topSellerSelect?.addEventListener("change", () => {
    applyStructuredFilters({ seller: topSellerSelect?.value ?? "" });
  });

  document.getElementById("top-filter-governorate")?.addEventListener("change", e => {
    applyStructuredFilters({ governorate: e.target?.value ?? "" });
  });

  let topPriceDebounceTimer = null;
  function commitTopPriceInputs() {
    if (topPriceDebounceTimer !== null) {
      clearTimeout(topPriceDebounceTimer);
      topPriceDebounceTimer = null;
    }
    applyStructuredFilters({
      minPrice: topMinPriceInput?.value ?? "",
      maxPrice: topMaxPriceInput?.value ?? ""
    });
  }
  [topMinPriceInput, topMaxPriceInput].forEach(input => {
    input?.addEventListener("input", () => {
      if (topPriceDebounceTimer !== null) clearTimeout(topPriceDebounceTimer);
      topPriceDebounceTimer = setTimeout(commitTopPriceInputs, 350);
    });
    input?.addEventListener("change", commitTopPriceInputs);
  });

  document.addEventListener("DOMContentLoaded", scheduleComboboxPlaceholderSync);
  window.addEventListener("load", scheduleComboboxPlaceholderSync);
  window.addEventListener("seller-language-changed", scheduleComboboxPlaceholderSync);

  buyerLocation = restoreSavedBuyerLocation();
  populateManualAreaSelect();
  if (getUrlParams().sort === "nearest" && buyerLocation) {
    void ensureSellerLocationsLoaded().then(() => {
      if (hasLoadedListings) filterLoadedListings({ resetPage: false });
    });
  }
  syncTopFilterBar(getUrlParams());

  // عربيتي is logged-in only: guests see no bar and get no saved-car
  // prefill/filter (loadSavedCarForLoggedInUser returns null for them).
  if (!hasLoggedInSession()) {
    document.getElementById("listing-saved-car")?.remove();
  }
  savedCarBar = hasLoggedInSession() ? mountSavedCarBar(document.getElementById("listing-saved-car"), {
    variant: "listing",
    onToggleFilter: active => {
      applyStructuredFilters({ fitsMyCar: Boolean(active) });
    },
    onChange: (car, action) => {
      if (car) saveLastVehicle({ make: car.make, model: car.model, year: car.year });
      const { fitsMyCar } = getUrlParams();
      if (car && action === "save" && !fitsMyCar) {
        // Saving a car here means "show me what fits it".
        applyStructuredFilters({ fitsMyCar: true });
      } else if (!car && fitsMyCar) {
        // Never leave the filter on with no car behind it.
        applyStructuredFilters({ fitsMyCar: false });
      } else if (hasLoadedListings) {
        filterLoadedListings({ resetPage: true });
      } else {
        syncSavedCarBar();
      }
    }
  }) : null;
  syncSavedCarBar();


  // ---- Favourites / compare / recently viewed (localStorage) ----
  function currentCardItem(id) {
    return (listingPageResult?.items || []).find(item => String(item.id) === String(id))
      || loadedListings.find(item => String(item.id) === String(id))
      || { id };
  }

  function snapshotPriceLabel(item, en) {
    return Number(item?.price) > 0
      ? `${Number(item.price).toLocaleString(en ? "en-US" : "ar-EG")} ${en ? "EGP" : "ج.م"}`
      : (en ? "Contact for price" : "السعر عند التواصل");
  }

  function renderRecentlyViewedStrip() {
    const section = document.getElementById("recently-viewed-section");
    if (!section) return;
    const en = document.documentElement.lang === "en";
    const items = loadRecentlyViewedListings().slice(0, 8);
    if (items.length === 0) {
      section.classList.add("hidden");
      section.innerHTML = "";
      return;
    }
    section.innerHTML = `
      <div class="flex items-center gap-2 min-w-0" dir="${en ? "ltr" : "rtl"}">
        <div class="flex items-center gap-1 shrink-0">
          <span class="material-symbols-outlined text-[15px] text-on-surface-variant" aria-hidden="true">history</span>
          <h2 class="text-xs font-extrabold text-primary whitespace-nowrap">${en ? "Recently viewed" : "شفتها من قريب"}</h2>
        </div>
        <div class="recently-viewed-strip flex items-center gap-1.5 overflow-x-auto min-w-0 flex-1 py-0.5">
          ${items.map(item => `
            <a href="/product_info_page?id=${encodeURIComponent(item.id)}" class="inline-flex items-center gap-2 shrink-0 min-h-[44px] max-w-[200px] rounded-lg border border-outline-variant bg-surface-container-lowest px-2.5 py-1 hover:border-primary transition-colors">
              ${item.photo ? `<img src="${escapeHtml(item.photo)}" alt="" width="32" height="32" loading="lazy" decoding="async" class="w-8 h-8 object-cover rounded border border-outline-variant bg-surface-container-low shrink-0">` : ""}
              <div class="min-w-0">
                <p class="text-[11px] font-bold text-primary truncate leading-tight" data-preserve-language>${escapeHtml(item.title || "")}</p>
                <p class="text-[10px] font-semibold text-on-surface-variant tabular-nums truncate leading-tight mt-0.5">${escapeHtml(snapshotPriceLabel(item, en))}</p>
              </div>
            </a>
          `).join("")}
        </div>
        <button type="button" data-clear-recently-viewed class="shrink-0 inline-flex items-center min-h-[44px] px-1.5 text-[11px] font-bold text-secondary hover:underline cursor-pointer">${en ? "Clear" : "مسح"}</button>
      </div>
    `;
    section.classList.remove("hidden");
  }

  function renderCompareBar() {
    const bar = document.getElementById("compare-bar");
    if (!bar) return;
    const en = document.documentElement.lang === "en";
    const items = loadCompareListings();
    if (items.length === 0) {
      bar.classList.add("hidden");
      bar.innerHTML = "";
      return;
    }
    const groups = groupCompareCandidates(items);
    const samePart = groups.length > 0 && groups[0].items.length === items.length;
    bar.innerHTML = `
      <p class="text-xs font-bold min-w-0">
        ${en ? `Compare (${items.length}/3)` : `المقارنة (${items.length}/3)`}
        <span class="font-semibold text-zinc-300">${samePart
          ? (en ? "· same part, compare price & warranty" : "· نفس القطعة، قارن السعر والضمان")
          : (en ? "· add the same part from another seller" : "· ضيف نفس القطعة من تاجر تاني")}</span>
      </p>
      <div class="flex items-center gap-1.5 shrink-0">
        <button type="button" data-open-compare ${items.length < 2 ? "disabled" : ""} class="inline-flex items-center justify-center min-h-[44px] px-3.5 rounded-lg bg-white text-zinc-900 text-xs font-extrabold disabled:opacity-50 cursor-pointer">${en ? "Compare now" : "قارن دلوقتي"}</button>
        <button type="button" data-clear-compare class="inline-flex items-center justify-center min-h-[44px] px-3 rounded-lg border border-zinc-600 text-xs font-bold cursor-pointer">${en ? "Clear" : "مسح"}</button>
      </div>
    `;
    bar.classList.remove("hidden");
  }

  function openCompareModal() {
    const modal = document.getElementById("compare-modal");
    if (!modal) return;
    const en = document.documentElement.lang === "en";
    const items = loadCompareListings();
    if (items.length < 2) return;
    const rows = [
      [en ? "Price" : "السعر", item => snapshotPriceLabel(item, en)],
      [en ? "Seller" : "التاجر", item => item.sellerName || "—"],
      [en ? "Location" : "المكان", item => item.location || "—"],
      [en ? "Car" : "العربية", item => item.vehicleLabel || "—"],
      [en ? "Condition" : "الحالة", item => item.conditionLabel || "—"],
      [en ? "Warranty" : "الضمان", item => Number(item.warrantyDays) > 0
        ? (en ? `${item.warrantyDays} days` : `${item.warrantyDays} يوم`)
        : "—"]
    ];
    modal.innerHTML = `
      <div class="max-w-3xl mx-auto bg-white rounded-2xl shadow-xl p-4 sm:p-5 space-y-3" dir="${en ? "ltr" : "rtl"}">
        <div class="flex items-center justify-between gap-2">
          <h2 id="compare-modal-title" class="font-heading text-base font-extrabold text-primary">${en ? "Compare parts" : "مقارنة القطع"}</h2>
          <button type="button" data-close-compare aria-label="${en ? "Close" : "إغلاق"}" class="inline-flex items-center justify-center min-h-[44px] min-w-[44px] rounded-lg hover:bg-surface-container-low cursor-pointer">
            <span class="material-symbols-outlined" aria-hidden="true">close</span>
          </button>
        </div>
        <div class="overflow-x-auto">
          <table class="w-full text-xs border-collapse min-w-[420px]">
            <thead>
              <tr>
                <th class="text-start p-2 border-b border-outline-variant"></th>
                ${items.map(item => `
                  <th class="text-start p-2 border-b border-outline-variant align-top">
                    ${item.photo ? `<img src="${escapeHtml(item.photo)}" alt="" width="96" height="72" loading="lazy" decoding="async" class="w-24 h-[72px] object-cover rounded-md border border-outline-variant mb-1.5">` : ""}
                    <a href="/product_info_page?id=${encodeURIComponent(item.id)}" class="font-extrabold text-primary hover:underline" data-preserve-language>${escapeHtml(item.title || "")}</a>
                  </th>
                `).join("")}
              </tr>
            </thead>
            <tbody>
              ${rows.map(([label, get]) => `
                <tr>
                  <th class="text-start p-2 border-b border-outline-variant/60 font-bold text-on-surface-variant whitespace-nowrap">${escapeHtml(label)}</th>
                  ${items.map(item => `<td class="p-2 border-b border-outline-variant/60 font-semibold" data-preserve-language>${escapeHtml(get(item))}</td>`).join("")}
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
      </div>
    `;
    modal.classList.remove("hidden");
    lockPageScroll("listing-compare-modal");
  }

  function closeCompareModal() {
    const modal = document.getElementById("compare-modal");
    if (!modal) return;
    modal.classList.add("hidden");
    modal.innerHTML = "";
    unlockPageScroll("listing-compare-modal");
  }

  const CARD_ICON_BTN_BASE = "relative z-10 inline-flex min-h-[44px] min-w-[44px] w-11 items-center justify-center rounded-[8px] border transition-colors shrink-0";
  const CARD_COMPARE_BTN_BASE = "relative z-10 inline-flex flex-1 min-h-[44px] min-w-[44px] items-center justify-center gap-1 rounded-[8px] border px-2.5 py-2 text-[12px] font-semibold transition-colors whitespace-nowrap";

  function syncCardFavouriteBtn(btn, isFavourite) {
    if (!btn) return;
    const en = document.documentElement.lang === "en";
    const label = en
      ? (isFavourite ? "Remove from favourites" : "Add to favourites")
      : (isFavourite ? "شيل من المفضلة" : "ضيف للمفضلة");
    btn.setAttribute("aria-pressed", String(Boolean(isFavourite)));
    btn.setAttribute("aria-label", label);
    btn.setAttribute("title", label);
    btn.className = `${CARD_ICON_BTN_BASE} ${isFavourite ? "border-red-200 bg-red-50 text-red-700" : "border-[#E2E8F0] bg-white text-[#475569] hover:border-[#CBD5E1] hover:bg-[#F8FAFC]"}`;
    const icon = btn.querySelector(".material-symbols-outlined");
    if (icon) icon.style.fontVariationSettings = isFavourite ? '"FILL" 1' : '"FILL" 0';
  }

  function syncCardCompareBtn(btn, isCompared) {
    if (!btn) return;
    const en = document.documentElement.lang === "en";
    const label = en
      ? (isCompared ? "Remove from compare" : "Add to compare")
      : (isCompared ? "شيل من المقارنة" : "ضيف للمقارنة");
    btn.setAttribute("aria-pressed", String(Boolean(isCompared)));
    btn.setAttribute("aria-label", label);
    btn.setAttribute("title", label);
    btn.className = `${CARD_COMPARE_BTN_BASE} ${isCompared ? "border-blue-200 bg-blue-50 text-blue-700" : "border-[#E2E8F0] bg-white text-[#475569] hover:border-[#CBD5E1] hover:bg-[#F8FAFC]"}`;
  }

  document.getElementById("compare-bar")?.addEventListener("click", e => {
    if (e.target?.closest?.("[data-open-compare]")) openCompareModal();
    if (e.target?.closest?.("[data-clear-compare]")) {
      clearCompareListings();
      renderCompareBar();
      document.querySelectorAll("#listings-container [data-compare-toggle]").forEach(btn => syncCardCompareBtn(btn, false));
    }
  });
  document.getElementById("compare-modal")?.addEventListener("click", e => {
    if (e.target?.id === "compare-modal" || e.target?.closest?.("[data-close-compare]")) closeCompareModal();
  });
  document.addEventListener("keydown", e => {
    if (e.key === "Escape") closeCompareModal();
  });
  document.getElementById("recently-viewed-section")?.addEventListener("click", e => {
    if (e.target?.closest?.("[data-clear-recently-viewed]")) {
      try { localStorage.removeItem("souq_recently_viewed_listings_v1"); } catch {}
      renderRecentlyViewedStrip();
    }
  });

  // Card actions (favourite / compare) + recently-viewed recording.
  document.getElementById("listings-container")?.addEventListener("click", e => {
    const favBtn = e.target?.closest?.("[data-favourite-toggle]");
    if (favBtn) {
      e.preventDefault();
      const targetId = favBtn.getAttribute("data-id");
      const item = currentCardItem(targetId);
      const { isFavourite } = toggleFavouriteListing(item);
      syncCardFavouriteBtn(favBtn, isFavourite);
      const favTotal = loadFavouriteListings().length;
      if (listingPageResult?.facets) {
        const prev = Number(listingPageResult.facets.favourites || 0);
        listingPageResult.facets.favourites = Math.max(0, Math.min(favTotal, prev + (isFavourite ? 1 : -1)));
      }
      if (getUrlParams().favouritesOnly) {
        if (!isFavourite) favBtn.closest("[data-listing-card]")?.remove();
        void filterLoadedListings({ resetPage: false });
      } else if (listingPageResult) {
        populateFacetControls(listingPageResult, getUrlParams());
      } else {
        const en = document.documentElement.lang === "en";
        const favouritesLabel = document.getElementById("top-filter-favourites-label");
        if (favouritesLabel) favouritesLabel.textContent = en ? `Favourites (${favTotal})` : `المفضلة (${favTotal})`;
      }
      return;
    }
    const compareBtn = e.target?.closest?.("[data-compare-toggle]");
    if (compareBtn) {
      e.preventDefault();
      const item = currentCardItem(compareBtn.getAttribute("data-id"));
      const result = toggleCompareListing(item);
      if (result.full) {
        syncCardCompareBtn(compareBtn, false);
        const en = document.documentElement.lang === "en";
        compareBtn.title = en ? "Compare holds up to 3 parts — clear one first" : "المقارنة بتاخد 3 قطع بس — امسح واحدة الأول";
      } else {
        syncCardCompareBtn(compareBtn, result.added);
      }
      renderCompareBar();
      return;
    }
    const productLink = e.target?.closest?.('a[href^="/product_info_page"]');
    if (productLink && !e.target?.closest?.("[data-share-listing]")) {
      try {
        const id = new URL(productLink.href, window.location.origin).searchParams.get("id");
        if (id) recordRecentlyViewedListing(currentCardItem(id));
      } catch {}
    }
  });

  // Year-range options (current year down to 1990).
  (() => {
    const fromSel = document.getElementById("filter-year-from");
    const toSel = document.getElementById("filter-year-to");
    if (!fromSel || !toSel) return;
    const en = document.documentElement.lang === "en";
    const thisYear = new Date().getFullYear();
    const years = [];
    for (let y = thisYear + 1; y >= 1990; y -= 1) years.push(y);
    fromSel.innerHTML = `<option value="">${en ? "From year" : "من سنة"}</option>`
      + years.map(y => `<option value="${y}">${y}</option>`).join("");
    toSel.innerHTML = `<option value="">${en ? "To year" : "إلى سنة"}</option>`
      + years.map(y => `<option value="${y}">${y}</option>`).join("");
    const params = getUrlParams();
    fromSel.value = params.yearFrom || "";
    toSel.value = params.yearTo || "";
  })();

  renderRecentlyViewedStrip();
  renderCompareBar();
  mountCart();
  mountFavouriteSellers();

  // Load listings on mount
  loadData({ forceRefresh: true }).catch(err => {
    console.error("Error loading approved listings:", err);
    const container = document.getElementById("listings-container");
    if (window.__listingWatchdog) { clearTimeout(window.__listingWatchdog); window.__listingWatchdog = null; }
    if (container) {
      container.setAttribute("aria-busy", "false");
      container.innerHTML = `<div class="p-8 text-center bg-surface rounded-xl border border-outline-variant space-y-3"><p class="font-bold">تعذر تحميل القطع دلوقتي</p><button type="button" onclick="window.__listingHardReload()" class="inline-flex items-center justify-center min-h-[44px] px-4 py-2 rounded-lg bg-primary text-white text-xs font-bold cursor-pointer">إعادة المحاولة</button></div>`;
    }
  });
