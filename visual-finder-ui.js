/**
 * Built-In Interactive Visual Car Explorer ("استكشف السيارة تفاعلياً")
 *
 * Spark-to-Wheels technical-manual cutaway diagrams served statically from /diagrams/
 * with exact SVG leader lines (viewBox="0 0 100 100"), steel-blue pinpoint dots (#2B6CB0),
 * coordinated hover highlight/dimming, mobile numbered-dots + tappable chip bar,
 * unpinned sub-parts strip ("أجزاء إضافية في هذا القسم"), clean bilingual fallback grid
 * for categories without diagrams yet, and Level 3 live marketplace Part Action Drawer.
 *
 * Single source of truth: binds strictly to /product-categories.js, SHOW_CONSUMABLES,
 * /src/data/visualDiagrams.js, active vehicle filter, and live approved listings.
 */
import { escapeHtml } from './html-utils.js';
import {
  APPROVED_LISTINGS_INVALIDATED_AT_KEY,
  auth,
  fetchApprovedListings,
  getSellerProfile,
  isAuthenticatedSellerUser,
  onAuthStateChanged
} from './supabase-client.js';
import { mountNestedVehicleSearch } from './src/lib/nested-vehicle-search.js?v=20261212-rims1';
import { renderMarketplaceProductCard } from './src/lib/product-card.js';
import { normalizeEngineCC } from './src/data/engineDisplacements.js';
import {
  CATALOG_CATEGORIES,
  CATEGORY_ICONS,
  FULL_CAR_DIAGRAM_ID,
  POSITION_TYPES,
  SHOW_CONSUMABLES,
  buildMarketplaceBrowseUrl,
  buildSellerAddPartUrl,
  computeVisualFinderAvailability,
  formatVehicleFilterLabel,
  getBuiltInDiagram,
  getCategoryRecord,
  getMatchingListingsForPart,
  getPartRecord,
  getPositionLabel,
  getPositionOptions,
  getUnpinnedCategoryParts,
  getVisibleCategoryParts,
  hasActiveVehicleFilter,
  hasBuiltInCategoryDiagram,
  normalizeVehicleFilter,
  parseVisualFinderUrlState,
  serializeVisualFinderUrlState,
  syncVisualFinderVehiclePersistence,
  validateBuiltInDiagramsAgainstCatalog
} from './src/lib/visual-diagrams.js';

const finderState = {
  listingsLoading: true,
  listings: [],
  availability: { totalMatchingListings: 0, categoryCounts: {}, partCounts: {} },
  categoryId: '',
  partId: '',
  position: '',
  make: '',
  model: '',
  year: '',
  engineCC: '',
  vehicleExplicitlyCleared: false,
  vehicleEditorOpen: false,
  hoveredPinId: '',
  isSeller: false,
  portraitPromptDismissed: false
};

let nestedVehicleController = null;
let activeMobileZoom = null;

const TRANSMISSION_VARIANT_PARTS = Object.freeze([
  Object.freeze({ id: 'automatic_transmission', ar: 'أوتوماتيك', en: 'Automatic' }),
  Object.freeze({ id: 'manual_transmission', ar: 'مانيوال', en: 'Manual' })
]);
const TRANSMISSION_PART_IDS = new Set(TRANSMISSION_VARIANT_PARTS.map((v) => v.id));

function getLang() {
  return document.documentElement.lang === 'en' ? 'en' : 'ar';
}

function isEn() {
  return getLang() === 'en';
}

function recomputeAvailability() {
  finderState.availability = computeVisualFinderAvailability(
    finderState.listings,
    {
      make: finderState.make,
      model: finderState.model,
      year: finderState.year,
      engineCC: finderState.engineCC
    },
    { includeConsumables: SHOW_CONSUMABLES }
  );
}

function syncUrlState({ push = true } = {}) {
  const qs = serializeVisualFinderUrlState({
    categoryId: finderState.categoryId,
    partId: finderState.partId,
    position: finderState.position,
    make: finderState.make,
    model: finderState.model,
    year: finderState.year,
    engineCC: finderState.engineCC,
    vehicleExplicitlyCleared: finderState.vehicleExplicitlyCleared
  });
  const basePath = window.location.pathname || '/explorer';
  const nextUrl = `${basePath}${qs}`;
  try {
    if (push) {
      window.history.pushState({}, '', nextUrl);
    } else {
      window.history.replaceState({}, '', nextUrl);
    }
  } catch {
    // Ignore history restrictions in sandboxed environments
  }

  const headerBrowseLink = document.getElementById('vpf-browse-store-header-link');
  if (headerBrowseLink) {
    headerBrowseLink.setAttribute('href', buildMarketplaceBrowseUrl({
      categoryId: finderState.categoryId,
      partId: finderState.partId,
      position: finderState.position,
      make: finderState.make,
      model: finderState.model,
      year: finderState.year,
      engineCC: finderState.engineCC
    }));
  }
}

// =============================================================================
// Mobile Pinch / Pan Zoom Controller (applies only when zoomed > 1x on mobile)
// =============================================================================
function attachMobileZoomController(viewportEl, canvasEl, zoomLabelEl) {
  if (!viewportEl || !canvasEl) return null;

  const state = {
    scale: 1,
    tx: 0,
    ty: 0,
    minScale: 1,
    maxScale: 3.2,
    pointers: new Map(),
    dragStart: null,
    pinchStart: null,
    touchDrag: null,
    touchPinch: null,
    lastTapAt: 0,
    lastTapX: 0,
    lastTapY: 0
  };

  const isMobileZoomViewport = () => (
    window.innerWidth < 1024 || Boolean(window.matchMedia?.('(pointer: coarse)')?.matches)
  );

  function syncDotScale() {
    const vvScale = Math.max(1, window.visualViewport?.scale || 1);
    const effectiveScale = state.scale * vvScale;
    // Gently counter-scale pins and boxed labels on zoom so tight mechanical parts remain unobstructed
    const dotScale = effectiveScale <= 1.01
      ? 1
      : Math.max(0.32, 1 / Math.pow(effectiveScale, 0.95));
    const labelScale = effectiveScale <= 1.01
      ? 1
      : Math.max(0.48, 1 / Math.pow(effectiveScale, 0.72));
    canvasEl.style.setProperty('--vpf-dot-scale', dotScale.toFixed(4));
    canvasEl.style.setProperty('--vpf-label-scale', labelScale.toFixed(4));
    canvasEl.style.setProperty('--vpf-zoom', state.scale.toFixed(4));
  }

  function clamp(scale, tx, ty) {
    const vpW = viewportEl.clientWidth || 1;
    const vpH = viewportEl.clientHeight || 1;
    const contentW = vpW * scale;
    const contentH = vpH * scale;
    if (scale <= 1.01) return { tx: 0, ty: 0 };
    return {
      tx: Math.max(vpW - contentW, Math.min(0, tx)),
      ty: Math.max(vpH - contentH, Math.min(0, ty))
    };
  }

  function apply({ animate = false } = {}) {
    const clamped = clamp(state.scale, state.tx, state.ty);
    state.tx = clamped.tx;
    state.ty = clamped.ty;
    canvasEl.classList.toggle('is-gesturing', !animate);
    canvasEl.style.transition = animate ? 'transform 220ms ease-out' : 'none';
    canvasEl.style.transform = state.scale <= 1.01
      ? 'none'
      : `translate3d(${state.tx}px, ${state.ty}px, 0) scale(${state.scale})`;
    viewportEl.style.touchAction = state.scale > 1.01 ? 'none' : 'pan-y';
    syncDotScale();
    if (zoomLabelEl) {
      zoomLabelEl.textContent = `${Math.round(state.scale * 100)}%`;
    }
  }

  function zoomTo(targetScale, originClientX = null, originClientY = null, { animate = true } = {}) {
    const rect = viewportEl.getBoundingClientRect();
    const nextScale = Math.max(state.minScale, Math.min(state.maxScale, targetScale));
    const ox = originClientX !== null ? originClientX - rect.left : rect.width / 2;
    const oy = originClientY !== null ? originClientY - rect.top : rect.height / 2;
    const ratio = nextScale / state.scale;
    state.tx = ox - (ox - state.tx) * ratio;
    state.ty = oy - (oy - state.ty) * ratio;
    state.scale = nextScale;
    apply({ animate });
  }

  function reset({ animate = true } = {}) {
    state.scale = 1;
    state.tx = 0;
    state.ty = 0;
    apply({ animate });
  }

  // Native touch handlers so 2-finger pinch zooms the diagram directly on iOS/Android
  // without hijacking 1-finger page scrolling at 100% or tapping pin buttons.
  const onTouchStart = (event) => {
    if (!isMobileZoomViewport()) return;
    if (event.touches.length === 2) {
      event.preventDefault();
      const [t0, t1] = event.touches;
      state.touchPinch = {
        dist: Math.hypot(t0.clientX - t1.clientX, t0.clientY - t1.clientY) || 1,
        scale: state.scale
      };
      state.touchDrag = null;
      return;
    }
    if (event.touches.length === 1) {
      const t = event.touches[0];
      if (state.scale > 1.01) {
        state.touchDrag = {
          x: t.clientX,
          y: t.clientY,
          tx: state.tx,
          ty: state.ty,
          moved: false
        };
      } else {
        state.touchDrag = null;
      }

      // Double-tap on diagram background toggles 100% <-> 200% zoom cleanly
      if (!event.target.closest('button, [data-vpf-hit-zone]')) {
        const now = Date.now();
        const dt = now - state.lastTapAt;
        const dist = Math.hypot(t.clientX - state.lastTapX, t.clientY - state.lastTapY);
        if (dt > 0 && dt < 300 && dist < 36) {
          event.preventDefault();
          state.lastTapAt = 0;
          if (state.scale > 1.05) {
            reset({ animate: true });
          } else {
            zoomTo(2.0, t.clientX, t.clientY, { animate: true });
          }
          return;
        }
        state.lastTapAt = now;
        state.lastTapX = t.clientX;
        state.lastTapY = t.clientY;
      }
    }
  };

  const onTouchMove = (event) => {
    if (!isMobileZoomViewport()) return;
    if (event.touches.length === 2 && state.touchPinch) {
      event.preventDefault();
      const [t0, t1] = event.touches;
      const dist = Math.hypot(t0.clientX - t1.clientX, t0.clientY - t1.clientY) || 1;
      const midX = (t0.clientX + t1.clientX) / 2;
      const midY = (t0.clientY + t1.clientY) / 2;
      zoomTo(state.touchPinch.scale * (dist / state.touchPinch.dist), midX, midY, { animate: false });
      return;
    }
    if (event.touches.length === 1 && state.touchDrag && state.scale > 1.01) {
      const t = event.touches[0];
      const dx = t.clientX - state.touchDrag.x;
      const dy = t.clientY - state.touchDrag.y;
      if (!state.touchDrag.moved && Math.hypot(dx, dy) < 6) return;
      state.touchDrag.moved = true;
      event.preventDefault();
      state.tx = state.touchDrag.tx + dx;
      state.ty = state.touchDrag.ty + dy;
      apply({ animate: false });
    }
  };

  const onTouchEnd = (event) => {
    if (event.touches.length < 2) state.touchPinch = null;
    if (event.touches.length === 0) {
      if (state.touchDrag?.moved) {
        state.lastDragEndAt = Date.now();
      }
      state.touchDrag = null;
      canvasEl.classList.remove('is-gesturing');
    }
  };

  const onViewportClickCapture = (event) => {
    if (state.lastDragEndAt && Date.now() - state.lastDragEndAt < 250) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  viewportEl.addEventListener('touchstart', onTouchStart, { passive: false });
  viewportEl.addEventListener('touchmove', onTouchMove, { passive: false });
  viewportEl.addEventListener('touchend', onTouchEnd);
  viewportEl.addEventListener('touchcancel', onTouchEnd);
  viewportEl.addEventListener('click', onViewportClickCapture, true);

  // Pointer fallback for non-touch mobile emulation (e.g. DevTools mouse drag when zoomed)
  viewportEl.addEventListener('pointerdown', (event) => {
    if (!isMobileZoomViewport() || event.pointerType === 'touch') return;
    if (event.target.closest('button')) return;
    state.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (state.pointers.size === 1 && state.scale > 1.01) {
      state.dragStart = { x: event.clientX, y: event.clientY, tx: state.tx, ty: state.ty };
    } else if (state.pointers.size === 2) {
      const pts = [...state.pointers.values()];
      state.pinchStart = {
        dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1,
        scale: state.scale
      };
      state.dragStart = null;
    }
  });

  viewportEl.addEventListener('pointermove', (event) => {
    if (!isMobileZoomViewport() || event.pointerType === 'touch') return;
    if (!state.pointers.has(event.pointerId)) return;
    state.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (state.pointers.size === 2 && state.pinchStart) {
      const pts = [...state.pointers.values()];
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      zoomTo(state.pinchStart.scale * (dist / state.pinchStart.dist), midX, midY, { animate: false });
      return;
    }
    if (state.pointers.size === 1 && state.dragStart && state.scale > 1.01) {
      state.tx = state.dragStart.tx + (event.clientX - state.dragStart.x);
      state.ty = state.dragStart.ty + (event.clientY - state.dragStart.y);
      apply({ animate: false });
    }
  });

  const endPointer = (event) => {
    state.pointers.delete(event.pointerId);
    if (state.pointers.size < 2) state.pinchStart = null;
    if (state.pointers.size === 0) {
      state.dragStart = null;
      canvasEl.classList.remove('is-gesturing');
    }
  };
  viewportEl.addEventListener('pointerup', endPointer);
  viewportEl.addEventListener('pointercancel', endPointer);
  viewportEl.addEventListener('pointerleave', endPointer);

  // Also counter-scale pins if the user pinch-zooms the mobile browser viewport itself
  const onVisualViewportResize = () => syncDotScale();
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', onVisualViewportResize);
  }
  syncDotScale();

  return {
    zoomIn: () => zoomTo(state.scale * 1.35, null, null, { animate: true }),
    zoomOut: () => zoomTo(state.scale / 1.35, null, null, { animate: true }),
    reset,
    destroy: () => {
      if (window.visualViewport) {
        window.visualViewport.removeEventListener('resize', onVisualViewportResize);
      }
    }
  };
}

