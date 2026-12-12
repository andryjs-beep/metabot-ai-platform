/**
 * src/routes/admin.js
 * Super-Admin endpoints for managing SaaS customer accounts.
 * Protected by requireAuth + requireAdmin.
 */

import { Router } from 'express';
import User from '../models/User.js';
import BotConfig from '../models/BotConfig.js';

const router = Router();

const requireAdmin = (req, res, next) => {
  if (req.user?.role !== 'admin') {
    return res.status(403).json({ success: false, error: 'Acceso solo para administradores.' });
  }
  next();
};

router.use(requireAdmin);

// ─── GET /api/admin/users — List all SaaS accounts with connected Meta page ───
router.get('/users', async (_req, res, next) => {
  try {
    const [users, configs] = await Promise.all([
      User.find().select('-passwordHash').sort({ createdAt: -1 }).lean(),
      BotConfig.find()
        .select('ownerId metaPageName metaInstagramUsername aiModel')
        .lean(),
    ]);

    const configByOwner = new Map(configs.map((c) => [String(c.ownerId), c]));

    const data = users.map((u) => {
      const cfg = configByOwner.get(String(u._id));
      return {
        id: String(u._id),
        name: u.name,
        email: u.email,
        role: u.role,
        isActive: u.isActive,
        createdAt: u.createdAt,
        pageName: cfg?.metaPageName || null,
        instagramUsername: cfg?.metaInstagramUsername || null,
        aiModel: cfg?.aiModel || 'gemini',
      };
    });

    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

// ─── PUT /api/admin/users/:id/toggle — Activate / deactivate a customer ──────
router.put('/users/:id/toggle', async (req, res, next) => {
  try {
    if (req.params.id === req.user.id) {
      return res.status(400).json({
        success: false,
        error: 'No puedes desactivar tu propia cuenta de administrador.',
      });
    }

    const user = await User.findById(req.params.id);
    if (!user) {
      return res.status(404).json({ success: false, error: 'Usuario no encontrado.' });
    }

    user.isActive = !user.isActive;
    await user.save();

    res.json({
      success: true,
      data: { id: String(user._id), isActive: user.isActive },
    });
  } catch (error) {
    next(error);
  }
});

export default router;
