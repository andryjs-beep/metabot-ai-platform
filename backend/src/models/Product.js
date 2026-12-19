/**
 * src/models/Product.js
 * Catalog product stored in MongoDB.
 * Images are hosted on Cloudinary; we keep the publicId for deletion.
 */

import mongoose from 'mongoose';

const productSchema = new mongoose.Schema(
  {
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    name: {
      type: String,
      required: [true, 'Product name is required'],
      trim: true,
    },

    description: {
      type: String,
      default: '',
      trim: true,
    },

    price: {
      type: Number,
      min: [0, 'Price cannot be negative'],
      default: 0,
    },

    currency: {
      type: String,
      default: 'USD',
      uppercase: true,
      maxlength: 3,
    },

    // Full Cloudinary delivery URL
    imageUrl: {
      type: String,
      default: null,
    },

    // Cloudinary public_id — needed to delete the asset later
    imagePublicId: {
      type: String,
      default: null,
    },

    // External product page or landing link
    link: {
      type: String,
      default: null,
    },

    category: {
      type: String,
      default: '',
      trim: true,
    },

    // AI Sales Agent product intelligence
    targetAudience: {
      type: String,
      default: '',
      trim: true,
    },
    openingMessage: {
      type: String,
      default: '',
      trim: true,
    },
    adPromise: {
      type: String,
      default: '',
      trim: true,
    },
    combos: {
      type: [
        new mongoose.Schema(
          {
            quantity: { type: Number, required: true, min: 2 },
            totalPrice: { type: Number, required: true, min: 0 },
          },
          { _id: false }
        ),
      ],
      default: [],
    },

    // Soft-delete / hide from catalog without removing from DB
    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
  },
  {
    timestamps: true,
  }
);

const Product = mongoose.model('Product', productSchema);
export default Product;