// =============================================================================
// Top Bar: Back Button, Breadcrumbs & Synced Vehicle Filter Pill
// =============================================================================
function renderTopBar() {
  const en = isEn();
  const backBtn = document.getElementById('vpf-back-btn');
  const backLabel = document.getElementById('vpf-back-btn-label');
  const breadcrumbsEl = document.getElementById('vpf-breadcrumbs');
  const vehiclePillSlot = document.getElementById('vpf-vehicle-pill-slot');
  const totalCountBadge = document.getElementById('vpf-total-count-badge');

  const activeCat = finderState.categoryId ? getCategoryRecord(finderState.categoryId) : null;
  const activePart = finderState.partId ? getPartRecord(finderState.partId, finderState.categoryId) : null;

  if (backBtn) {
    const showBack = Boolean(activeCat || activePart);
    backBtn.classList.toggle('hidden', !showBack);
    if (backLabel) {
      backLabel.textContent = en ? 'Back to Full Car' : 'رجوع للسيارة كاملة';
    }
  }

  if (breadcrumbsEl) {
    const items = [];
    items.push(`
      <button
        type="button"
        data-vpf-crumb="root"
        class="inline-flex items-center gap-1 px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
          !activeCat ? 'bg-[#1E293B] text-white' : 'text-[#2B6CB0] hover:bg-[#F7F3E9]'
        }"
      >
        <span class="material-symbols-outlined text-[15px]" aria-hidden="true">directions_car</span>
        <span>${en ? 'Full Car' : 'السيارة كاملة'}</span>
      </button>
    `);

    if (activeCat) {
      items.push(`<span class="text-neutral-400 select-none" aria-hidden="true">${en ? '›' : '←'}</span>`);
      items.push(`
        <button
          type="button"
          data-vpf-crumb="category"
          class="inline-flex items-center gap-1 px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
            !activePart ? 'bg-[#1E293B] text-white' : 'text-[#2B6CB0] hover:bg-[#F7F3E9]'
          }"
        >
          <span>${escapeHtml(en ? activeCat.name_en : activeCat.name_ar)}</span>
        </button>
      `);
    }

    if (activePart) {
      items.push(`<span class="text-neutral-400 select-none" aria-hidden="true">${en ? '›' : '←'}</span>`);
      items.push(`
        <span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#2B6CB0] text-white">
          ${escapeHtml(en ? activePart.name_en : activePart.name_ar)}
        </span>
      `);
    }

    breadcrumbsEl.innerHTML = items.join('');
    breadcrumbsEl.querySelector('[data-vpf-crumb="root"]')?.addEventListener('click', () => {
      navigateToLevel1();
    });
    breadcrumbsEl.querySelector('[data-vpf-crumb="category"]')?.addEventListener('click', () => {
      if (activeCat && finderState.partId) {
        closePartDrawer();
      }
    });
  }

  if (vehiclePillSlot) {
    const vehicleLabel = formatVehicleFilterLabel(
      {
        make: finderState.make,
        model: finderState.model,
        year: finderState.year,
        engineCC: finderState.engineCC
      },
      getLang()
    );
    if (vehicleLabel) {
      vehiclePillSlot.innerHTML = `
        <div class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#1E293B]/30 bg-[#F7F3E9] text-[#1E293B] text-xs font-bold">
          <span class="material-symbols-outlined text-[16px] text-emerald-700" aria-hidden="true">directions_car</span>
          <span>${escapeHtml(vehicleLabel)}</span>
          <button
            type="button"
            data-vpf-edit-vehicle
            class="px-1.5 py-0.5 rounded bg-white border border-[#1E293B]/20 text-[10px] font-bold text-[#1E293B] hover:bg-zinc-900 hover:text-white transition-colors cursor-pointer"
          >
            ${en ? 'Change' : 'تغيير'}
          </button>
          <button
            type="button"
            data-vpf-clear-vehicle
            class="inline-flex items-center justify-center w-5 h-5 rounded hover:bg-[#1E293B]/10 text-[#1E293B] cursor-pointer"
            title="${en ? 'Clear vehicle filter' : 'إلغاء فلتر السيارة'}"
            aria-label="${en ? 'Clear vehicle filter' : 'إلغاء فلتر السيارة'}"
          >
            <span class="material-symbols-outlined text-[15px]" aria-hidden="true">close</span>
          </button>
        </div>
      `;
    } else {
      vehiclePillSlot.innerHTML = `
        <button
          type="button"
          data-vpf-edit-vehicle
          class="inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1.5 rounded-lg border border-dashed border-[#1E293B]/45 bg-[#F7F3E9] hover:bg-[#EFE9DA] text-xs font-bold text-[#1E293B] transition-colors cursor-pointer"
        >
          <span class="material-symbols-outlined text-[16px] text-[#1E293B]" aria-hidden="true">garage</span>
          <span>${en ? 'Select Your Vehicle' : 'اختر سيارتك لتصفية القطع'}</span>
        </button>
      `;
    }

    vehiclePillSlot.querySelector('[data-vpf-edit-vehicle]')?.addEventListener('click', () => {
      toggleVehicleEditor(!finderState.vehicleEditorOpen);
    });
    vehiclePillSlot.querySelector('[data-vpf-clear-vehicle]')?.addEventListener('click', () => {
      applyVehicleFilter({ make: '', model: '', year: '', engineCC: '' }, { explicitlyCleared: true });
    });
  }

  if (totalCountBadge) {
    const count = finderState.availability.totalMatchingListings || 0;
    if (finderState.listingsLoading && count === 0) {
      totalCountBadge.textContent = en ? 'Loading stock...' : 'جاري تحديث المتاح...';
    } else {
      totalCountBadge.textContent = en
        ? `${count.toLocaleString('en-US')} live parts`
        : `${count.toLocaleString('ar-EG')} قطعة متوفرة`;
    }
  }
}

