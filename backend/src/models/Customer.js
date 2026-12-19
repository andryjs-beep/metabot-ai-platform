/**
 * src/models/Customer.js
 * CRM customer / lead scoped to a tenant (ownerId).
 * A customer can be linked to several channels (Instagram, Facebook, WhatsApp...).
 */

import mongoose from 'mongoose';
import {
  LEAD_STAGES,
  CUSTOMER_CHANNEL_PLATFORMS,
  DOC_TYPES,
  normalizePhone,
  normalizeEmail,
} from '../utils/crmRules.js';

const channelSchema = new mongoose.Schema(
  {
    platform: {
      type: String,
      enum: CUSTOMER_CHANNEL_PLATFORMS,
      required: true,
    },
    userId: {
      type: String,
      required: true,
      trim: true,
    },
    username: {
      type: String,
      default: '',
      trim: true,
    },
  },
  { _id: false }
);

const timelineEventSchema = new mongoose.Schema(
  {
    type: {
      type: String,
      enum: ['nota', 'etapa', 'pedido', 'mensaje', 'sistema'],
      default: 'nota',
    },
    text: {
      type: String,
      required: true,
      trim: true,
      maxlength: 2000,
    },
    at: {
      type: Date,
      default: Date.now,
    },
    by: {
      type: String,
      default: 'human',
      trim: true,
    },
    refId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
  },
  { _id: false }
);

const customerSchema = new mongoose.Schema(
  {
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    name: {
      type: String,
      required: [true, 'El nombre del cliente es obligatorio.'],
      trim: true,
      maxlength: 160,
    },
    phone: {
      type: String,
      default: '',
      trim: true,
      set: (value) => normalizePhone(value),
    },
    phoneAlt: {
      type: String,
      default: '',
      trim: true,
      set: (value) => normalizePhone(value),
    },
    email: {
      type: String,
      default: '',
      trim: true,
      lowercase: true,
      set: (value) => normalizeEmail(value),
    },
    docType: {
      type: String,
      enum: [...DOC_TYPES, ''],
      default: '',
    },
    docId: {
      type: String,
      default: '',
      trim: true,
      maxlength: 40,
    },
    channels: {
      type: [channelSchema],
      default: [],
    },
    leadStage: {
      type: String,
      enum: LEAD_STAGES,
      default: 'nuevo',
    },
    source: {
      type: String,
      default: 'manual',
      trim: true,
      maxlength: 60,
    },
    tags: {
      type: [String],
      default: [],
    },
    notes: {
      type: String,
      default: '',
      trim: true,
      maxlength: 4000,
    },
    timeline: {
      type: [timelineEventSchema],
      default: [],
    },
    conversationIds: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Conversation',
      },
    ],
    ordersCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    totalSpent: {
      type: Number,
      default: 0,
      min: 0,
    },
    lastOrderAt: {
      type: Date,
      default: null,
    },
    createdBy: {
      type: String,
      enum: ['bot', 'human', 'api'],
      default: 'human',
    },
  },
  { timestamps: true }
);

// A phone number identifies a customer only within its own tenant.
customerSchema.index(
  { ownerId: 1, phone: 1 },
  {
    unique: true,
    partialFilterExpression: { phone: { $gt: '' } },
    name: 'owner_phone_unique',
  }
);
customerSchema.index({ ownerId: 1, email: 1 });
customerSchema.index({ ownerId: 1, leadStage: 1, updatedAt: -1 });
customerSchema.index({ ownerId: 1, 'channels.platform': 1, 'channels.userId': 1 });

const Customer = mongoose.model('Customer', customerSchema);
export default Customer;
