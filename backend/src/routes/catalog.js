/**
 * src/routes/catalog.js
 * Product catalog CRUD + Cloudinary image upload.
 *
 * GET    /api/catalog               → List active products
 * POST   /api/catalog               → Create product
 * PUT    /api/catalog/:id           → Update product
 * DELETE /api/catalog/:id           → Delete product (+ Cloudinary cleanup)
 * GET    /api/catalog/formatted     → Returns catalog as formatted plain text
 * POST   /api/catalog/upload-image  → Upload image URL to Cloudinary
 */

import { Router } from 'express';
import { body, validationResult } from 'express-validator';
import Product from '../models/Product.js';
import { uploadFromUrl, deleteImage } from '../services/cloudinaryService.js';

const router = Router();

const validate = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(422).json({ success: false, errors: errors.array() });
  }
  next();
};

// ─── GET /formatted — MUST come before /:id to avoid route conflict ───────────
router.get('/formatted', async (req, res, next) => {
  try {
    const products = await Product.find({ ownerId: req.user.id, isActive: true }).lean();

    if (!products.length) {
      return res.json({ success: true, data: 'No hay productos disponibles en este momento.' });
    }

    const lines = products.map((p, i) => {
      let line = `${i + 1}. ${p.name}`;
      if (p.description) line += ` - ${p.description}`;
      if (p.price) line += ` | Precio: ${p.price} ${p.currency}`;
      if (p.category) line += ` | Categoría: ${p.category}`;
      if (p.link) line += ` | Link: ${p.link}`;
      return line;
    });

    const formatted = `📦 Catálogo de Productos:\n\n${lines.join('\n')}`;
    res.json({ success: true, data: formatted });
  } catch (error) {
    next(error);
  }
});

const isSafePublicUrl = (urlStr) => {
  try {
    const parsed = new URL(urlStr);
    if (!['http:', 'https:'].includes(parsed.protocol)) return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
};

// ─── POST /upload-image ────────────────────────────────────────────────────────
router.post(
  '/upload-image',
  [
    body('imageUrl')
      .isURL()
      .withMessage('A valid imageUrl is required')
      .custom((val) => isSafePublicUrl(val))
      .withMessage('URL no permitida'),
  ],
  validate,
  async (req, res, next) => {
    try {
      const { imageUrl } = req.body;
      const result = await uploadFromUrl(imageUrl, 'metabot/catalog');
      res.json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  }
);

// ─── GET / ─────────────────────────────────────────────────────────────────────
router.get('/', async (req, res, next) => {
  try {
    const filter = { ownerId: req.user.id, isActive: true };
    if (req.query.category) filter.category = req.query.category;
    if (req.query.all === 'true') delete filter.isActive; // admin: show all

    const products = await Product.find(filter).sort({ createdAt: -1 }).lean();
    res.json({ success: true, data: products });
  } catch (error) {
    next(error);
  }
});

// ─── POST / ───────────────────────────────────────────────────────────────────
router.post(
  '/',
  [
    body('name').trim().notEmpty().withMessage('Product name is required'),
    body('price').optional().isNumeric().withMessage('Price must be a number'),
    body('imageUrl').optional().isURL().withMessage('imageUrl must be a valid URL'),
  ],
  validate,
  async (req, res, next) => {
    try {
      const { name, description, price, currency, link, category, imageUrl } = req.body;

      let cloudinaryUrl = imageUrl || null;
      let cloudinaryPublicId = null;

      // If an imageUrl was provided, mirror it to Cloudinary for persistence
      if (imageUrl) {
        try {
          const uploaded = await uploadFromUrl(imageUrl, 'metabot/catalog');
          cloudinaryUrl = uploaded.url;
          cloudinaryPublicId = uploaded.publicId;
        } catch (uploadErr) {
          console.warn('⚠️  Cloudinary upload failed, using original URL:', uploadErr.message);
        }
      }

      const product = await Product.create({
        ownerId: req.user.id,
        name,
        description,
        price,
        currency,
        link,
        category,
        imageUrl: cloudinaryUrl,
        imagePublicId: cloudinaryPublicId,
      });

      res.status(201).json({ success: true, data: product });
    } catch (error) {
      next(error);
    }
  }
);

// ─── PUT /:id ─────────────────────────────────────────────────────────────────
router.put('/:id', async (req, res, next) => {
  try {
    const allowedFields = [
      'name', 'description', 'price', 'currency',
      'link', 'category', 'isActive', 'imageUrl',
    ];

    const updates = {};
    for (const field of allowedFields) {
      if (req.body[field] !== undefined) updates[field] = req.body[field];
    }

    const product = await Product.findOneAndUpdate(
      { _id: req.params.id, ownerId: req.user.id },
      updates,
      { new: true, runValidators: true }
    );

    if (!product) return res.status(404).json({ success: false, error: 'Product not found' });

    res.json({ success: true, data: product });
  } catch (error) {
    next(error);
  }
});

// ─── DELETE /:id ───────────────────────────────────────────────────────────────
router.delete('/:id', async (req, res, next) => {
  try {
    const product = await Product.findOne({ _id: req.params.id, ownerId: req.user.id });
    if (!product) return res.status(404).json({ success: false, error: 'Product not found' });

    // Remove image from Cloudinary if we have a public_id
    if (product.imagePublicId) {
      try {
        await deleteImage(product.imagePublicId);
      } catch (cloudErr) {
        console.warn('⚠️  Cloudinary deletion failed:', cloudErr.message);
      }
    }

    await product.deleteOne();
    res.json({ success: true, message: 'Product deleted' });
  } catch (error) {
    next(error);
  }
});

export default router;