function toggleVehicleEditor(open) {
  finderState.vehicleEditorOpen = Boolean(open);
  const editorEl = document.getElementById('vpf-vehicle-editor');
  if (!editorEl) return;
  editorEl.classList.toggle('hidden', !finderState.vehicleEditorOpen);
  if (finderState.vehicleEditorOpen) {
    nestedVehicleController?.setState({
      make: finderState.make,
      model: finderState.model,
      year: finderState.year,
      engine_cc: finderState.engineCC || ''
    });
  } else {
    nestedVehicleController?.close();
  }
}

function applyVehicleFilter(nextVehicle, { explicitlyCleared = false, keepEditorOpen = false } = {}) {
  const norm = normalizeVehicleFilter(nextVehicle);
  finderState.make = norm.make;
  finderState.model = norm.model;
  finderState.year = norm.year;
  finderState.engineCC = norm.engineCC;
  finderState.vehicleExplicitlyCleared = explicitlyCleared && !hasActiveVehicleFilter(norm);
  if (!keepEditorOpen) {
    finderState.vehicleEditorOpen = false;
    document.getElementById('vpf-vehicle-editor')?.classList.add('hidden');
    nestedVehicleController?.close();
    nestedVehicleController?.setState({
      make: norm.make,
      model: norm.model,
      year: norm.year,
      engine_cc: norm.engineCC || ''
    });
  }

  syncVisualFinderVehiclePersistence(norm);
  recomputeAvailability();
  syncUrlState({ push: !keepEditorOpen });
  renderAll();
}

// =============================================================================
// Coordinated Highlight / Dimming Controller (No Full Re-render on Hover)
// =============================================================================
function getSelectedPinIdForCurrentStage(diagram) {
  if (!diagram || !finderState.partId) return '';
  const match = (diagram.pins || []).find((p) => (
    p.partId === finderState.partId
    || (Array.isArray(p.variantPartIds) && p.variantPartIds.includes(finderState.partId))
  ));
  return match ? match.id : '';
}

function applyActivePinHighlight(frameEl, activePinId, activeZoneEl = null) {
  if (!frameEl) return;
  const effectivePinId = activePinId || '';
  frameEl.dataset.hasActivePin = effectivePinId ? 'true' : 'false';

  frameEl.querySelectorAll('[data-vpf-hit-zone]').forEach((zoneEl) => {
    const isMatch = activeZoneEl
      ? zoneEl === activeZoneEl
      : Boolean(effectivePinId && zoneEl.dataset.vpfHitZone === effectivePinId);
    zoneEl.classList.toggle('is-active', isMatch);
  });
  frameEl.querySelectorAll('[data-vpf-leader-line]').forEach((lineEl) => {
    lineEl.classList.toggle('is-active', Boolean(effectivePinId && lineEl.dataset.vpfLeaderLine === effectivePinId));
  });
  frameEl.querySelectorAll('[data-vpf-pin-dot]').forEach((dotEl) => {
    dotEl.classList.toggle('is-active', Boolean(effectivePinId && dotEl.dataset.vpfPinDot === effectivePinId));
  });
  frameEl.querySelectorAll('[data-vpf-pin-label]').forEach((labelEl) => {
    labelEl.classList.toggle('is-active', Boolean(effectivePinId && labelEl.dataset.vpfPinLabel === effectivePinId));
  });
}

