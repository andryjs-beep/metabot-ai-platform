/**
 * src/routes/catalog.js
 * Tenant-scoped product catalog CRUD and Cloudinary image storage.
 */

import { Router } from 'express';
import multer from 'multer';
import { body, validationResult } from 'express-validator';
import Product from '../models/Product.js';
import {
  uploadFromUrl,
  uploadImageBuffer,
  deleteImage,
} from '../services/cloudinaryService.js';

const router = Router();
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES, files: 1 },
  fileFilter: (_req, file, callback) => {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) {
      const error = new Error('La imagen debe ser JPG, PNG o WEBP.');
      error.status = 415;
      return callback(error);
    }
    callback(null, true);
  },
});

const parseProductImage = (req, res, next) => {
  imageUpload.single('image')(req, res, (error) => {
    if (!error) return next();
    const status = error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE'
      ? 413
      : error.status || 400;
    return res.status(status).json({
      success: false,
      error:
        status === 413
          ? 'La imagen supera el límite de 5 MB.'
          : error.message || 'No se pudo leer el archivo de imagen.',
    });
  });
};

const validate = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(422).json({ success: false, errors: errors.array() });
  }
  next();
};

/** Accept decimal dot or comma, e.g. 29.9 or 29,9; reject ambiguous formats. */
export const parseProductPrice = (value) => {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0 ? value : null;
  }
  if (typeof value !== 'string') return null;
  const clean = value.trim();
  if (!/^\d+(?:[.,]\d{1,2})?$/.test(clean)) return null;
  const price = Number(clean.replace(',', '.'));
  return Number.isFinite(price) && price >= 0 ? price : null;
};

const hasValidImageSignature = (buffer) => {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return false;
  const jpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  const png = buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const webp =
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP';
  return jpeg || png || webp;
};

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

const uploadProductImage = async (req) => {
  if (req.file) {
    if (!hasValidImageSignature(req.file.buffer)) {
      const error = new Error('El archivo no parece ser una imagen JPG, PNG o WEBP válida.');
      error.status = 415;
      throw error;
    }
    return uploadImageBuffer(req.file.buffer, `metabot/catalog/${req.user.id}`);
  }

  // Backward compatibility for clients that still send an image URL.
  const imageUrl = typeof req.body.imageUrl === 'string' ? req.body.imageUrl.trim() : '';
  if (!imageUrl) return null;
  if (!isSafePublicUrl(imageUrl)) {
    const error = new Error('La URL de imagen no es pública o no es válida.');
    error.status = 422;
    throw error;
  }
  return uploadFromUrl(imageUrl, `metabot/catalog/${req.user.id}`);
};

const cleanupUploadedImage = async (image) => {
  if (!image?.publicId) return;
  try {
    await deleteImage(image.publicId);
  } catch (error) {
    console.warn('⚠️ [Catalog] No se pudo limpiar imagen de Cloudinary:', error.message);
  }
};

// ─── GET /formatted — tenant-owned active catalog as text ─────────────────────
router.get('/formatted', async (req, res, next) => {
  try {
    const products = await Product.find({ ownerId: req.user.id, isActive: true }).lean();

    if (!products.length) {
      return res.json({ success: true, data: 'No hay productos disponibles en este momento.' });
    }

    const lines = products.map((product, index) => {
      const currency = String(product.currency || 'USD').toUpperCase();
      let line = `${index + 1}. ${product.name}`;
      if (product.description) line += ` - ${product.description}`;
      if (Number.isFinite(Number(product.price))) {
        line += ` | Precio base: ${product.price} ${currency}`;
      }
      if (product.category) line += ` | Categoría: ${product.category}`;
      if (product.link) line += ` | Link: ${product.link}`;
      return line;
    });

    res.json({ success: true, data: `📦 Catálogo de Productos:\n\n${lines.join('\n')}` });
  } catch (error) {
    next(error);
  }
});

