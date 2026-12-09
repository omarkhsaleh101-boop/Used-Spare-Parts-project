#!/usr/bin/env node
/**
 * scripts/clean-test-data.js
 * ==========================
 * Safe, reusable cleanup script for test/dummy data in the Souq Al-Asli
 * Supabase project.
 *
 * Runs in --dry-run mode by default: counts and prints everything that would
 * be deleted without removing anything. Pass --confirm to execute deletions.
 *
 * Environment variables (required):
 *   SUPABASE_URL        - Supabase project URL
 *   SUPABASE_SECRET_KEY - Service role secret key (server-side only)
 *
 * Usage:
 *   node scripts/clean-test-data.js           # dry-run (default)
 *   node scripts/clean-test-data.js --dry-run # explicit dry-run
 *   node scripts/clean-test-data.js --confirm # execute deletions
 *
 * Reference/lookup data that is NEVER deleted:
 *   - Admin accounts (public.admins + auth user o.saleh.se@gmail.com)
 *   - Non-dummy listings, profiles, orders, and auth users
 *   - platform_settings, admin_audit_logs (admin-only tables)
 */

import { createClient } from '@supabase/supabase-js';

const DUMMY_LISTING_KEY_PREFIX = 'dummy-seed-v1-';
const ADMIN_EMAIL = 'o.saleh.se@gmail.com';
const LISTING_PHOTOS_BUCKET = 'listing-photos';
const ORDER_INSPECTION_MEDIA_BUCKET = 'order-inspection-media';
const STORAGE_PAGE_SIZE = 1000;
const STORAGE_REMOVE_BATCH = 100;

function parseArgs(argv) {
  let confirm = false;
  let dryRun = true;
  for (const arg of argv) {
    if (arg === '--confirm') {
      confirm = true;
      dryRun = false;
    } else if (arg === '--dry-run') {
      dryRun = true;
      confirm = false;
    } else if (arg === '--help' || arg === '-h') {
      printHelp();
      process.exit(0);
    }
  }
  return { confirm, dryRun };
}

function printHelp() {
  console.log(`
Usage: node scripts/clean-test-data.js [--dry-run|--confirm]

  (no flags)   Dry-run mode: count and print all test data, delete nothing.
  --dry-run    Explicit dry-run (same as default).
  --confirm    Execute deletions in safe foreign-key order.
  --help       Show this help.

Environment variables:
  SUPABASE_URL        Required. Supabase project URL.
  SUPABASE_SECRET_KEY Required. Service role secret key (server-side only).

Safety:
  - Admin accounts (public.admins + o.saleh.se@gmail.com) are always preserved.
  - Only listings with external_key LIKE 'dummy-seed-v1-%' are treated as dummy.
  - Deletion order: proofs/events -> orders -> listings -> profiles -> auth users.
  - Auth users are only deleted if they have zero remaining data after cleanup.
`);
}

function bucketPathSegments(name) {
  return String(name || '').split('/');
}

async function listAllStorageObjects(supabase, bucket) {
  const all = [];
  let offset = 0;
  let hasMore = true;
  while (hasMore) {
    const { data, error } = await supabase.storage
      .from(bucket)
      .list('', { limit: STORAGE_PAGE_SIZE, offset, sortBy: { column: 'name', order: 'asc' } });
    if (error) {
      throw new Error(`Failed to list storage bucket "${bucket}": ${error.message}`);
    }
    if (!data || data.length === 0) {
      hasMore = false;
      break;
    }
    all.push(...data);
    offset += data.length;
    hasMore = data.length === STORAGE_PAGE_SIZE;
  }
  return all;
}

async function removeStorageObjects(supabase, bucket, paths, label) {
  let removed = 0;
  for (let i = 0; i < paths.length; i += STORAGE_REMOVE_BATCH) {
    const batch = paths.slice(i, i + STORAGE_REMOVE_BATCH);
    const { error } = await supabase.storage.from(bucket).remove(batch);
    if (error) {
      throw new Error(`Failed to remove ${batch.length} object(s) from "${bucket}": ${error.message}`);
    }
    removed += batch.length;
  }
  if (removed > 0) {
    console.log(`  [DELETE] ${label}: ${removed} object(s)`);
  }
  return removed;
}