// =============================================================================
// Shared 16:9 Spark-to-Wheels Technical-Manual Diagram Stage (Level 1 & Level 2)
// =============================================================================
function renderTechnicalDiagramStage(container, diagram, { headingAr, headingEn, subtitleAr, subtitleEn, figureCode }) {
  const en = isEn();
  const pins = diagram.pins || [];

  const getPinCount = (pin) => {
    if (pin.targetType === 'category') {
      return finderState.availability.categoryCounts[pin.categoryId] || 0;
    }
    if (Array.isArray(pin.variantPartIds) && pin.variantPartIds.length > 0) {
      return pin.variantPartIds.reduce((sum, id) => sum + (finderState.availability.partCounts[id] || 0), 0);
    }
    return finderState.availability.partCounts[pin.partId] || 0;
  };

  const getPinLabel = (pin) => (en ? pin.name_en : pin.name_ar);

  // Interactive SVG hit-zone polygons sorted bottom-to-top by hitLayer:
  // exterior body (1) -> interior cabin (2) -> internal mechanical components (3)
  const sortedHitZones = [];
  pins.forEach((pin) => {
    const zones = Array.isArray(pin.hitZones) ? pin.hitZones : [];
    const layer = Number.isFinite(Number(pin.hitLayer)) ? Number(pin.hitLayer) : 3;
    zones.forEach((zone) => {
      if (!zone || !zone.points) return;
      sortedHitZones.push({ pin, zone, layer });
    });
  });
  sortedHitZones.sort((a, b) => a.layer - b.layer);

  const svgHitZonesHtml = sortedHitZones.map(({ pin, zone }) => {
    const labelText = getPinLabel(pin);
    const subLabelText = en ? (zone.subLabelEn || zone.subLabel || '') : (zone.subLabel || '');
    const targetAttr = pin.targetType === 'category'
      ? `data-vpf-open-category="${escapeHtml(pin.categoryId)}"`
      : `data-vpf-open-part="${escapeHtml(pin.partId)}"`;
    const ariaLabel = subLabelText ? `${subLabelText} — ${labelText}` : labelText;
    return `
      <polygon
        data-vpf-hit-zone="${escapeHtml(pin.id)}"
        data-vpf-sublabel="${escapeHtml(subLabelText)}"
        data-vpf-parent-label="${escapeHtml(labelText)}"
        ${targetAttr}
        points="${escapeHtml(zone.points)}"
        vector-effect="non-scaling-stroke"
        role="button"
        aria-label="${escapeHtml(ariaLabel)}"
        class="vpf-hit-zone"
      />
    `;
  }).join('');

  const showCalloutLabels = !diagram.hideCalloutLabels;

  // Desktop/Tablet SVG crisp dark-ink leader lines connecting (pinX, pinY) -> (labelX, labelY)
  const svgLinesHtml = showCalloutLabels ? pins.map((pin) => `
    <line
      data-vpf-leader-line="${escapeHtml(pin.id)}"
      x1="${pin.pinX}"
      y1="${pin.pinY}"
      x2="${pin.labelX}"
      y2="${pin.labelY}"
      vector-effect="non-scaling-stroke"
      class="vpf-leader-line"
    />
  `).join('') : '';

  // Pinpoint steel-blue dots at (pinX, pinY) — unified web & mobile blueprint layout
  const desktopDotsHtml = pins.map((pin) => {
    const labelText = getPinLabel(pin);
    const count = getPinCount(pin);
    const targetAttr = pin.targetType === 'category'
      ? `data-vpf-open-category="${escapeHtml(pin.categoryId)}"`
      : `data-vpf-open-part="${escapeHtml(pin.partId)}"`;
    return `
      <button
        type="button"
        data-vpf-pin-dot="${escapeHtml(pin.id)}"
        ${targetAttr}
        class="vpf-pin-dot flex items-center justify-center absolute w-6 h-6 z-20 cursor-pointer focus:outline-none"
        style="left: ${pin.pinX}%; top: ${pin.pinY}%;"
        aria-label="${escapeHtml(labelText)} (${count})"
        title="${escapeHtml(labelText)}"
      >
        <span class="vpf-dot-pulse absolute inset-0 rounded-full bg-[#DC2626]"></span>
        <span class="vpf-dot-core relative w-3 h-3 rounded-full bg-[#2B6CB0] border-2 border-white shadow-sm transition-transform"></span>
      </button>
    `;
  }).join('');

  // Clean boxed callout labels in the open margins at (labelX, labelY) — unified web & mobile layout
  const desktopLabelsHtml = showCalloutLabels ? pins.map((pin) => {
    const labelText = getPinLabel(pin);
    const count = getPinCount(pin);
    const targetAttr = pin.targetType === 'category'
      ? `data-vpf-open-category="${escapeHtml(pin.categoryId)}"`
      : `data-vpf-open-part="${escapeHtml(pin.partId)}"`;
    const hasSubDiagram = pin.targetType === 'category' && hasBuiltInCategoryDiagram(pin.categoryId);

    return `
      <button
        type="button"
        data-vpf-pin-label="${escapeHtml(pin.id)}"
        ${targetAttr}
        class="vpf-label-box inline-flex items-center gap-1.5 absolute z-30 px-2 lg:px-2.5 py-1 rounded-md border border-[#1E293B] bg-[#FFFDF7]/95 text-[#1E293B] text-[10.5px] lg:text-[11.5px] xl:text-xs font-extrabold leading-tight whitespace-nowrap shadow-sm cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2B6CB0]"
        style="left: clamp(46px, ${pin.labelX}%, calc(100% - 46px)); top: clamp(12px, ${pin.labelY}%, calc(100% - 12px));"
        aria-label="${escapeHtml(labelText)} (${count})"
      >
        <span>${escapeHtml(labelText)}</span>
        <span class="opacity-45 select-none">•</span>
        <span class="vpf-label-count font-mono text-[10px] lg:text-[11px] font-bold tabular-nums ${count > 0 ? 'text-[#2B6CB0]' : 'text-neutral-400'}">
          ${count}
        </span>
        ${hasSubDiagram ? `<span class="w-1.5 h-1.5 rounded-full bg-[#2B6CB0] shrink-0 hidden sm:inline-block" title="${en ? 'Exploded diagram available' : 'يحتوي على مخطط تفصيلي'}"></span>` : ''}
      </button>
    `;
  }).join('') : pins.filter((pin) => pin.cardBox).map((pin) => {
    const labelText = getPinLabel(pin);
    const count = getPinCount(pin);
    const targetAttr = pin.targetType === 'category'
      ? `data-vpf-open-category="${escapeHtml(pin.categoryId)}"`
      : `data-vpf-open-part="${escapeHtml(pin.partId)}"`;
    const { x, y, w, h } = pin.cardBox;
    return `
      <button
        type="button"
        data-vpf-pin-card="${escapeHtml(pin.id)}"
        ${targetAttr}
        class="absolute z-20 rounded-lg bg-transparent border-0 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#DC2626]"
        style="left: ${x}%; top: ${y}%; width: ${w}%; height: ${h}%;"
        aria-label="${escapeHtml(labelText)} (${count})"
        title="${escapeHtml(labelText)}"
      ></button>
    `;
  }).join('');

  // Portrait mobile rotate-to-landscape guidance overlay (automatically hidden in landscape & desktop)
  const rotatePhoneOverlayHtml = `
    <div
      data-vpf-rotate-overlay
      class="vpf-rotate-overlay absolute inset-0 z-40 items-center justify-center p-4 bg-[#F7F3E9]/92"
    >
      <div class="vpf-manual-card rounded-2xl px-4 py-4 max-w-[300px] w-full text-center shadow-lg space-y-2.5">
        <div class="w-11 h-11 mx-auto rounded-xl bg-[#EBF4FF] border border-[#2B6CB0]/30 text-[#2B6CB0] flex items-center justify-center">
          <span class="material-symbols-outlined text-[26px] vpf-rotate-phone-icon" aria-hidden="true">screen_rotation</span>
        </div>
        <div class="space-y-1">
          <p class="text-sm font-black text-[#1E293B] leading-snug">
            ${en ? 'Rotate your phone horizontally' : 'اقلب الهاتف بالعرض لأفضل تجربة'}
          </p>
          <p class="text-[11px] font-medium text-neutral-600 leading-relaxed">
            ${en
              ? 'Tilt your screen to landscape to explore the full interactive car blueprint and part labels clearly just like desktop.'
              : 'أدِر هاتفك للوضع الأفقي لاستعراض مخطط السيارة الكامل وأسماء القطع بوضوح مثل نسخة الكمبيوتر.'}
          </p>
        </div>
        <button
          type="button"
          data-vpf-dismiss-rotate
          class="inline-flex items-center justify-center gap-1.5 w-full min-h-[36px] px-3 py-1.5 rounded-lg border border-[#1E293B]/25 bg-[#F7F3E9] hover:bg-[#EFE9DA] text-[#1E293B] text-xs font-extrabold transition-colors cursor-pointer"
        >
          <span class="material-symbols-outlined text-[15px] text-[#2B6CB0]" aria-hidden="true">visibility</span>
          <span>${en ? 'Continue in portrait view' : 'عرض المخطط بالوضع الحالي'}</span>
        </button>
      </div>
    </div>
  `;

  // Level 2 Unpinned Sub-Parts Strip ("أجزاء إضافية في هذا القسم")
  let unpinnedStripHtml = '';
  if (diagram.level === 2 && diagram.categoryId) {
    const unpinnedParts = getUnpinnedCategoryParts(diagram.categoryId, { includeConsumables: SHOW_CONSUMABLES });
    if (unpinnedParts.length > 0) {
      unpinnedStripHtml = `
        <section aria-label="${en ? 'Additional parts in this section' : 'أجزاء إضافية في هذا القسم'}" class="vpf-manual-card rounded-xl p-3.5 sm:p-4 shadow-sm space-y-2.5">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-2">
              <span class="material-symbols-outlined text-[18px] text-[#2B6CB0]" aria-hidden="true">extension</span>
              <h2 class="text-xs sm:text-sm font-extrabold text-[#1E293B]">
                ${en ? 'Additional Parts in This Section' : 'أجزاء إضافية في هذا القسم'}
              </h2>
            </div>
            <span class="font-mono text-[11px] font-bold text-neutral-500">${unpinnedParts.length}</span>
          </div>
          <div class="flex flex-wrap gap-2">
            ${unpinnedParts.map((part) => {
              const count = finderState.availability.partCounts[part.id] || 0;
              const isSelected = part.id === finderState.partId;
              return `
                <button
                  type="button"
                  data-vpf-open-part="${escapeHtml(part.id)}"
                  class="inline-flex items-center gap-2 min-h-[38px] px-3 py-1.5 rounded-lg border text-xs font-extrabold transition-colors cursor-pointer ${
                    isSelected
                      ? 'border-[#2B6CB0] bg-[#EBF4FF] text-[#1E293B]'
                      : 'border-[#1E293B]/25 bg-[#F7F3E9] hover:border-[#2B6CB0] hover:bg-[#EBF4FF] text-[#1E293B]'
                  }"
                >
                  <span>${escapeHtml(en ? part.name_en : part.name_ar)}</span>
                  ${en ? '' : `<span class="text-[10px] font-semibold text-neutral-500 hidden sm:inline">(${escapeHtml(part.name_en)})</span>`}
                  <span class="font-mono text-[11px] px-1.5 py-0.5 rounded tabular-nums ${
                    count > 0 ? 'bg-[#2B6CB0] text-white' : 'bg-white border border-neutral-300 text-neutral-500'
                  }">${count}</span>
                </button>
              `;
            }).join('')}
          </div>
        </section>
      `;
    }
  }

  container.innerHTML = `
    <div class="space-y-4">
      <section class="vpf-drafting-surface rounded-2xl shadow-sm overflow-hidden">
        <!-- Technical Manual Header Bar -->
        <div class="vpf-diagram-header-bar px-4 py-3 bg-[#FFFDF7] border-b border-[#1E293B]/20 flex flex-wrap items-center justify-between gap-2.5">
          <div class="min-w-0">
            <p class="text-[11px] font-mono font-bold text-[#2B6CB0]">
              ${escapeHtml(figureCode)}
            </p>
            <h1 class="font-heading text-base sm:text-lg font-black text-[#1E293B] leading-snug">
              ${escapeHtml(en ? headingEn : headingAr)}
            </h1>
            <p class="vpf-diagram-header-subtitle text-[11px] sm:text-xs text-neutral-600 mt-0.5">
              ${escapeHtml(en ? subtitleEn : subtitleAr)}
            </p>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <!-- Touch / Mobile Zoom Controls (available in both portrait and landscape mobile) -->
            <div class="flex lg:hidden items-center gap-1">
              <button type="button" data-vpf-mzoom-out class="w-8 h-8 rounded-lg border border-[#1E293B]/30 bg-white text-[#1E293B] flex items-center justify-center cursor-pointer" aria-label="${en ? 'Zoom out' : 'تصغير'}">
                <span class="material-symbols-outlined text-[16px]" aria-hidden="true">remove</span>
              </button>
              <span data-vpf-mzoom-label class="font-mono text-[10px] font-bold text-[#1E293B] min-w-[36px] text-center">100%</span>
              <button type="button" data-vpf-mzoom-in class="w-8 h-8 rounded-lg border border-[#1E293B]/30 bg-white text-[#1E293B] flex items-center justify-center cursor-pointer" aria-label="${en ? 'Zoom in' : 'تكبير'}">
                <span class="material-symbols-outlined text-[16px]" aria-hidden="true">add</span>
              </button>
              <button type="button" data-vpf-mzoom-reset class="px-2 h-8 rounded-lg border border-[#1E293B]/30 bg-white text-[10px] font-bold text-[#1E293B] cursor-pointer">
                ${en ? 'Reset' : 'ضبط'}
              </button>
            </div>

            ${diagram.level === 2 ? `
              <button
                type="button"
                data-vpf-back-full-car
                class="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg border border-[#1E293B] bg-[#F7F3E9] hover:bg-[#1E293B] hover:text-white text-xs font-extrabold text-[#1E293B] transition-colors cursor-pointer"
              >
                <span class="material-symbols-outlined text-[16px]" aria-hidden="true">directions_car</span>
                <span>${en ? 'Back to Full Car' : 'رجوع للسيارة كاملة'}</span>
              </button>
            ` : `
              <a
                href="${escapeHtml(buildMarketplaceBrowseUrl({ make: finderState.make, model: finderState.model, year: finderState.year }))}"
                class="hidden sm:inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg border border-[#1E293B]/30 bg-[#F7F3E9] hover:bg-[#1E293B] hover:text-white text-xs font-bold text-[#1E293B] transition-colors"
              >
                <span class="material-symbols-outlined text-[16px]" aria-hidden="true">grid_view</span>
                <span>${en ? 'Browse All in Store' : 'تصفح المتجر بالكامل'}</span>
              </a>
            `}
          </div>
        </div>

        <!-- Responsive Cutaway Illustration + SVG Hit-Zones & Leader-Line Overlay (Web & Mobile Parity) -->
        <div
          class="vpf-diagram-frame"
          ${diagram.aspectRatio ? `style="aspect-ratio: ${escapeHtml(diagram.aspectRatio)};"` : ''}
          data-vpf-diagram-frame
          data-has-active-pin="false"
          data-rotate-dismissed="${finderState.portraitPromptDismissed ? 'true' : 'false'}"
        >
          <div class="vpf-mobile-pan-wrap relative w-full h-full" data-vpf-mobile-canvas>
            <img
              src="${escapeHtml(diagram.imageUrl)}"
              alt="${escapeHtml(en ? headingEn : headingAr)}"
              draggable="false"
              class="w-full h-full object-cover select-none pointer-events-none block"
            />
            <!-- Interactive Full-Part Hit-Zone Polygons + Leader Lines (All Viewports) -->
            <svg
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              class="absolute inset-0 w-full h-full pointer-events-none z-10"
            >
              <g class="vpf-hitzones-layer">
                ${svgHitZonesHtml}
              </g>
              <g class="pointer-events-none" aria-hidden="true">
                ${svgLinesHtml}
              </g>
            </svg>
            ${desktopDotsHtml}
            ${desktopLabelsHtml}
          </div>
          <!-- Floating Sub-Component Badge (shown when hovering multi-component full-car hit zones) -->
          <div class="vpf-sublabel-tooltip hidden" data-vpf-sublabel-tooltip aria-live="polite"></div>
          ${rotatePhoneOverlayHtml}
        </div>
      </section>

      ${unpinnedStripHtml}
    </div>
  `;

  // Wire coordinated two-way hover & focus highlight/dimming between hitZone <-> dot <-> line <-> label
  const frameEl = container.querySelector('[data-vpf-diagram-frame]');
  const mobileCanvasEl = container.querySelector('[data-vpf-mobile-canvas]');
  const mobileChipsEl = null;
  const zoomLabelEl = container.querySelector('[data-vpf-mzoom-label]');
  const subLabelTooltipEl = container.querySelector('[data-vpf-sublabel-tooltip]');

  container.querySelector('[data-vpf-dismiss-rotate]')?.addEventListener('click', () => {
    finderState.portraitPromptDismissed = true;
    if (frameEl) {
      frameEl.dataset.rotateDismissed = 'true';
    }
  });

  const hideSubLabelTooltip = () => {
    if (!subLabelTooltipEl) return;
    subLabelTooltipEl.classList.add('hidden');
    subLabelTooltipEl.innerHTML = '';
  };

  const showSubLabelTooltip = (subLabel, parentLabel, clientX, clientY) => {
    if (!subLabelTooltipEl || !frameEl || !subLabel || window.innerWidth < 768) {
      hideSubLabelTooltip();
      return;
    }
    const arrow = en ? '→' : '←';
    subLabelTooltipEl.innerHTML = `
      <span class="text-[#DC2626]">${escapeHtml(subLabel)}</span>
      <span class="opacity-55 select-none" aria-hidden="true">${arrow}</span>
      <span>${escapeHtml(parentLabel)}</span>
    `;
    subLabelTooltipEl.classList.remove('hidden');

    const rect = frameEl.getBoundingClientRect();
    const rawX = clientX - rect.left;
    const rawY = clientY - rect.top;
    const minX = 96;
    const maxX = Math.max(minX, rect.width - 96);
    const clampedX = Math.max(minX, Math.min(maxX, rawX));
    const clampedY = Math.max(40, Math.min(rect.height - 14, rawY));
    subLabelTooltipEl.style.left = `${clampedX}px`;
    subLabelTooltipEl.style.top = `${clampedY}px`;
  };

  activeMobileZoom?.destroy?.();
  activeMobileZoom = attachMobileZoomController(frameEl, mobileCanvasEl, zoomLabelEl);
  container.querySelector('[data-vpf-mzoom-in]')?.addEventListener('click', () => activeMobileZoom?.zoomIn());
  container.querySelector('[data-vpf-mzoom-out]')?.addEventListener('click', () => activeMobileZoom?.zoomOut());
  container.querySelector('[data-vpf-mzoom-reset]')?.addEventListener('click', () => activeMobileZoom?.reset());

  const selectedPinId = getSelectedPinIdForCurrentStage(diagram);
  if (selectedPinId) {
    applyActivePinHighlight(frameEl, selectedPinId);
  }

  const bindPinHover = (el, pinId, targetZoneEl = null) => {
    el.addEventListener('mouseenter', () => {
      finderState.hoveredPinId = pinId;
      applyActivePinHighlight(frameEl, pinId, targetZoneEl);
    });
    el.addEventListener('mouseleave', () => {
      finderState.hoveredPinId = '';
      applyActivePinHighlight(frameEl, getSelectedPinIdForCurrentStage(diagram));
      hideSubLabelTooltip();
    });
    el.addEventListener('focus', () => {
      finderState.hoveredPinId = pinId;
      applyActivePinHighlight(frameEl, pinId, targetZoneEl);
    });
    el.addEventListener('blur', () => {
      finderState.hoveredPinId = '';
      applyActivePinHighlight(frameEl, getSelectedPinIdForCurrentStage(diagram));
      hideSubLabelTooltip();
    });
  };

  container.querySelectorAll('[data-vpf-pin-dot]').forEach((el) => bindPinHover(el, el.dataset.vpfPinDot));
  container.querySelectorAll('[data-vpf-pin-label]').forEach((el) => bindPinHover(el, el.dataset.vpfPinLabel));
  container.querySelectorAll('[data-vpf-pin-card]').forEach((el) => bindPinHover(el, el.dataset.vpfPinCard));
  container.querySelectorAll('[data-vpf-hit-zone]').forEach((zoneEl) => {
    const pinId = zoneEl.dataset.vpfHitZone;
    const subLabel = zoneEl.dataset.vpfSublabel || '';
    const parentLabel = zoneEl.dataset.vpfParentLabel || '';
    bindPinHover(zoneEl, pinId, subLabel ? zoneEl : null);
    if (subLabel) {
      zoneEl.addEventListener('mouseenter', (event) => {
        showSubLabelTooltip(subLabel, parentLabel, event.clientX, event.clientY);
      });
      zoneEl.addEventListener('mousemove', (event) => {
        showSubLabelTooltip(subLabel, parentLabel, event.clientX, event.clientY);
      });
      zoneEl.addEventListener('mouseleave', hideSubLabelTooltip);
    }
  });

  container.querySelectorAll('[data-vpf-open-category]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const catId = btn.dataset.vpfOpenCategory;
      if (catId) navigateToCategory(catId);
    });
  });

  container.querySelectorAll('[data-vpf-open-part]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const partId = btn.dataset.vpfOpenPart;
      if (partId) openPartDrawer(partId, '', { fromDiagramPin: true });
    });
  });

  container.querySelector('[data-vpf-back-full-car]')?.addEventListener('click', () => {
    navigateToLevel1();
  });
}

