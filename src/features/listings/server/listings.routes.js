import express from 'express';
import { ADMIN_MAX_BULK_ITEMS, validateAdminListingDraft } from '../../admin/admin-helpers.js';
import {
  LISTING_PHOTOS_BUCKET,
  extractListingPhotoStoragePaths
} from '../../../shared/server/supabase-server.js';

function buildSellerListingRow(validatedListing, sellerProfile) {
  const sellerLocation = [sellerProfile.governorate, sellerProfile.area].filter(Boolean).join(' - ')
    || sellerProfile.address
    || '';
  const nowIso = new Date().toISOString();
  return {
    ...validatedListing,
    seller_id: sellerProfile.id,
    seller_profile_id: sellerProfile.id,
    seller_name: String(sellerProfile.store_name || sellerProfile.seller_name || 'Seller').trim().slice(0, 200),
    seller_contact: String(sellerProfile.phone || '').trim().slice(0, 60),
    seller_location: String(sellerLocation).trim().slice(0, 200),
    track_inventory: Boolean(sellerProfile.track_inventory),
    reserved_quantity: 0,
    rejection_reason: null,
    created_at: nowIso,
    updated_at: nowIso
  };
}

export function createAdminListingsRouter({
  logger,
  asyncHandler,
  ADMIN_UUID_REGEX,
  authenticateAdminRequest,
  requireConfiguredAdminClient,
  writeAdminAuditLog
}) {
  const router = express.Router();

  // POST /api/admin/listings — super_admin only: create a single product on behalf of a target seller
  router.post('/api/admin/listings', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: true, requireSuperAdmin: true });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    const sellerId = String(req.body?.sellerId || '').trim();
    if (!ADMIN_UUID_REGEX.test(sellerId)) {
      res.status(400).json({ error: 'Please select a valid seller account.' });
      return;
    }

    const { data: sellerProfile, error: sellerErr } = await adminClient
      .from('seller_profiles')
      .select('id, seller_name, store_name, phone, governorate, area, address, track_inventory, is_suspended')
      .eq('id', sellerId)
      .maybeSingle();

    if (req.timedOut || res.headersSent) return;
    if (sellerErr) {
      res.status(500).json({ error: 'Failed to look up target seller profile.' });
      return;
    }
    if (!sellerProfile) {
      res.status(404).json({ error: 'Target seller profile was not found.' });
      return;
    }

    const defaultStatus = String(req.body?.status || 'approved').trim().toLowerCase() === 'pending'
      ? 'pending'
      : 'approved';
    const validated = validateAdminListingDraft(req.body || {}, { defaultStatus });
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }

    const rowPayload = buildSellerListingRow(validated.listing, sellerProfile);
    let { data: created, error: insertErr } = await adminClient
      .from('listings')
      .insert(rowPayload)
      .select('*')
      .single();
    if (insertErr && (insertErr.code === '42703' || insertErr.code === 'PGRST204')) {
      const msg = String(insertErr.message || '').toLowerCase();
      if (msg.includes('position') || msg.includes('engine_cc')) {
        const compatPayload = { ...rowPayload };
        if (msg.includes('position')) delete compatPayload.position;
        if (msg.includes('engine_cc')) delete compatPayload.engine_cc;
        ({ data: created, error: insertErr } = await adminClient
          .from('listings')
          .insert(compatPayload)
          .select('*')
          .single());
        if (insertErr && (insertErr.code === '42703' || insertErr.code === 'PGRST204')) {
          const fallbackPayload = { ...compatPayload };
          delete fallbackPayload.position;
          delete fallbackPayload.engine_cc;
          ({ data: created, error: insertErr } = await adminClient
            .from('listings')
            .insert(fallbackPayload)
            .select('*')
            .single());
        }
      }
    }

    if (req.timedOut || res.headersSent) return;
    if (insertErr) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'admin_listing_create_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        userId: ctx.claims.uid,
        sellerId,
        code: insertErr.code || null,
        message: insertErr.message || 'Insert failed'
      }));
      res.status(500).json({ error: 'Failed to create listing on behalf of the seller.' });
      return;
    }

    await writeAdminAuditLog(
      adminClient,
      {
        adminId: ctx.claims.uid,
        adminEmail: ctx.access.email,
        action: 'listing.admin_create',
        targetType: 'listing',
        targetId: String(created?.id || sellerId),
        details: {
          sellerId,
          storeName: sellerProfile.store_name || sellerProfile.seller_name || '',
          partName: rowPayload.part_name,
          status: rowPayload.status,
          price: rowPayload.price
        }
      },
      { logger }
    );

    if (req.timedOut || res.headersSent) return;
    res.status(201).json({ listing: created || rowPayload });
  }));

  // POST /api/admin/listings/bulk — super_admin only: bulk import up to 500 products on behalf of a target seller
  router.post('/api/admin/listings/bulk', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: true, requireSuperAdmin: true });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    const sellerId = String(req.body?.sellerId || '').trim();
    if (!ADMIN_UUID_REGEX.test(sellerId)) {
      res.status(400).json({ error: 'Please select a valid seller account.' });
      return;
    }

    const rawItems = Array.isArray(req.body?.items) ? req.body.items : null;
    if (!rawItems || rawItems.length === 0) {
      res.status(400).json({ error: 'Provide at least one product item to import.' });
      return;
    }
    if (rawItems.length > ADMIN_MAX_BULK_ITEMS) {
      res.status(400).json({ error: `A maximum of ${ADMIN_MAX_BULK_ITEMS} products can be imported per batch.` });
      return;
    }

    const { data: sellerProfile, error: sellerErr } = await adminClient
      .from('seller_profiles')
      .select('id, seller_name, store_name, phone, governorate, area, address, track_inventory, is_suspended')
      .eq('id', sellerId)
      .maybeSingle();

    if (req.timedOut || res.headersSent) return;
    if (sellerErr) {
      res.status(500).json({ error: 'Failed to look up target seller profile.' });
      return;
    }
    if (!sellerProfile) {
      res.status(404).json({ error: 'Target seller profile was not found.' });
      return;
    }

    const defaultStatus = String(req.body?.status || 'approved').trim().toLowerCase() === 'pending'
      ? 'pending'
      : 'approved';

    const validRows = [];
    const errors = [];
    rawItems.forEach((rawItem, idx) => {
      const validated = validateAdminListingDraft(rawItem, { defaultStatus });
      if (!validated.ok) {
        errors.push({ index: idx, rowNumber: idx + 1, error: validated.error });
      } else {
        validRows.push(buildSellerListingRow(validated.listing, sellerProfile));
      }
    });

    if (validRows.length === 0) {
      res.status(400).json({
        error: 'None of the submitted rows passed validation.',
        importedCount: 0,
        skippedCount: errors.length,
        errors: errors.slice(0, 50)
      });
      return;
    }

    const CHUNK_SIZE = 100;
    const insertedListings = [];
    for (let offset = 0; offset < validRows.length; offset += CHUNK_SIZE) {
      const chunk = validRows.slice(offset, offset + CHUNK_SIZE);
      let { data: chunkData, error: chunkErr } = await adminClient
        .from('listings')
        .insert(chunk)
        .select('*');
      if (chunkErr && (chunkErr.code === '42703' || chunkErr.code === 'PGRST204')) {
        const msg = String(chunkErr.message || '').toLowerCase();
        if (msg.includes('position') || msg.includes('engine_cc')) {
          const compatChunk = chunk.map((item) => {
            const copy = { ...item };
            if (msg.includes('position')) delete copy.position;
            if (msg.includes('engine_cc')) delete copy.engine_cc;
            return copy;
          });
          ({ data: chunkData, error: chunkErr } = await adminClient
            .from('listings')
            .insert(compatChunk)
            .select('*'));
          if (chunkErr && (chunkErr.code === '42703' || chunkErr.code === 'PGRST204')) {
            const fallbackChunk = compatChunk.map(({ position: _p, engine_cc: _c, ...rest }) => rest);
            ({ data: chunkData, error: chunkErr } = await adminClient
              .from('listings')
              .insert(fallbackChunk)
              .select('*'));
          }
        }
      }

      if (req.timedOut || res.headersSent) return;
      if (chunkErr) {
        logger?.error?.(JSON.stringify({
          level: 'error',
          event: 'admin_listing_bulk_insert_failed',
          timestamp: new Date().toISOString(),
          requestId: req.requestId || null,
          userId: ctx.claims.uid,
          sellerId,
          offset,
          chunkSize: chunk.length,
          code: chunkErr.code || null,
          message: chunkErr.message || 'Bulk insert failed'
        }));
        res.status(500).json({
          error: 'Bulk product import failed partway through.',
          importedCount: insertedListings.length,
          errors: errors.slice(0, 50)
        });
        return;
      }
      if (Array.isArray(chunkData)) {
        insertedListings.push(...chunkData);
      } else {
        insertedListings.push(...chunk);
      }
    }

    await writeAdminAuditLog(
      adminClient,
      {
        adminId: ctx.claims.uid,
        adminEmail: ctx.access.email,
        action: 'listing.admin_bulk_import',
        targetType: 'seller',
        targetId: sellerId,
        details: {
          sellerId,
          storeName: sellerProfile.store_name || sellerProfile.seller_name || '',
          importedCount: insertedListings.length,
          skippedCount: errors.length,
          status: defaultStatus
        }
      },
      { logger }
    );

    if (req.timedOut || res.headersSent) return;
    res.status(201).json({
      importedCount: insertedListings.length,
      skippedCount: errors.length,
      errors: errors.slice(0, 50),
      listings: insertedListings
    });
  }));

  // DELETE /api/admin/listings/:listingId — removes photos from listing-photos bucket, deletes row, logs audit entry
  router.delete('/api/admin/listings/:listingId', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: true });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    const listingId = String(req.params.listingId || '').trim();
    if (!ADMIN_UUID_REGEX.test(listingId)) {
      res.status(400).json({ error: 'Invalid listing ID format.' });
      return;
    }

    const { data: listing, error: fetchErr } = await adminClient
      .from('listings')
      .select('id, part_name, seller_id, photo_urls')
      .eq('id', listingId)
      .maybeSingle();

    if (fetchErr) {
      res.status(500).json({ error: 'Failed to look up listing.' });
      return;
    }
    if (!listing) {
      res.status(404).json({ error: 'Listing not found.' });
      return;
    }

    const { error: deleteErr } = await adminClient
      .from('listings')
      .delete()
      .eq('id', listingId);

    if (deleteErr) {
      if (deleteErr.code === '23503') {
        res.status(409).json({
          error: 'Cannot delete this listing because it has linked orders. Reject or disable it instead.'
        });
        return;
      }
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'admin_listing_delete_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        userId: ctx.claims.uid,
        listingId,
        code: deleteErr.code || null,
        message: deleteErr.message || 'Delete failed'
      }));
      res.status(500).json({ error: 'Failed to delete listing.' });
      return;
    }

    // Best-effort storage photo cleanup after database row deletion succeeds
    const storagePaths = extractListingPhotoStoragePaths(listing.photo_urls, LISTING_PHOTOS_BUCKET);
    let removedPhotosCount = 0;
    if (storagePaths.length > 0 && adminClient.storage?.from) {
      try {
        const { error: storageErr } = await adminClient.storage
          .from(LISTING_PHOTOS_BUCKET)
          .remove(storagePaths);
        if (!storageErr) {
          removedPhotosCount = storagePaths.length;
        }
      } catch {
        // Non-fatal: listing row is already deleted
      }
    }

    await writeAdminAuditLog(
      adminClient,
      {
        adminId: ctx.claims.uid,
        adminEmail: ctx.access.email,
        action: 'listing.delete',
        targetType: 'listing',
        targetId: listingId,
        details: {
          partName: listing.part_name || '',
          sellerId: listing.seller_id || null,
          removedPhotosCount
        }
      },
      { logger }
    );

    if (req.timedOut || res.headersSent) return;
    res.status(200).json({
      deleted: true,
      listingId,
      removedPhotosCount
    });
  }));

  return router;
}
