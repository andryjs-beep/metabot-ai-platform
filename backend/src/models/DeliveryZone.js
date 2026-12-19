/**
 * src/models/DeliveryZone.js
 * Configurable delivery zone / shipping rate per tenant.
 * Examples: Maracaibo (local), San Francisco (local), Nacional.
 */

import mongoose from 'mongoose';
import { DELIVERY_TYPES } from '../utils/orderRules.js';

const deliveryZoneSchema = new mongoose.Schema(
  {
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    name: {
      type: String,
      required: [true, 'El nombre de la zona es obligatorio.'],
      trim: true,
      maxlength: 120,
    },
    slug: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      maxlength: 120,
    },
    type: {
      type: String,
      enum: DELIVERY_TYPES,
      default: 'local',
    },
    fee: {
      type: Number,
      default: 0,
      min: [0, 'La tarifa no puede ser negativa.'],
    },
    currency: {
      type: String,
      default: 'USD',
      uppercase: true,
      trim: true,
      minlength: 3,
      maxlength: 3,
    },
    // Shipping is free when the order subtotal reaches this amount (null = disabled).
    freeFromAmount: {
      type: Number,
      default: null,
      min: [0, 'El monto de envío gratis no puede ser negativo.'],
    },
    etaMinDays: {
      type: Number,
      default: 0,
      min: 0,
    },
    etaMaxDays: {
      type: Number,
      default: 0,
      min: 0,
    },
    coverage: {
      type: String,
      default: '',
      trim: true,
      maxlength: 500,
    },
    municipalities: {
      type: [String],
      default: [],
    },
    carriers: {
      type: [String],
      default: [],
    },
    // True for the seed zones until the business enters real rates.
    needsConfig: {
      type: Boolean,
      default: false,
    },
    active: {
      type: Boolean,
      default: true,
    },
    sortOrder: {
      type: Number,
      default: 0,
    },
    notes: {
      type: String,
      default: '',
      trim: true,
      maxlength: 1000,
    },
  },
  { timestamps: true }
);

deliveryZoneSchema.index({ ownerId: 1, slug: 1 }, { unique: true, name: 'owner_slug_unique' });
deliveryZoneSchema.index({ ownerId: 1, active: 1, sortOrder: 1 });

const DeliveryZone = mongoose.model('DeliveryZone', deliveryZoneSchema);
export default DeliveryZone;