// =============================================================================
// Level 1 & Level 2 Stage Router
// =============================================================================
function renderLevel1(container) {
  const fullCarDiagram = getBuiltInDiagram(FULL_CAR_DIAGRAM_ID, { includeConsumables: SHOW_CONSUMABLES });
  if (!fullCarDiagram) return;

  renderTechnicalDiagramStage(container, fullCarDiagram, {
    figureCode: isEn() ? 'FIG 01 • FULL VEHICLE CUTAWAY' : 'لوحة ٠١ • مخطط السيارة الكامل',
    headingAr: 'استكشف السيارة تفاعلياً — اختر النظام المطلوب',
    headingEn: 'Interactive Car Explorer — Select a System',
    subtitleAr: 'مرّر على أي نظام لمعاينة موقعه واضغط لعرض القطع المتوفرة في المتجر',
    subtitleEn: 'Hover any system label to pinpoint it and click to explore live parts'
  });
}

function renderLevel2(container) {
  const en = isEn();
  const cat = getCategoryRecord(finderState.categoryId);
  if (!cat) {
    navigateToLevel1();
    return;
  }

  if (hasBuiltInCategoryDiagram(cat.id)) {
    const diagram = getBuiltInDiagram(cat.id, { includeConsumables: SHOW_CONSUMABLES });
    const catIdx = CATALOG_CATEGORIES.findIndex((c) => c.id === cat.id);
    const figNum = String((catIdx >= 0 ? catIdx : 0) + 2).padStart(2, '0');
    const figNumAr = figNum.replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)]);
    renderTechnicalDiagramStage(container, diagram, {
      figureCode: en ? `FIG ${figNum} • EXPLODED SUBSYSTEM` : `لوحة ${figNumAr} • مخطط تفصيلي للنظام`,
      headingAr: cat.name_ar,
      headingEn: cat.name_en,
      subtitleAr: 'اضغط على أي قطعة في المخطط لاختيار الجهة وعرض القطع المتوفرة فوراً من التجار',
      subtitleEn: 'Click any callout pin to choose side/position and view live dealer stock'
    });
    return;
  }

  // Clean Bilingual Parts Picker Grid for the other 8 categories without a dedicated illustration yet
  const visibleParts = getVisibleCategoryParts(cat.id, { includeConsumables: SHOW_CONSUMABLES });
  activeMobileZoom?.destroy?.();
  activeMobileZoom = null;

  container.innerHTML = `
    <section class="vpf-drafting-surface rounded-2xl p-4 sm:p-6 shadow-sm space-y-5">
      <div class="flex flex-wrap items-start justify-between gap-3 border-b border-[#1E293B]/20 pb-4">
        <div class="flex items-center gap-3 min-w-0">
          <span class="w-12 h-12 rounded-xl bg-[#FFFDF7] border border-[#1E293B] flex items-center justify-center text-[#2B6CB0] shrink-0">
            <span class="material-symbols-outlined text-[26px]" aria-hidden="true">${escapeHtml(CATEGORY_ICONS[cat.id] || 'category')}</span>
          </span>
          <div class="min-w-0">
            <p class="text-[11px] font-mono font-bold text-[#2B6CB0]">
              ${en ? 'SYSTEM PARTS PICKER • LEVEL 2' : 'دليل قطع النظام • المستوى ٢'}
            </p>
            <h1 class="font-heading text-lg sm:text-xl font-black text-[#1E293B] truncate">
              ${escapeHtml(en ? cat.name_en : cat.name_ar)}
            </h1>
            ${en ? '' : `<p class="text-xs text-neutral-600">${escapeHtml(cat.name_en)}</p>`}
          </div>
        </div>

        <button
          type="button"
          data-vpf-back-full-car
          class="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-lg border border-[#1E293B] bg-[#FFFDF7] hover:bg-[#1E293B] hover:text-white text-xs font-extrabold text-[#1E293B] transition-colors cursor-pointer"
        >
          <span class="material-symbols-outlined text-[16px]" aria-hidden="true">directions_car</span>
          <span>${en ? 'Back to Full Car' : 'رجوع للسيارة كاملة'}</span>
        </button>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        ${visibleParts.map((part) => {
          const count = finderState.availability.partCounts[part.id] || 0;
          const isSelected = part.id === finderState.partId;
          const hasPos = part.position_type && part.position_type !== POSITION_TYPES.NONE;
          return `
            <button
              type="button"
              data-vpf-open-part="${escapeHtml(part.id)}"
              class="text-start rounded-xl p-4 border transition-all cursor-pointer flex items-center justify-between gap-3 ${
                isSelected
                  ? 'border-[#2B6CB0] bg-[#EBF4FF] shadow-sm'
                  : 'vpf-manual-card hover:border-[#2B6CB0] hover:shadow-md'
              }"
            >
              <div class="min-w-0 space-y-0.5">
                <p class="text-sm font-extrabold text-[#1E293B] truncate">${escapeHtml(en ? part.name_en : part.name_ar)}</p>
                ${en ? '' : `<p class="text-[11px] font-semibold text-neutral-500 truncate">${escapeHtml(part.name_en)}</p>`}
                ${hasPos ? `
                  <span class="inline-flex items-center gap-1 text-[10px] font-bold text-[#2B6CB0] pt-0.5">
                    <span class="material-symbols-outlined text-[13px]" aria-hidden="true">compare_arrows</span>
                    <span>${en ? 'Side selector' : 'يدعم اختيار الجهة'}</span>
                  </span>
                ` : ''}
              </div>
              <div class="flex items-center gap-1.5 shrink-0">
                <span class="font-mono text-xs font-bold px-2.5 py-1 rounded-md tabular-nums ${
                  count > 0 ? 'bg-[#2B6CB0] text-white' : 'bg-[#F7F3E9] border border-[#1E293B]/20 text-neutral-500'
                }">
                  ${count}
                </span>
                <span class="material-symbols-outlined text-[18px] text-neutral-400" aria-hidden="true">${en ? 'chevron_right' : 'chevron_left'}</span>
              </div>
            </button>
          `;
        }).join('')}
      </div>
    </section>
  `;

  container.querySelectorAll('[data-vpf-open-part]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const partId = btn.dataset.vpfOpenPart;
      if (partId) openPartDrawer(partId);
    });
  });

  container.querySelector('[data-vpf-back-full-car]')?.addEventListener('click', () => {
    navigateToLevel1();
  });
}

