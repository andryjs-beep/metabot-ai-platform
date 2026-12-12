/**
 * src/middleware/requireAuth.js
 * Verifies the Bearer JWT and binds the authenticated user as the active tenant.
 */

import User from '../models/User.js';
import { verifyJwt } from '../utils/authToken.js';
import { runWithTenant } from '../utils/tenantContext.js';

export const requireAuth = async (req, res, next) => {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;

  if (!token) {
    return res.status(401).json({
      success: false,
      error: 'Inicia sesión para acceder a tu cuenta.',
    });
  }

  const decoded = verifyJwt(token);
  if (!decoded?.sub) {
    return res.status(401).json({
      success: false,
      error: 'Tu sesión expiró. Inicia sesión nuevamente.',
    });
  }

  try {
    const user = await User.findById(decoded.sub).select('-passwordHash').lean();
    if (!user || !user.isActive) {
      return res.status(401).json({
        success: false,
        error: 'Usuario no encontrado o desactivado.',
      });
    }

    req.user = {
      id: String(user._id),
      name: user.name,
      email: user.email,
      role: user.role,
    };

    return runWithTenant({ ownerId: user._id }, () => next());
  } catch (error) {
    return next(error);
  }
};