// ─── POST /upload-image — legacy URL upload endpoint ──────────────────────────
router.post(
  '/upload-image',
  [
    body('imageUrl')
      .isURL()
      .withMessage('Se requiere una URL válida para la imagen.')
      .custom((value) => isSafePublicUrl(value))
      .withMessage('La URL de imagen debe ser pública.'),
  ],
  validate,
  async (req, res, next) => {
    try {
      const result = await uploadFromUrl(
        req.body.imageUrl,
        `metabot/catalog/${req.user.id}`
      );
      res.json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  }
);

// ─── GET / — tenant-owned products ────────────────────────────────────────────
router.get('/', async (req, res, next) => {
  try {
    const filter = { ownerId: req.user.id };
    if (req.query.all !== 'true') filter.isActive = true;
    if (req.query.category) filter.category = req.query.category;

    const products = await Product.find(filter).sort({ createdAt: -1 }).lean();
    res.json({ success: true, data: products });
  } catch (error) {
    next(error);
  }
});

// ─── POST / — create product, image is uploaded in the same request ──────────
router.post(
  '/',
  parseProductImage,
  [
    body('name').trim().notEmpty().withMessage('El nombre del producto es obligatorio.'),
    body('price')
      .custom((value) => parseProductPrice(value) !== null)
      .withMessage('El precio debe ser un número válido, por ejemplo 29,9 o 29.9.'),
    body('currency').optional({ checkFalsy: true }).isLength({ min: 3, max: 3 }),
    body('imageUrl')
      .optional({ checkFalsy: true })
      .isURL()
      .withMessage('La URL de imagen no es válida.')
      .custom((value) => isSafePublicUrl(value))
      .withMessage('La URL de imagen debe ser pública.'),
  ],
  validate,
  async (req, res, next) => {
    let uploadedImage = null;
    try {
      uploadedImage = await uploadProductImage(req);
      const product = await Product.create({
        ownerId: req.user.id,
        name: req.body.name,
        description: req.body.description || '',
        price: parseProductPrice(req.body.price),
        currency: String(req.body.currency || 'USD').toUpperCase(),
        link: req.body.link || null,
        category: req.body.category || '',
        imageUrl: uploadedImage?.url || null,
        imagePublicId: uploadedImage?.publicId || null,
      });

      res.status(201).json({ success: true, data: product });
    } catch (error) {
      await cleanupUploadedImage(uploadedImage);
      next(error);
    }
  }
);

// ─── PUT /:id — update a tenant-owned product ─────────────────────────────────
router.put('/:id', parseProductImage, async (req, res, next) => {
  let uploadedImage = null;
  try {
    const product = await Product.findOne({ _id: req.params.id, ownerId: req.user.id });
    if (!product) return res.status(404).json({ success: false, error: 'Producto no encontrado.' });

    const updates = {};
    for (const field of ['name', 'description', 'currency', 'link', 'category', 'isActive']) {
      if (req.body[field] !== undefined) updates[field] = req.body[field];
    }
    if (updates.currency !== undefined) {
      updates.currency = String(updates.currency || 'USD').toUpperCase();
    }
    if (req.body.price !== undefined && req.body.price !== '') {
      const price = parseProductPrice(req.body.price);
      if (price === null) {
        return res.status(422).json({
          success: false,
          error: 'El precio debe ser un número válido, por ejemplo 29,9 o 29.9.',
        });
      }
      updates.price = price;
    }
    if (req.body.isActive !== undefined) {
      updates.isActive = req.body.isActive === true || req.body.isActive === 'true';
    }

    if (req.file || (typeof req.body.imageUrl === 'string' && req.body.imageUrl.trim())) {
      uploadedImage = await uploadProductImage(req);
      updates.imageUrl = uploadedImage.url;
      updates.imagePublicId = uploadedImage.publicId;
    }

    const oldPublicId = product.imagePublicId;
    Object.assign(product, updates);
    await product.save();

    if (uploadedImage && oldPublicId && oldPublicId !== uploadedImage.publicId) {
      await cleanupUploadedImage({ publicId: oldPublicId });
    }

    res.json({ success: true, data: product });
  } catch (error) {
    await cleanupUploadedImage(uploadedImage);
    next(error);
  }
});

// ─── DELETE /:id — delete product and its Cloudinary image ────────────────────
router.delete('/:id', async (req, res, next) => {
  try {
    const product = await Product.findOne({ _id: req.params.id, ownerId: req.user.id });
    if (!product) return res.status(404).json({ success: false, error: 'Producto no encontrado.' });

    const imagePublicId = product.imagePublicId;
    await product.deleteOne();
    if (imagePublicId) await cleanupUploadedImage({ publicId: imagePublicId });
    res.json({ success: true, message: 'Producto eliminado.' });
  } catch (error) {
    next(error);
  }
});

export default router;