// =============================================================================
// Level 3 — Part Action Drawer & Live Marketplace Listings
// =============================================================================
function renderPartDrawer() {
  const backdrop = document.getElementById('vpf-drawer-backdrop');
  const drawer = document.getElementById('vpf-part-drawer');
  const contentEl = document.getElementById('vpf-drawer-content');
  if (!backdrop || !drawer || !contentEl) return;

  const part = finderState.partId ? getPartRecord(finderState.partId, finderState.categoryId) : null;
  const cat = part ? getCategoryRecord(part.category_id) : null;

  if (!part || !cat) {
    backdrop.classList.add('hidden');
    drawer.classList.add('hidden');
    return;
  }

  backdrop.classList.remove('hidden');
  drawer.classList.remove('hidden');

  const en = isEn();
  const lang = getLang();
  const posType = part.position_type || POSITION_TYPES.NONE;
  const posOptions = posType !== POSITION_TYPES.NONE ? getPositionOptions(posType) : [];

  const matched = getMatchingListingsForPart(finderState.listings, {
    categoryId: cat.id,
    partId: part.id,
    position: finderState.position,
    make: finderState.make,
    model: finderState.model,
    year: finderState.year,
    engineCC: finderState.engineCC,
    limit: 6
  });

  const browseUrl = buildMarketplaceBrowseUrl({
    categoryId: cat.id,
    partId: part.id,
    position: finderState.position,
    make: finderState.make,
    model: finderState.model,
    year: finderState.year,
    engineCC: finderState.engineCC
  });

  const sellerAddUrl = buildSellerAddPartUrl({
    categoryId: cat.id,
    partId: part.id,
    position: finderState.position,
    make: finderState.make,
    model: finderState.model,
    year: finderState.year,
    engineCC: finderState.engineCC
  });

  const customReqParams = new URLSearchParams();
  if (finderState.make) customReqParams.set('make', finderState.make);
  if (finderState.model) customReqParams.set('model', finderState.model);
  if (finderState.year) customReqParams.set('year', finderState.year);
  if (finderState.engineCC && finderState.engineCC !== 'all') customReqParams.set('engine_cc', finderState.engineCC);
  const vehLabel = formatVehicleFilterLabel({
    make: finderState.make,
    model: finderState.model,
    year: finderState.year,
    engineCC: finderState.engineCC
  }, lang);
  if (vehLabel) customReqParams.set('car', vehLabel);
  customReqParams.set('part', en ? part.name_en : part.name_ar);
  const customReqHref = `/?${customReqParams.toString()}#custom-request-section`;

  // Dynamic Position Selector Pills from catalog position_type
  const allPositionsCount = posOptions.length > 0
    ? getMatchingListingsForPart(finderState.listings, {
        categoryId: cat.id,
        partId: part.id,
        position: '',
        make: finderState.make,
        model: finderState.model,
        year: finderState.year,
        engineCC: finderState.engineCC,
        limit: 1
      }).totalCount
    : 0;

  const positionSelectorHtml = posOptions.length > 0
    ? `
      <div class="rounded-xl border border-[#2B6CB0]/25 bg-[#F8FAFC] p-3.5 space-y-2.5">
        <div class="flex items-start justify-between gap-2">
          <div class="flex items-center gap-2 min-w-0">
            <span class="w-7 h-7 rounded-lg bg-[#2B6CB0]/10 text-[#2B6CB0] inline-flex items-center justify-center shrink-0">
              <span class="material-symbols-outlined text-[16px]" aria-hidden="true">open_with</span>
            </span>
            <div class="min-w-0">
              <p class="text-[13px] font-extrabold text-[#1E293B] leading-tight">
                ${en ? 'Select Side / Position' : 'اختر الجهة / الموقع'}
              </p>
              <p class="text-[11px] font-medium text-neutral-500 mt-0.5">
                ${en ? 'Choose the exact side to filter matching listings' : 'حدّد الجهة المطلوبة لتصفية القطع المتوفرة'}
              </p>
            </div>
          </div>
          <span class="rounded-full bg-[#2B6CB0]/10 border border-[#2B6CB0]/25 px-2.5 py-0.5 text-[11px] font-extrabold text-[#1E4E8C] whitespace-nowrap shrink-0">
            ${escapeHtml(finderState.position ? getPositionLabel(finderState.position, lang) : (en ? 'All Sides' : 'كل الجهات'))}
          </span>
        </div>
        <div class="flex flex-wrap gap-2">
          <button
            type="button"
            data-vpf-pos-pill=""
            aria-pressed="${!finderState.position}"
            class="min-h-[40px] px-3.5 py-1.5 rounded-lg border text-xs sm:text-[13px] font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer ${
              !finderState.position
                ? 'bg-[#1E293B] text-white border-[#1E293B] shadow-sm'
                : 'bg-white text-[#1E293B] border-[#1E293B]/25 hover:border-[#2B6CB0] hover:bg-[#EBF4FF]/60'
            }"
          >
            ${!finderState.position ? '<span class="material-symbols-outlined text-[15px]" aria-hidden="true">check</span>' : ''}
            <span>${en ? 'All' : 'الكل'}</span>
            ${allPositionsCount > 0 ? `<span class="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-extrabold tabular-nums ${!finderState.position ? 'bg-white/20 text-white' : 'bg-[#1E293B]/10 text-[#1E293B]'}">${allPositionsCount}</span>` : ''}
          </button>
          ${posOptions.map((opt) => {
            const active = finderState.position === opt.id;
            const optLabel = en
              ? (opt.en || getPositionLabel(opt.id, 'en') || opt.id)
              : (opt.ar || getPositionLabel(opt.id, 'ar') || opt.id);
            const optCount = getMatchingListingsForPart(finderState.listings, {
              categoryId: cat.id,
              partId: part.id,
              position: opt.id,
              make: finderState.make,
              model: finderState.model,
              year: finderState.year,
              engineCC: finderState.engineCC,
              limit: 1
            }).totalCount;
            return `
              <button
                type="button"
                data-vpf-pos-pill="${escapeHtml(opt.id)}"
                aria-pressed="${active}"
                class="min-h-[40px] px-3.5 py-1.5 rounded-lg border text-xs sm:text-[13px] font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                  active
                    ? 'bg-[#2B6CB0] text-white border-[#2B6CB0] shadow-sm'
                    : 'bg-white text-[#1E293B] border-[#1E293B]/25 hover:border-[#2B6CB0] hover:bg-[#EBF4FF]/60'
                }"
              >
                ${active ? '<span class="material-symbols-outlined text-[15px]" aria-hidden="true">check</span>' : ''}
                <span>${escapeHtml(optLabel)}</span>
                ${optCount > 0 ? `<span class="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-extrabold tabular-nums ${active ? 'bg-white/20 text-white' : 'bg-[#2B6CB0]/10 text-[#1E4E8C]'}">${optCount}</span>` : ''}
              </button>
            `;
          }).join('')}
        </div>
      </div>
    `
    : '';

  // Live listings via shared marketplace ProductCard
  let listingsHtml = '';
  if (matched.items.length > 0) {
    let shownSetDivider = false;
    listingsHtml = `
      <div class="space-y-2.5">
        ${matched.items.map((item, idx) => {
          let divider = '';
          if (item._isCompatibleSetMatch && !shownSetDivider && matched.exactCount > 0) {
            shownSetDivider = true;
            divider = `
              <div class="pt-1 flex items-center gap-2">
                <span class="text-[11px] font-bold text-amber-800 whitespace-nowrap">
                  ${en ? 'Compatible Sets Including This Side' : 'أطقم متوافقة تشمل هذه الجهة'}
                </span>
                <span class="h-px flex-1 bg-amber-300/70"></span>
              </div>
            `;
          }
          return `${divider}${renderMarketplaceProductCard(item, { lang, index: idx, variant: 'compact' })}`;
        }).join('')}
      </div>
    `;
  } else {
    listingsHtml = `
      <div class="rounded-xl border border-dashed border-[#1E293B]/35 bg-[#F7F3E9] p-5 text-center space-y-2.5">
        <span class="material-symbols-outlined text-3xl text-[#1E293B]/60" aria-hidden="true">inventory_2</span>
        <h3 class="text-sm font-extrabold text-[#1E293B]">
          ${en ? 'No live listings for this exact selection yet' : 'لا توجد قطع مدرجة حالياً لهذا الاختيار'}
        </h3>
        <p class="text-xs text-neutral-600 leading-relaxed">
          ${en
            ? 'Try choosing another position above, clearing the vehicle filter, or request this part directly from our verified dealers.'
            : 'جرّب تغيير الجهة أعلاه أو تعديل السيارة، أو أرسل طلباً مجانياً وسنوفرها لك من شبكة تجارنا المعتمدين.'}
        </p>
        <a
          href="${escapeHtml(customReqHref)}"
          class="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-4 py-2 rounded-lg border border-[#1E293B] bg-white hover:bg-[#1E293B] hover:text-white text-xs font-bold text-[#1E293B] transition-colors"
        >
          <span class="material-symbols-outlined text-[16px]" aria-hidden="true">campaign</span>
          <span>${en ? 'Request This Part Free' : 'اطلب هذه القطعة مجاناً'}</span>
        </a>
      </div>
    `;
  }

  const isTransmissionPart = TRANSMISSION_PART_IDS.has(part.id);
  const transmissionToggleHtml = isTransmissionPart
    ? `
      <div data-vpf-transmission-toggle class="rounded-xl border border-[#1E293B]/20 bg-[#F7F3E9] p-3.5 space-y-2.5">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2 min-w-0">
            <span class="w-7 h-7 rounded-lg bg-[#1E293B]/10 text-[#1E293B] inline-flex items-center justify-center shrink-0">
              <span class="material-symbols-outlined text-[16px]" aria-hidden="true">tune</span>
            </span>
            <div class="min-w-0">
              <p class="text-[13px] font-extrabold text-[#1E293B] leading-tight">
                ${en ? 'Transmission Type' : 'نوع الفتيس'}
              </p>
              <p class="text-[11px] font-medium text-neutral-500 mt-0.5">
                ${en ? 'Switch between Automatic and Manual' : 'اختر بين الفتيس الأوتوماتيك أو المانيوال'}
              </p>
            </div>
          </div>
        </div>
        <div role="radiogroup" aria-label="${en ? 'Transmission Type' : 'نوع الفتيس'}" class="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#EFE9DA] border border-[#1E293B]/15">
          ${TRANSMISSION_VARIANT_PARTS.map((variant) => {
            const active = part.id === variant.id;
            const variantCount = getMatchingListingsForPart(finderState.listings, {
              categoryId: cat.id,
              partId: variant.id,
              position: '',
              make: finderState.make,
              model: finderState.model,
              year: finderState.year,
              engineCC: finderState.engineCC,
              limit: 1
            }).totalCount;
            return `
              <button
                type="button"
                role="radio"
                aria-checked="${active}"
                data-vpf-trans-option="${escapeHtml(variant.id)}"
                class="min-h-[42px] px-3 py-2 rounded-lg text-xs sm:text-[13px] font-extrabold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  active
                    ? 'bg-[#1E293B] text-white shadow-sm'
                    : 'bg-transparent text-[#1E293B] hover:bg-white/80'
                }"
              >
                ${active ? '<span class="material-symbols-outlined text-[15px]" aria-hidden="true">check</span>' : ''}
                <span>${escapeHtml(en ? variant.en : variant.ar)}</span>
                <span class="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-mono font-extrabold tabular-nums ${
                  active ? 'bg-white/20 text-white' : 'bg-[#1E293B]/10 text-[#1E293B]'
                }">${variantCount}</span>
              </button>
            `;
          }).join('')}
        </div>
      </div>
    `
    : '';

  const drawerTitleAr = isTransmissionPart ? 'فتيس' : part.name_ar;
  const drawerTitleEn = isTransmissionPart ? 'Transmission' : part.name_en;
  const drawerSubLabel = isTransmissionPart
    ? (en
        ? (part.id === 'manual_transmission' ? 'Manual Transmission' : 'Automatic Transmission')
        : (part.id === 'manual_transmission' ? 'مانيوال — Manual Transmission' : 'أوتوماتيك — Automatic Transmission'))
    : (en ? '' : part.name_en);

  contentEl.innerHTML = `
    <!-- Drawer Header -->
    <div class="px-4 sm:px-5 py-4 bg-[#F7F3E9] border-b border-[#1E293B]/20 flex items-start justify-between gap-3 shrink-0">
      <div class="min-w-0">
        <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-[#1E293B]/25 text-[11px] font-bold text-[#2B6CB0]">
          <span class="material-symbols-outlined text-[14px]" aria-hidden="true">${escapeHtml(CATEGORY_ICONS[cat.id] || 'category')}</span>
          <span>${escapeHtml(en ? cat.name_en : cat.name_ar)}</span>
        </span>
        <h2 id="vpf-drawer-title" class="font-heading text-lg font-black text-[#1E293B] mt-1.5 leading-snug">
          ${escapeHtml(en ? drawerTitleEn : drawerTitleAr)}
        </h2>
        ${drawerSubLabel ? `<p class="text-xs font-semibold text-neutral-600">${escapeHtml(drawerSubLabel)}</p>` : ''}
      </div>
      <button
        type="button"
        data-vpf-close-drawer
        class="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-[#1E293B]/25 bg-white hover:bg-neutral-100 text-[#1E293B] cursor-pointer shrink-0"
        aria-label="${en ? 'Close part panel' : 'إغلاق لوحة القطعة'}"
      >
        <span class="material-symbols-outlined text-[20px]" aria-hidden="true">close</span>
      </button>
    </div>

    <!-- Drawer Scrollable Body -->
    <div class="flex-1 overflow-y-auto px-4 sm:px-5 py-4 space-y-4">
      ${transmissionToggleHtml}
      ${positionSelectorHtml}

      <div class="space-y-2.5">
        <div class="flex items-center justify-between gap-2">
          <h3 class="text-xs font-extrabold uppercase tracking-wide text-[#1E293B]">
            ${en ? 'Live Marketplace Listings' : 'القطع المتوفرة الآن في المتجر'}
          </h3>
          <span class="font-mono text-xs font-bold text-[#2B6CB0] tabular-nums">
            ${en ? `${matched.totalCount} found` : `${matched.totalCount} متاح`}
          </span>
        </div>
        ${listingsHtml}
      </div>
    </div>

    <!-- Drawer Sticky Footer CTAs -->
    <div class="px-4 sm:px-5 py-3.5 bg-[#FFFDF7] border-t border-[#1E293B]/20 space-y-2 shrink-0">
      <a
        href="${escapeHtml(browseUrl)}"
        class="w-full inline-flex items-center justify-center gap-2 min-h-[46px] px-4 py-2.5 rounded-xl bg-[#1E293B] hover:bg-[#0F172A] text-white text-sm font-extrabold transition-colors shadow-sm"
      >
        <span class="material-symbols-outlined text-[19px]" aria-hidden="true">storefront</span>
        <span>${en
          ? `View All Results in Store (${matched.totalCount})`
          : `عرض كل النتائج في المتجر (${matched.totalCount})`}</span>
      </a>

      ${finderState.isSeller ? `
        <a
          href="${escapeHtml(sellerAddUrl)}"
          class="w-full inline-flex items-center justify-center gap-1.5 min-h-[42px] px-4 py-2 rounded-xl border border-[#2B6CB0] bg-[#EBF4FF] hover:bg-[#2B6CB0] hover:text-white text-[#2B6CB0] text-xs font-extrabold transition-colors"
        >
          <span class="material-symbols-outlined text-[18px]" aria-hidden="true">add_circle</span>
          <span>${en ? 'Add This Part to Your Inventory (+)' : 'أضف هذه القطعة لمخزونك (+)'}</span>
        </a>
      ` : ''}
    </div>
  `;

  contentEl.querySelector('[data-vpf-close-drawer]')?.addEventListener('click', closePartDrawer);
  contentEl.querySelectorAll('[data-vpf-trans-option]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextPartId = btn.dataset.vpfTransOption || '';
      if (!nextPartId || nextPartId === finderState.partId) return;
      finderState.partId = nextPartId;
      finderState.position = '';
      syncUrlState({ push: false });
      renderTopBar();
      renderPartDrawer();
    });
  });
  contentEl.querySelectorAll('[data-vpf-pos-pill]').forEach((btn) => {
    btn.addEventListener('click', () => {
      finderState.position = btn.dataset.vpfPosPill || '';
      syncUrlState({ push: false });
      renderPartDrawer();
    });
  });
}