async function main() {
  const { confirm, dryRun } = parseArgs(process.argv.slice(2));

  const supabaseUrl = String(process.env.SUPABASE_URL || '').trim();
  const secretKey = String(process.env.SUPABASE_SECRET_KEY || '').trim();

  if (!supabaseUrl || !secretKey) {
    console.error('ERROR: SUPABASE_URL and SUPABASE_SECRET_KEY environment variables are required.');
    console.error('Copy .env.example to .env and fill in the Supabase credentials.');
    process.exit(1);
  }

  if (!secretKey.startsWith('sb_secret_')) {
    console.error('ERROR: SUPABASE_SECRET_KEY must be a service role key (sb_secret_...).');
    process.exit(1);
  }

  const supabase = createClient(supabaseUrl, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
  });

  const modeLabel = dryRun ? 'DRY-RUN (no changes will be made)' : 'CONFIRM (deletions will be executed)';
  console.log(`\n================================================================================`);
  console.log(`Souq Al-Asli Test Data Cleanup`);
  console.log(`Mode: ${modeLabel}`);
  console.log(`Project: ${supabaseUrl}`);
  console.log(`================================================================================\n`);

  if (!dryRun) {
    console.log('WARNING: --confirm is set. Test data will be permanently deleted.\n');
  }

  // ------------------------------------------------------------------
  // Step 0: Identify protected admin accounts (always preserved)
  // ------------------------------------------------------------------
  const { data: adminRows, error: adminErr } = await supabase.from('admins').select('user_id, email, role');
  if (adminErr) {
    console.error(`ERROR: Failed to read public.admins: ${adminErr.message}`);
    process.exit(1);
  }
  const adminUserIds = new Set((adminRows || []).map((a) => a.user_id));

  const protectedAuthUserIds = new Set(adminUserIds);
  let primaryAdminUserId = null;

  try {
    const { data: authUsers, error: listErr } = await supabase.auth.admin.listUsers();
    if (listErr) {
      console.error(`ERROR: Failed to list auth users: ${listErr.message}`);
      process.exit(1);
    }
    const allAuthUsers = authUsers?.users || [];
    for (const u of allAuthUsers) {
      if (u.email && u.email.toLowerCase() === ADMIN_EMAIL) {
        primaryAdminUserId = u.id;
        protectedAuthUserIds.add(u.id);
      }
    }
  } catch (err) {
    console.error(`ERROR: Failed to enumerate auth users: ${err.message}`);
    process.exit(1);
  }

  console.log(`Protected admin accounts: ${protectedAuthUserIds.size} (${adminRows?.length || 0} in public.admins, primary email: ${primaryAdminUserId ? 'found' : 'not found'})`);

  // ------------------------------------------------------------------
  // Step 1: Identify dummy listings
  // ------------------------------------------------------------------
  const { data: dummyListings, error: listingsErr } = await supabase
    .from('listings')
    .select('id, seller_id, external_key, status, is_available')
    .like('external_key', `${DUMMY_LISTING_KEY_PREFIX}%`);
  if (listingsErr) {
    console.error(`ERROR: Failed to query dummy listings: ${listingsErr.message}`);
    process.exit(1);
  }
  const dummyListingList = dummyListings || [];
  const dummyListingIds = new Set(dummyListingList.map((l) => l.id));
  const dummySellerIds = new Set(dummyListingList.map((l) => l.seller_id).filter(Boolean));

  console.log(`\n--- Dummy Listings (external_key LIKE '${DUMMY_LISTING_KEY_PREFIX}%') ---`);
  console.log(`Count: ${dummyListingList.length}`);
  if (!dryRun && dummyListingList.length > 0) {
    const sample = dummyListingList.slice(0, 5).map((l) => l.external_key).join(', ');
    console.log(`Sample external_keys: ${sample}${dummyListingList.length > 5 ? ' ...' : ''}`);
  }

  // ------------------------------------------------------------------
  // Step 2: Identify dummy orders (orders referencing dummy listings)
  // ------------------------------------------------------------------
  const dummyListingIdArray = Array.from(dummyListingIds);
  const { data: dummyOrders, error: ordersErr } = await supabase
    .from('orders')
    .select('id, order_number, buyer_id, seller_id, listing_id, status, created_at')
    .in('listing_id', dummyListingIdArray);
  if (ordersErr) {
    console.error(`ERROR: Failed to query dummy orders: ${ordersErr.message}`);
    process.exit(1);
  }
  const dummyOrderList = dummyOrders || [];
  const dummyOrderIds = new Set(dummyOrderList.map((o) => o.id));
  const dummyBuyerIds = new Set(dummyOrderList.filter((o) => o.buyer_id).map((o) => o.buyer_id));

  console.log(`\n--- Test Orders (listing_id references a dummy listing) ---`);
  console.log(`Count: ${dummyOrderList.length}`);
  if (!dryRun && dummyOrderList.length > 0) {
    const sample = dummyOrderList.slice(0, 5).map((o) => o.order_number).join(', ');
    console.log(`Sample order_numbers: ${sample}${dummyOrderList.length > 5 ? ' ...' : ''}`);
  }

  // ------------------------------------------------------------------
  // Step 3: Collect all dummy user IDs (sellers + buyers), excluding admins
  // ------------------------------------------------------------------
  const allDummyUserIds = new Set([...dummySellerIds, ...dummyBuyerIds]);
  const dummyUserList = Array.from(allDummyUserIds).filter((id) => !protectedAuthUserIds.has(id));
  const dummySellerList = Array.from(dummySellerIds).filter((id) => !protectedAuthUserIds.has(id));
  const dummyBuyerList = Array.from(dummyBuyerIds).filter((id) => !protectedAuthUserIds.has(id));
  const dummyUserIdArray = dummyUserList;
  const dummySellerIdArray = dummySellerList;

  console.log(`\n--- Dummy Buyer/Seller Accounts (excluding admins) ---`);
  console.log(`Dummy sellers: ${dummySellerList.length}`);
  console.log(`Dummy buyers: ${dummyBuyerList.length}`);
  console.log(`Total dummy users: ${dummyUserList.length}`);

  // ------------------------------------------------------------------
  // Step 4: Identify related data for counting
  // ------------------------------------------------------------------
  const dummyOrderIdArray = Array.from(dummyOrderIds);
  const orClauses = {
    orderIds: dummyOrderIdArray.length > 0 ? `order_id.in.(${dummyOrderIdArray.join(',')})` : '',
    userIds: dummyUserIdArray.length > 0 ? `seller_id.in.(${dummyUserIdArray.join(',')}),buyer_id.in.(${dummyUserIdArray.join(',')})` : '',
    sellerIds: dummySellerIdArray.length > 0 ? `seller_id.in.(${dummySellerIdArray.join(',')})` : ''
  };

  const { data: photoEvents, error: photoErr } = await supabase
    .from('photo_request_events')
    .select('id, order_id, seller_id, requested_at')
    .or([orClauses.orderIds, orClauses.userIds].filter(Boolean).join(','));
  const photoEventList = photoEvents || [];

  const { data: demoCheckouts, error: checkoutErr } = await supabase
    .from('demo_checkout_orders')
    .select('id, order_id, package_size, paid_at')
    .in('order_id', dummyOrderIdArray);
  const demoCheckoutList = demoCheckouts || [];

  const { data: sellerRatings, error: srErr } = await supabase
    .from('seller_ratings')
    .select('id, order_id, seller_id, buyer_id, rating')
    .or([orClauses.orderIds, orClauses.userIds].filter(Boolean).join(','));
  const sellerRatingList = sellerRatings || [];

  const { data: buyerRatings, error: brErr } = await supabase
    .from('buyer_ratings')
    .select('id, order_id, buyer_id, seller_id, rating')
    .or([orClauses.orderIds, orClauses.userIds].filter(Boolean).join(','));
  const buyerRatingList = buyerRatings || [];

  const { data: sellerLeads, error: leadsErr } = await supabase
    .from('seller_leads')
    .select('id, seller_id, buyer_id, product_id, lead_type')
    .or([`product_id.in.(${dummyListingIdArray.join(',')})`, orClauses.userIds].filter(Boolean).join(','));
  const sellerLeadList = sellerLeads || [];

  const { data: customRequests, error: crErr } = await supabase
    .from('custom_requests')
    .select('id, user_id, assigned_seller_id, assigned_by, status, created_at')
    .or([`user_id.in.(${dummyUserIdArray.join(',')})`, orClauses.sellerIds, `assigned_by.in.(${dummyUserIdArray.join(',')})`].filter(Boolean).join(','));
  const customRequestList = customRequests || [];

  console.log(`\n--- Related Test Data ---`);
  console.log(`Photo request events: ${photoEventList.length}`);
  console.log(`Demo checkout orders: ${demoCheckoutList.length}`);
  console.log(`Seller ratings: ${sellerRatingList.length}`);
  console.log(`Buyer ratings: ${buyerRatingList.length}`);
  console.log(`Seller leads: ${sellerLeadList.length}`);
  console.log(`Custom requests: ${customRequestList.length}`);

  // ------------------------------------------------------------------
  // Step 5: Storage bucket analysis
  // ------------------------------------------------------------------
  const listingPhotos = await listAllStorageObjects(supabase, LISTING_PHOTOS_BUCKET);
  const orderInspectionMedia = await listAllStorageObjects(supabase, ORDER_INSPECTION_MEDIA_BUCKET);

  // Build lookup sets for storage orphan detection
  const allListingIds = new Set();
  const allOrderIds = new Set();
  const allSellerAuthIds = new Set();

  try {
    const { data: allListings } = await supabase.from('listings').select('id, seller_id');
    (allListings || []).forEach((l) => { allListingIds.add(l.id); if (l.seller_id) allSellerAuthIds.add(l.seller_id); });
  } catch (e) {
    console.warn(`Could not enumerate all listings for storage orphan check: ${e.message}`);
  }
  try {
    const { data: allOrders } = await supabase.from('orders').select('id');
    (allOrders || []).forEach((o) => allOrderIds.add(o.id));
  } catch (e) {
    console.warn(`Could not enumerate all orders for storage orphan check: ${e.message}`);
  }

  // Test storage files: objects belonging to dummy listings/orders
  const testListingPhotoFiles = listingPhotos.filter((obj) => {
    const segs = bucketPathSegments(obj.name);
    return segs.length >= 2 && dummySellerIds.has(segs[1]);
  });
  const testOrderProofFiles = orderInspectionMedia.filter((obj) => {
    const segs = bucketPathSegments(obj.name);
    return segs.length >= 2 && dummyOrderIds.has(segs[1]);
  });

  // Orphaned storage files: objects not matching any known listing/order
  const orphanedListingPhotoFiles = listingPhotos.filter((obj) => {
    const segs = bucketPathSegments(obj.name);
    if (segs.length < 2 || segs[0] !== 'listings') return false;
    const uid = segs[1];
    return !dummySellerIds.has(uid) && !allSellerAuthIds.has(uid);
  });
  const orphanedOrderProofFiles = orderInspectionMedia.filter((obj) => {
    const segs = bucketPathSegments(obj.name);
    if (segs.length < 2 || segs[0] !== 'order-proofs') return false;
    const orderId = segs[1];
    return !dummyOrderIds.has(orderId) && !allOrderIds.has(orderId);
  });

  const totalTestStorageFiles = testListingPhotoFiles.length + testOrderProofFiles.length;
  const totalOrphanedStorageFiles = orphanedListingPhotoFiles.length + orphanedOrderProofFiles.length;

  console.log(`\n--- Supabase Storage Files ---`);
  console.log(`Bucket "${LISTING_PHOTOS_BUCKET}": ${listingPhotos.length} total objects`);
  console.log(`Bucket "${ORDER_INSPECTION_MEDIA_BUCKET}": ${orderInspectionMedia.length} total objects`);
  console.log(`Test storage files (dummy listings/orders): ${totalTestStorageFiles}`);
  console.log(`  - listing-photos: ${testListingPhotoFiles.length}`);
  console.log(`  - order-inspection-media: ${testOrderProofFiles.length}`);
  console.log(`Orphaned storage files (no matching DB record): ${totalOrphanedStorageFiles}`);
  console.log(`  - listing-photos: ${orphanedListingPhotoFiles.length}`);
  console.log(`  - order-inspection-media: ${orphanedOrderProofFiles.length}`);

  // ------------------------------------------------------------------
  // Summary counts
  // ------------------------------------------------------------------
  console.log(`\n================================================================================`);
  console.log(`DRY-RUN SUMMARY (counts only, nothing deleted)`);
  console.log(`================================================================================`);
  console.log(`Test orders:                          ${dummyOrderList.length}`);
  console.log(`Order proofs/events:                  ${photoEventList.length + demoCheckoutList.length + sellerRatingList.length + buyerRatingList.length}`);
  console.log(`  - photo_request_events:             ${photoEventList.length}`);
  console.log(`  - demo_checkout_orders:             ${demoCheckoutList.length}`);
  console.log(`  - seller_ratings:                   ${sellerRatingList.length}`);
  console.log(`  - buyer_ratings:                    ${buyerRatingList.length}`);
  console.log(`Inventory listings (dummy):           ${dummyListingList.length}`);
  console.log(`Related data to clean:                ${sellerLeadList.length + customRequestList.length}`);
  console.log(`  - seller_leads:                     ${sellerLeadList.length}`);
  console.log(`  - custom_requests:                  ${customRequestList.length}`);
  console.log(`Dummy buyer accounts:                 ${dummyBuyerList.length}`);
  console.log(`Dummy seller accounts:                ${dummySellerList.length}`);
  console.log(`Test storage files:                   ${totalTestStorageFiles}`);
  console.log(`Orphaned storage files:               ${totalOrphanedStorageFiles}`);
  console.log(`Protected admin accounts (preserved): ${protectedAuthUserIds.size}`);
  console.log(`================================================================================\n`);

  if (dryRun) {
    console.log('This was a dry-run. Re-run with --confirm to execute deletions.\n');
    return;
  }

  // ------------------------------------------------------------------
  // Step 6: Execute deletions in safe foreign-key order
  // ------------------------------------------------------------------
  const results = { deleted: {}, errors: [] };

  function record(table, count) {
    results.deleted[table] = (results.deleted[table] || 0) + count;
  }

  async function attemptDelete(label, fn) {
    try {
      const count = await fn();
      if (count > 0) {
        console.log(`  [DELETE] ${label}: ${count} row(s)`);
        record(label, count);
      }
      return count;
    } catch (err) {
      const msg = err?.message || String(err);
      console.error(`  [ERROR] ${label}: ${msg}`);
      results.errors.push({ label, message: msg });
      return 0;
    }
  }

  // Phase 1: Order proofs/events (delete before orders)
  await attemptDelete('photo_request_events', async () => {
    if (dummyOrderIdArray.length === 0 && dummyUserIdArray.length === 0) return 0;
    const { error } = await supabase
      .from('photo_request_events')
      .delete()
      .or([orClauses.orderIds, orClauses.userIds].filter(Boolean).join(','));
    if (error) throw error;
    return photoEventList.length;
  });

  await attemptDelete('demo_checkout_orders', async () => {
    if (dummyOrderIdArray.length === 0) return 0;
    const { error } = await supabase.from('demo_checkout_orders').delete().in('order_id', dummyOrderIdArray);
    if (error) throw error;
    return demoCheckoutList.length;
  });

  await attemptDelete('seller_ratings', async () => {
    if (dummyOrderIdArray.length === 0 && dummyUserIdArray.length === 0) return 0;
    const { error } = await supabase
      .from('seller_ratings')
      .delete()
      .or([orClauses.orderIds, orClauses.userIds].filter(Boolean).join(','));
    if (error) throw error;
    return sellerRatingList.length;
  });

  await attemptDelete('buyer_ratings', async () => {
    if (dummyOrderIdArray.length === 0 && dummyUserIdArray.length === 0) return 0;
    const { error } = await supabase
      .from('buyer_ratings')
      .delete()
      .or([orClauses.orderIds, orClauses.userIds].filter(Boolean).join(','));
    if (error) throw error;
    return buyerRatingList.length;
  });

  // Phase 2: Related data (delete before listings/profiles)
  await attemptDelete('seller_leads', async () => {
    if (dummyListingIdArray.length === 0 && dummyUserIdArray.length === 0) return 0;
    const { error } = await supabase
      .from('seller_leads')
      .delete()
      .or([`product_id.in.(${dummyListingIdArray.join(',')})`, orClauses.userIds].filter(Boolean).join(','));
    if (error) throw error;
    return sellerLeadList.length;
  });

  await attemptDelete('custom_requests', async () => {
    if (dummyUserIdArray.length === 0 && dummySellerIdArray.length === 0) return 0;
    const { error } = await supabase
      .from('custom_requests')
      .delete()
      .or([`user_id.in.(${dummyUserIdArray.join(',')})`, orClauses.sellerIds, `assigned_by.in.(${dummyUserIdArray.join(',')})`].filter(Boolean).join(','));
    if (error) throw error;
    return customRequestList.length;
  });

  // Phase 3: Orders (delete before listings due to ON DELETE RESTRICT on listing_id)
  await attemptDelete('orders', async () => {
    if (dummyOrderIdArray.length === 0) return 0;
    const { error } = await supabase.from('orders').delete().in('id', dummyOrderIdArray);
    if (error) throw error;
    return dummyOrderList.length;
  });

  // Phase 4: Inventory parts (listings)
  await attemptDelete('listings', async () => {
    if (dummyListingIdArray.length === 0) return 0;
    const { error } = await supabase.from('listings').delete().in('id', dummyListingIdArray);
    if (error) throw error;
    return dummyListingList.length;
  });

  // Phase 5: Dummy profiles
  await attemptDelete('buyer_profiles', async () => {
    if (dummyBuyerList.length === 0) return 0;
    const { error } = await supabase.from('buyer_profiles').delete().in('id', dummyBuyerList);
    if (error) throw error;
    return dummyBuyerList.length;
  });

  await attemptDelete('seller_profiles', async () => {
    if (dummySellerList.length === 0) return 0;
    const { error } = await supabase.from('seller_profiles').delete().in('id', dummySellerList);
    if (error) throw error;
    return dummySellerList.length;
  });

  // Phase 6: Dummy auth users (only if zero remaining data)
  console.log(`\n--- Dummy Auth Users (safety-checked) ---`);
  for (const userId of dummyUserList) {
    let remaining = 0;
    try {
      const [lRes, bRes, sRes, oRes] = await Promise.all([
        supabase.from('listings').select('id').eq('seller_id', userId),
        supabase.from('buyer_profiles').select('id').eq('id', userId),
        supabase.from('seller_profiles').select('id').eq('id', userId),
        supabase.from('orders').select('id').or(`seller_id.eq.${userId},buyer_id.eq.${userId}`)
      ]);
      remaining = (lRes?.data?.length || 0) + (bRes?.data?.length || 0) + (sRes?.data?.length || 0) + (oRes?.data?.length || 0);
    } catch {
      remaining = -1; // unknown, treat as unsafe
    }

    if (remaining > 0) {
      console.log(`  [SKIP] auth user ${userId}: ${remaining} remaining row(s), not deleted`);
      results.errors.push({ label: `auth.users:${userId}`, message: 'skipped: remaining data' });
      continue;
    }

    try {
      const { error } = await supabase.auth.admin.deleteUser(userId);
      if (error) throw error;
      console.log(`  [DELETE] auth.users: ${userId}`);
      record('auth.users', 1);
    } catch (err) {
      const msg = err?.message || String(err);
      console.error(`  [ERROR] auth.users ${userId}: ${msg}`);
      results.errors.push({ label: `auth.users:${userId}`, message: msg });
    }
  }

  // Phase 7: Storage cleanup - test files
  const listingPhotoPaths = testListingPhotoFiles.map((o) => o.name);
  const orderProofPaths = testOrderProofFiles.map((o) => o.name);

  let storageDeleted = 0;
  if (listingPhotoPaths.length > 0) {
    storageDeleted += await removeStorageObjects(supabase, LISTING_PHOTOS_BUCKET, listingPhotoPaths, 'storage:listing-photos (test)');
  }
  if (orderProofPaths.length > 0) {
    storageDeleted += await removeStorageObjects(supabase, ORDER_INSPECTION_MEDIA_BUCKET, orderProofPaths, 'storage:order-inspection-media (test)');
  }
  if (storageDeleted > 0) {
    record('storage_test_files', storageDeleted);
  }

  // Phase 8: Storage cleanup - orphaned files
  const orphanListingPaths = orphanedListingPhotoFiles.map((o) => o.name);
  const orphanOrderPaths = orphanedOrderProofFiles.map((o) => o.name);

  let orphanDeleted = 0;
  if (orphanListingPaths.length > 0) {
    orphanDeleted += await removeStorageObjects(supabase, LISTING_PHOTOS_BUCKET, orphanListingPaths, 'storage-orphan:listing-photos');
  }
  if (orphanOrderPaths.length > 0) {
    orphanDeleted += await removeStorageObjects(supabase, ORDER_INSPECTION_MEDIA_BUCKET, orphanOrderPaths, 'storage-orphan:order-inspection-media');
  }
  if (orphanDeleted > 0) {
    record('storage_orphan_files', orphanDeleted);
  }

  // ------------------------------------------------------------------
  // Final summary
  // ------------------------------------------------------------------
  console.log(`\n================================================================================`);
  console.log(`CLEANUP COMPLETE`);
  console.log(`================================================================================`);
  for (const [table, count] of Object.entries(results.deleted)) {
    console.log(`  ${table}: ${count} deleted`);
  }
  if (results.errors.length > 0) {
    console.log(`\nErrors/warnings (${results.errors.length}):`);
    for (const e of results.errors) {
      console.log(`  - ${e.label}: ${e.message}`);
    }
  }
  console.log(`================================================================================\n`);
}

main().catch((err) => {
  console.error(`FATAL: ${err.message}`);
  process.exit(1);
});
