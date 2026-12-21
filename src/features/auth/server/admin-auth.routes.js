import express from 'express';

// Account deletion router mounted at the original /api/account* position in server.js.
export function createAccountDeleteRouter({
  env,
  logger,
  asyncHandler,
  isAllowedRequestOrigin,
  verifyIdToken,
  getAdminClient
}) {
  const router = express.Router();

  // In-app account deletion (required by Apple App Store / Google Play):
  // requires a verified Bearer token plus an explicit DELETE confirmation,
  // then removes the caller's buyer/seller profiles and auth user using the
  // server-only Supabase secret key. Orders referencing the user via
  // RESTRICT foreign keys can make Supabase refuse the auth deletion, which
  // is reported as a generic failure without leaking database details.
  const handleDeleteAccount = asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!isAllowedRequestOrigin(req, env)) {
      res.status(403).json({ error: 'مصدر الطلب غير مسموح به.' });
      return;
    }

    const authHeader = String(req.headers.authorization || '').trim();
    if (!authHeader.toLowerCase().startsWith('bearer ')) {
      res.status(401).json({ error: 'يرجى تسجيل الدخول أولاً لحذف الحساب.' });
      return;
    }

    let claims;
    try {
      claims = await verifyIdToken(authHeader.slice(7).trim(), { env, signal: req.abortSignal });
    } catch {
      res.status(401).json({ error: 'انتهت صلاحية جلسة الدخول أو أنها غير صالحة.' });
      return;
    }
    if (req.timedOut || res.headersSent) return;

    if (!claims?.uid || claims.isAnonymous) {
      res.status(403).json({ error: 'لا يمكن حذف حساب زائر أو حساب غير مسجل.' });
      return;
    }

    const confirmation = String(req.body?.confirmation ?? req.body?.confirmText ?? '').trim();
    const confirmFlag = req.body?.confirm === true || req.body?.confirmDelete === true;
    if (confirmation !== 'DELETE' && !confirmFlag) {
      res.status(400).json({ error: 'يرجى كتابة DELETE لتأكيد حذف الحساب نهائيًا.' });
      return;
    }

    const userId = claims.uid;
    let adminClient;
    try {
      adminClient = getAdminClient(env);
    } catch {
      res.status(503).json({ error: 'خدمة حذف الحساب غير مفعّلة حاليًا على الخادم.' });
      return;
    }

    for (const table of ['buyer_profiles', 'seller_profiles']) {
      try {
        const { error } = await adminClient.from(table).delete().eq('id', userId);
        if (error) {
          logger?.warn?.(JSON.stringify({
            level: 'warn',
            event: 'account_delete_profile_cleanup_failed',
            timestamp: new Date().toISOString(),
            requestId: req.requestId || null,
            userId,
            table,
            code: String(error.code || '')
          }));
        }
      } catch {
        logger?.warn?.(JSON.stringify({
          level: 'warn',
          event: 'account_delete_profile_cleanup_failed',
          timestamp: new Date().toISOString(),
          requestId: req.requestId || null,
          userId,
          table
        }));
      }
    }
    if (req.timedOut || res.headersSent) return;

    const { error: deleteError } = await adminClient.auth.admin.deleteUser(userId);
    if (deleteError) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'account_delete_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        userId,
        code: String(deleteError.code || deleteError.status || '')
      }));
      res.status(502).json({ error: 'تعذر حذف الحساب حاليًا. يرجى المحاولة مرة أخرى أو التواصل مع الدعم.' });
      return;
    }

    res.status(200).json({ deleted: true, userId });
  });

  router.delete(['/api/account', '/api/account/delete'], handleDeleteAccount);
  router.post('/api/account/delete', handleDeleteAccount);

  return router;
}

// Admin OTP & identity router mounted at the original /api/admin/auth/* position in server.js.
export function createAdminAuthRouter({
  env,
  logger,
  asyncHandler,
  authLimiter,
  ADMIN_EMAIL_REGEX,
  isAllowedRequestOrigin,
  resolveSiteOrigin,
  getAdminClient,
  isAuthorizedAdminEmail,
  sendAdminOtp,
  authenticateAdminRequest
}) {
  const router = express.Router();

  // POST /api/admin/auth/send-otp — verifies email is an authorized admin before requesting a Supabase Email OTP
  router.post('/api/admin/auth/send-otp', authLimiter, asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!isAllowedRequestOrigin(req, env)) {
      res.status(403).json({ error: 'Request origin is not allowed.' });
      return;
    }

    const rawEmail = String(req.body?.email || '').trim().toLowerCase();
    if (!rawEmail) {
      res.status(400).json({ error: 'Enter a valid administrator email address.' });
      return;
    }
    if (rawEmail.includes(',')) {
      res.status(400).json({ error: 'Your email address contains a comma (,). Did you mean a period (.) instead?' });
      return;
    }
    if (!ADMIN_EMAIL_REGEX.test(rawEmail)) {
      res.status(400).json({ error: 'Enter a valid administrator email address.' });
      return;
    }

    let adminClient = null;
    try {
      adminClient = getAdminClient(env);
    } catch {
      adminClient = null;
    }

    const authorized = await isAuthorizedAdminEmail(rawEmail, { env, adminClient });
    if (req.timedOut || res.headersSent) return;

    if (!authorized) {
      logger?.warn?.(JSON.stringify({
        level: 'warn',
        event: 'admin_otp_denied_unauthorized_email',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null
      }));
      res.status(403).json({ error: 'No administrator account was found for that email address.' });
      return;
    }

    try {
      const redirectTo = `${resolveSiteOrigin(req, env)}/admin`;
      await sendAdminOtp(rawEmail, {
        env,
        createUser: true,
        redirectTo,
        signal: req.abortSignal
      });
      if (req.timedOut || res.headersSent) return;
      res.status(200).json({ sent: true, email: rawEmail });
    } catch (err) {
      if (req.timedOut || res.headersSent) return;
      const msg = String(err?.message || '').toLowerCase();
      if (err?.status === 429 || msg.includes('rate limit') || msg.includes('security purposes')) {
        res.status(429).json({ error: 'Too many sign-in attempts. Please wait a minute and try again.' });
        return;
      }
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'admin_otp_send_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        status: err?.status || null,
        message: err?.message || 'Unknown error'
      }));
      res.status(502).json({ error: 'Could not send verification email right now. Please try again shortly.' });
    }
  }));

  // GET /api/admin/me — returns { isAdmin, role, email } for UI route guard & header Admin Panel link
  router.get('/api/admin/me', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: false });
    if (!ctx) return;
    res.status(200).json({
      isAdmin: Boolean(ctx.access.isAdmin),
      role: ctx.access.role || null,
      email: ctx.access.email || null
    });
  }));

  return router;
}