// =============================================================================
// Navigation Helpers
// =============================================================================
function navigateToLevel1() {
  finderState.categoryId = '';
  finderState.partId = '';
  finderState.position = '';
  finderState.hoveredPinId = '';
  syncUrlState({ push: true });
  renderAll();
}

function navigateToCategory(categoryId) {
  const cat = getCategoryRecord(categoryId);
  if (!cat) return;
  finderState.categoryId = cat.id;
  finderState.partId = '';
  finderState.position = '';
  finderState.hoveredPinId = '';
  syncUrlState({ push: true });
  renderAll();
}

function openPartDrawer(partId, defaultPosition = '', { fromDiagramPin = false } = {}) {
  let effectivePartId = partId;
  if (fromDiagramPin && TRANSMISSION_PART_IDS.has(partId)) {
    const autoCount = finderState.availability.partCounts.automatic_transmission || 0;
    const manualCount = finderState.availability.partCounts.manual_transmission || 0;
    if (autoCount === 0 && manualCount > 0) {
      effectivePartId = 'manual_transmission';
    } else {
      effectivePartId = 'automatic_transmission';
    }
  }
  const part = getPartRecord(effectivePartId, finderState.categoryId);
  if (!part) return;
  const changedCategory = finderState.categoryId !== part.category_id;
  finderState.categoryId = part.category_id;
  finderState.partId = part.id;
  finderState.position = part.position_type !== POSITION_TYPES.NONE ? (defaultPosition || '') : '';
  syncUrlState({ push: true });
  renderTopBar();
  if (changedCategory) {
    renderStage();
  } else {
    const diagram = getBuiltInDiagram(finderState.categoryId, { includeConsumables: SHOW_CONSUMABLES });
    const stageEl = document.getElementById('vpf-main-stage');
    if (diagram && stageEl) {
      applyActivePinHighlight(
        stageEl.querySelector('[data-vpf-diagram-frame]'),
        getSelectedPinIdForCurrentStage(diagram)
      );
    }
  }
  renderPartDrawer();
}

