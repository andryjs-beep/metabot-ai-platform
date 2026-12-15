/**
 * src/routes/admin.js
 * Super-Admin endpoints for managing SaaS customer accounts.
 * Protected by requireAuth + requireAdmin.
 */

import { Router } from 'express';
import User from '../models/User.js';
import { hashPassword } from '../utils/authToken.js';
import BotConfig from '../models/BotConfig.js';
import Automation from '../models/Automation.js';

export const PLAN_LIMITS = {
  free: { label: 'Gratis', maxAutomations: 2 },
  pro: { label: 'Pro', maxAutomations: 15 },
  agency: { label: 'Agencia', maxAutomations: Infinity },
};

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
    const [users, configs, automationCounts] = await Promise.all([
      User.find().select('-passwordHash').sort({ createdAt: -1 }).lean(),
      BotConfig.find()
        .select('ownerId metaPageName metaInstagramUsername aiModel')
        .lean(),
      Automation.aggregate([{ $group: { _id: '$ownerId', count: { $sum: 1 } } }]),
    ]);

    const configByOwner = new Map(configs.map((c) => [String(c.ownerId), c]));
    const countByOwner = new Map(automationCounts.map((a) => [String(a._id), a.count]));

    const data = users.map((u) => {
      const cfg = configByOwner.get(String(u._id));
      const plan = u.plan || 'free';
      return {
        id: String(u._id),
        name: u.name,
        email: u.email,
        role: u.role,
        plan,
        automationsUsed: countByOwner.get(String(u._id)) || 0,
        maxAutomations: PLAN_LIMITS[plan]?.maxAutomations ?? 2,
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

// ─── PUT /api/admin/users/:id/plan — Change customer SaaS plan ────────────────
router.put('/users/:id/plan', async (req, res, next) => {
  try {
    const { plan } = req.body;
    if (!['free', 'pro', 'agency'].includes(plan)) {
      return res.status(400).json({ success: false, error: 'Plan inválido.' });
    }
    const user = await User.findByIdAndUpdate(
      req.params.id,
      { $set: { plan } },
      { new: true }
    ).select('-passwordHash');
    if (!user) {
      return res.status(404).json({ success: false, error: 'Usuario no encontrado.' });
    }
    res.json({ success: true, data: { id: String(user._id), plan: user.plan } });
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

// ─── PATCH /api/admin/users/:id/password — Reset a user's password ──────────
router.patch('/users/:id/password', async (req, res, next) => {
  try {
    const newPassword = String(req.body?.password || '').trim();
    if (newPassword.length < 6) {
      return res.status(400).json({
        success: false,
        error: 'La contraseña debe tener al menos 6 caracteres.',
      });
    }

    const user = await User.findByIdAndUpdate(
      req.params.id,
      { $set: { passwordHash: hashPassword(newPassword) } },
      { new: true }
    );

    if (!user) {
      return res.status(404).json({ success: false, error: 'Usuario no encontrado.' });
    }

    res.json({ success: true, message: 'Contraseña actualizada correctamente.' });
  } catch (error) {
    next(error);
  }
});

export default router;
