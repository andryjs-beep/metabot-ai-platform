/**
 * src/routes/public.js
 * Public, unauthenticated read-only endpoints.
 * Tracking uses an unguessable token and returns no personal data.
 */

import { Router } from 'express';
import { trackOrderByToken } from '../services/orderService.js';

const router = Router();

// ─── GET /api/public/track/:token ────────────────────────────────────────────
router.get('/track/:token', async (req, res, next) => {
  try {
    const data = await trackOrderByToken({ token: req.params.token });
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

export default router;