function closePartDrawer() {
  if (!finderState.partId) return;
  finderState.partId = '';
  finderState.position = '';
  syncUrlState({ push: true });
  renderTopBar();
  const diagram = getBuiltInDiagram(finderState.categoryId || FULL_CAR_DIAGRAM_ID, { includeConsumables: SHOW_CONSUMABLES });
  const stageEl = document.getElementById('vpf-main-stage');
  if (diagram && stageEl) {
    applyActivePinHighlight(
      stageEl.querySelector('[data-vpf-diagram-frame]'),
      ''
    );
  }
  renderPartDrawer();
}

function renderStage() {
  const stageEl = document.getElementById('vpf-main-stage');
  if (!stageEl) return;

  if (!finderState.categoryId) {
    renderLevel1(stageEl);
  } else {
    renderLevel2(stageEl);
  }
}

function renderAll() {
  renderTopBar();
  renderStage();
  renderPartDrawer();
}

// =============================================================================
// Data Loading & Bootstrap
// =============================================================================
async function loadLiveListings({ forceRefresh = false } = {}) {
  try {
    const listings = await fetchApprovedListings({ forceRefresh }).catch(() => []);
    finderState.listings = Array.isArray(listings) ? listings : [];
    recomputeAvailability();
  } finally {
    finderState.listingsLoading = false;
    renderAll();
  }
}

function initSellerDetection() {
  onAuthStateChanged(auth, async (user) => {
    if (!user || user.isAnonymous) {
      finderState.isSeller = false;
      if (finderState.partId) renderPartDrawer();
      return;
    }
    if (isAuthenticatedSellerUser(user)) {
      finderState.isSeller = true;
      if (finderState.partId) renderPartDrawer();
      return;
    }
    try {
      const profile = await getSellerProfile(user.uid);
      finderState.isSeller = Boolean(profile);
    } catch {
      finderState.isSeller = false;
    }
    if (finderState.partId) renderPartDrawer();
  });
}

function wireGlobalControls() {
  document.getElementById('vpf-back-btn')?.addEventListener('click', () => {
    navigateToLevel1();
  });

  document.getElementById('vpf-drawer-backdrop')?.addEventListener('click', closePartDrawer);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && finderState.partId) {
      closePartDrawer();
    }
  });

  const vehicleForm = document.getElementById('vpf-vehicle-form');
  if (vehicleForm) {
    nestedVehicleController = mountNestedVehicleSearch(vehicleForm, {
      steps: ['make', 'model', 'year', 'engine_cc'],
      autoNavigate: false,
      alertWhenEmpty: true,
      idPrefix: 'vpf-nested-vehicle-search',
      initial: {
        make: finderState.make,
        model: finderState.model,
        year: finderState.year,
        engine_cc: finderState.engineCC || ''
      },
      copyOverrides: {
        ar: {
          floatingLabel: 'فلتر السيارة',
          triggerPlaceholder: 'حدد عربيتك'
        },
        en: {
          floatingLabel: 'Vehicle Filter',
          triggerPlaceholder: 'Select your car'
        }
      },
      onChange: (sel, { fromHover } = {}) => {
        if (fromHover) return;
        const normCC = normalizeEngineCC(sel?.engine_cc ?? sel?.engineCC ?? '') || '';
        const vals = {
          make: sel?.make || '',
          model: sel?.model || '',
          year: sel?.year || '',
          engineCC: normCC === 'all' ? '' : normCC
        };
        applyVehicleFilter(vals, {
          explicitlyCleared: !vals.make && !vals.model && !vals.year && !vals.engineCC,
          keepEditorOpen: true
        });
      },
      onComplete: (sel) => {
        const normCC = normalizeEngineCC(sel?.engine_cc ?? sel?.engineCC ?? '') || '';
        const vals = {
          make: sel?.make || '',
          model: sel?.model || '',
          year: sel?.year || '',
          engineCC: normCC === 'all' ? '' : normCC
        };
        applyVehicleFilter(vals, { explicitlyCleared: !vals.make && !vals.model && !vals.year && !vals.engineCC });
      },
      onClear: () => {
        if (hasActiveVehicleFilter(finderState)) {
          applyVehicleFilter({ make: '', model: '', year: '', engineCC: '' }, { explicitlyCleared: true, keepEditorOpen: true });
        }
      }
    });
  }

  window.addEventListener('popstate', () => {
    const parsed = parseVisualFinderUrlState(window.location.search, {
      includeConsumables: SHOW_CONSUMABLES
    });
    finderState.categoryId = parsed.categoryId;
    finderState.partId = parsed.partId;
    finderState.position = parsed.position;
    finderState.make = parsed.make;
    finderState.model = parsed.model;
    finderState.year = parsed.year;
    finderState.engineCC = parsed.engineCC || '';
    nestedVehicleController?.setState({
      make: parsed.make,
      model: parsed.model,
      year: parsed.year,
      engine_cc: parsed.engineCC || ''
    });
    recomputeAvailability();
    renderAll();
  });

  window.addEventListener('seller-language-changed', () => {
    renderAll();
  });

  window.addEventListener('storage', (event) => {
    if (event.key === APPROVED_LISTINGS_INVALIDATED_AT_KEY) {
      void loadLiveListings({ forceRefresh: true });
    }
  });
}

function bootstrapVisualFinder() {
  // Dev-mode integrity verification against /product-categories.js
  const integrityWarnings = validateBuiltInDiagramsAgainstCatalog();
  if (integrityWarnings.length > 0) {
    console.warn('[VisualCarExplorer] Catalog integrity warnings:', integrityWarnings);
  }

  const rawParams = new URLSearchParams(window.location.search);
  const shouldPromptVehicle = rawParams.get('promptVehicle') === '1';

  const initial = parseVisualFinderUrlState(window.location.search, {
    includeConsumables: SHOW_CONSUMABLES
  });
  finderState.categoryId = initial.categoryId;
  finderState.partId = initial.partId;
  finderState.position = initial.position;
  finderState.make = initial.make;
  finderState.model = initial.model;
  finderState.year = initial.year;
  finderState.engineCC = initial.engineCC || '';

  wireGlobalControls();
  initSellerDetection();
  syncUrlState({ push: false });

  // Render built-in diagram immediately without waiting for network, then populate live counts
  renderAll();
  if (shouldPromptVehicle) {
    toggleVehicleEditor(true);
    const controlStrip = document.getElementById('vpf-control-strip');
    controlStrip?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
  void loadLiveListings({ forceRefresh: true });
}

bootstrapVisualFinder();
