// Pure bulk inventory action planning and selection state helpers for Seller Dashboard.
// Zero external dependencies so this module works identically in Node.js tests and browser ESM.

export const BULK_ACTIONS = Object.freeze({
  CONFIRM: 'confirm',
  UNCONFIRM: 'unconfirm',
  MAKE_AVAILABLE: 'make-available',
  MAKE_UNAVAILABLE: 'make-unavailable',
  DELETE: 'delete'
});

const VALID_BULK_ACTIONS = new Set(Object.values(BULK_ACTIONS));

export function hasAvailableStock(listing, trackInventory = false) {
  const effectiveTracking = listing?.trackInventory !== undefined
    ? Boolean(listing.trackInventory)
    : Boolean(trackInventory);
  if (!effectiveTracking) return true;
  const qty = Math.max(0, Number(listing?.quantity ?? 1));
  const reserved = Math.max(0, Number(listing?.reservedQuantity || 0));
  return qty - reserved > 0;
}

export function getSelectionState(visibleIds = [], selectedIds = new Set()) {
  const selectedSet = selectedIds instanceof Set ? selectedIds : new Set(selectedIds || []);
  const uniqueVisible = Array.from(new Set((visibleIds || []).filter(Boolean)));
  const totalVisibleCount = uniqueVisible.length;
  let selectedVisibleCount = 0;

  for (const id of uniqueVisible) {
    if (selectedSet.has(id)) selectedVisibleCount += 1;
  }

  return {
    totalVisibleCount,
    selectedVisibleCount,
    totalSelectedCount: selectedSet.size,
    allVisibleSelected: totalVisibleCount > 0 && selectedVisibleCount === totalVisibleCount,
    someVisibleSelected: selectedVisibleCount > 0 && selectedVisibleCount < totalVisibleCount
  };
}

/**
 * Plans a bulk action against the seller's marked listings.
 * Returns normalized update batches so the caller can execute 1-2 bulk queries
 * instead of N sequential single-row writes.
 */
export function planBulkListingAction({
  action,
  listings = [],
  selectedIds = [],
  trackInventory = false
} = {}) {
  if (!VALID_BULK_ACTIONS.has(action)) {
    throw new Error('إجراء جماعي غير صالح.');
  }

  const selectedSet = selectedIds instanceof Set
    ? selectedIds
    : new Set(Array.isArray(selectedIds) ? selectedIds : []);

  const selectedListings = (Array.isArray(listings) ? listings : []).filter(
    item => item && item.id && selectedSet.has(item.id)
  );
  const allTargetIds = selectedListings.map(item => item.id);

  if (allTargetIds.length === 0) {
    return {
      action,
      selectedCount: 0,
      targetIds: [],
      batches: [],
      skippedIds: [],
      skippedReason: null
    };
  }

  if (action === BULK_ACTIONS.CONFIRM) {
    const withStockIds = [];
    const zeroStockIds = [];
    for (const item of selectedListings) {
      if (hasAvailableStock(item, trackInventory)) {
        withStockIds.push(item.id);
      } else {
        zeroStockIds.push(item.id);
      }
    }
    const batches = [];
    if (withStockIds.length > 0) {
      batches.push({ ids: withStockIds, updates: { status: 'approved', isAvailable: true } });
    }
    if (zeroStockIds.length > 0) {
      batches.push({ ids: zeroStockIds, updates: { status: 'approved', isAvailable: false } });
    }
    return {
      action,
      selectedCount: allTargetIds.length,
      targetIds: allTargetIds,
      batches,
      skippedIds: [],
      skippedReason: null
    };
  }

  if (action === BULK_ACTIONS.UNCONFIRM) {
    return {
      action,
      selectedCount: allTargetIds.length,
      targetIds: allTargetIds,
      batches: [{ ids: allTargetIds, updates: { status: 'pending' } }],
      skippedIds: [],
      skippedReason: null
    };
  }

  if (action === BULK_ACTIONS.MAKE_AVAILABLE) {
    const eligibleIds = [];
    const skippedIds = [];
    for (const item of selectedListings) {
      if (hasAvailableStock(item, trackInventory)) {
        eligibleIds.push(item.id);
      } else {
        skippedIds.push(item.id);
      }
    }
    return {
      action,
      selectedCount: allTargetIds.length,
      targetIds: eligibleIds,
      batches: eligibleIds.length > 0
        ? [{ ids: eligibleIds, updates: { isAvailable: true } }]
        : [],
      skippedIds,
      skippedReason: skippedIds.length > 0 ? 'zero-stock' : null
    };
  }

  if (action === BULK_ACTIONS.MAKE_UNAVAILABLE) {
    return {
      action,
      selectedCount: allTargetIds.length,
      targetIds: allTargetIds,
      batches: [{ ids: allTargetIds, updates: { isAvailable: false } }],
      skippedIds: [],
      skippedReason: null
    };
  }

  // BULK_ACTIONS.DELETE
  return {
    action: BULK_ACTIONS.DELETE,
    selectedCount: allTargetIds.length,
    targetIds: allTargetIds,
    batches: [],
    skippedIds: [],
    skippedReason: null
  };
}

/**
 * Pure helper to apply a completed bulk action plan to an in-memory listings array.
 */
export function applyBulkActionLocally(listings = [], plan = null, deletedIds = []) {
  if (!Array.isArray(listings) || !plan) return Array.isArray(listings) ? [...listings] : [];

  if (plan.action === BULK_ACTIONS.DELETE) {
    const deletedSet = new Set(deletedIds.length > 0 ? deletedIds : plan.targetIds);
    return listings.filter(item => !deletedSet.has(item.id));
  }

  const updatesById = new Map();
  for (const batch of plan.batches || []) {
    for (const id of batch.ids || []) {
      updatesById.set(id, batch.updates);
    }
  }

  return listings.map(item => {
    const patch = updatesById.get(item.id);
    return patch ? { ...item, ...patch } : item;
  });
}
