/**
 * src/models/Order.js
 * Tenant-scoped order with frozen prices, delivery zone snapshot, payment
 * status, status history and an embedded shipment for local/national dispatch.
 */

import mongoose from 'mongoose';
import {
  ORDER_STATUSES,
  PAYMENT_STATUSES,
  SHIPMENT_STATUSES,
  DELIVERY_TYPES,
  ORDER_CHANNELS,
} from '../utils/orderRules.js';

const orderItemSchema = new mongoose.Schema(
  {
    productId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Product',
      default: null,
    },
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
    },
    quantity: {
      type: Number,
      required: true,
      min: 1,
    },
    unitPrice: {
      type: Number,
      required: true,
      min: 0,
    },
    currency: {
      type: String,
      default: 'USD',
      uppercase: true,
      trim: true,
      maxlength: 3,
    },
    lineTotal: {
      type: Number,
      required: true,
      min: 0,
    },
    customItem: {
      type: Boolean,
      default: false,
    },
    notes: {
      type: String,
      default: '',
      trim: true,
      maxlength: 500,
    },
  },
  { _id: false }
);

const orderCustomerSchema = new mongoose.Schema(
  {
    name: { type: String, default: '', trim: true, maxlength: 160 },
    phone: { type: String, default: '', trim: true },
    email: { type: String, default: '', trim: true, lowercase: true },
    docType: { type: String, default: '' },
    docId: { type: String, default: '', trim: true, maxlength: 40 },
  },
  { _id: false }
);

const deliveryAddressSchema = new mongoose.Schema(
  {
    state: { type: String, default: '', trim: true, maxlength: 120 },
    city: { type: String, default: '', trim: true, maxlength: 120 },
    municipality: { type: String, default: '', trim: true, maxlength: 120 },
    parish: { type: String, default: '', trim: true, maxlength: 120 },
    sector: { type: String, default: '', trim: true, maxlength: 160 },
    street: { type: String, default: '', trim: true, maxlength: 240 },
    reference: { type: String, default: '', trim: true, maxlength: 300 },
    agency: { type: String, default: '', trim: true, maxlength: 160 },
    coordinates: {
      lat: { type: Number, default: null },
      lng: { type: Number, default: null },
    },
  },
  { _id: false }
);

const statusHistorySchema = new mongoose.Schema(
  {
    status: { type: String, enum: ORDER_STATUSES, required: true },
    at: { type: Date, default: Date.now },
    by: { type: String, default: 'human', trim: true },
    note: { type: String, default: '', trim: true, maxlength: 500 },
  },
  { _id: false }
);

const shipmentEventSchema = new mongoose.Schema(
  {
    status: { type: String, enum: SHIPMENT_STATUSES, required: true },
    at: { type: Date, default: Date.now },
    by: { type: String, default: 'human', trim: true },
    note: { type: String, default: '', trim: true, maxlength: 500 },
  },
  { _id: false }
);

const shipmentSchema = new mongoose.Schema(
  {
    mode: { type: String, enum: DELIVERY_TYPES, default: 'local' },
    carrier: { type: String, default: '', trim: true, maxlength: 120 },
    driver: {
      name: { type: String, default: '', trim: true, maxlength: 160 },
      phone: { type: String, default: '', trim: true, maxlength: 30 },
      vehicle: { type: String, default: '', trim: true, maxlength: 120 },
    },
    trackingNumber: { type: String, default: '', trim: true, maxlength: 120 },
    trackingUrl: { type: String, default: '', trim: true, maxlength: 500 },
    status: { type: String, enum: SHIPMENT_STATUSES, default: 'pendiente' },
    assignedAt: { type: Date, default: null },
    pickedUpAt: { type: Date, default: null },
    deliveredAt: { type: Date, default: null },
    events: { type: [shipmentEventSchema], default: [] },
    notes: { type: String, default: '', trim: true, maxlength: 1000 },
  },
  { _id: false }
);

const orderSchema = new mongoose.Schema(
  {
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    orderNumber: {
      type: String,
      required: true,
      trim: true,
    },
    customerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Customer',
      default: null,
    },
    conversationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Conversation',
      default: null,
    },
    customer: {
      type: orderCustomerSchema,
      default: () => ({}),
    },
    channel: {
      type: String,
      enum: ORDER_CHANNELS,
      default: 'manual',
    },
    channelUserId: {
      type: String,
      default: '',
      trim: true,
    },
    deliveryType: {
      type: String,
      enum: DELIVERY_TYPES,
      default: 'local',
    },
    zoneId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'DeliveryZone',
      default: null,
    },
    zoneName: {
      type: String,
      default: '',
      trim: true,
    },
    deliveryAddress: {
      type: deliveryAddressSchema,
      default: () => ({}),
    },
    items: {
      type: [orderItemSchema],
      default: [],
    },
    subtotal: { type: Number, default: 0, min: 0 },
    deliveryFee: { type: Number, default: 0, min: 0 },
    total: { type: Number, default: 0, min: 0 },
    currency: { type: String, default: 'USD', uppercase: true, trim: true, maxlength: 3 },
    paymentMethod: { type: String, default: '', trim: true, maxlength: 120 },
    paymentStatus: { type: String, enum: PAYMENT_STATUSES, default: 'pendiente' },
    paymentReference: { type: String, default: '', trim: true, maxlength: 160 },
    status: {
      type: String,
      enum: ORDER_STATUSES,
      default: 'nuevo',
    },
    statusHistory: { type: [statusHistorySchema], default: [] },
    shipment: { type: shipmentSchema, default: () => ({}) },
    notes: { type: String, default: '', trim: true, maxlength: 2000 },
    createdBy: { type: String, enum: ['bot', 'human', 'api'], default: 'human' },
    idempotencyKey: { type: String, default: '', trim: true, maxlength: 160 },
    // Unguessable token for the public tracking page (no personal data needed).
    trackingToken: { type: String, default: '', trim: true, maxlength: 80 },
    confirmedAt: { type: Date, default: null },
    dispatchedAt: { type: Date, default: null },
    deliveredAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
  },
  { timestamps: true }
);

orderSchema.index({ ownerId: 1, orderNumber: 1 }, { unique: true, name: 'owner_order_number_unique' });
orderSchema.index(
  { ownerId: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $gt: '' } },
    name: 'owner_idempotency_unique',
  }
);
orderSchema.index({ ownerId: 1, status: 1, createdAt: -1 });
orderSchema.index({ ownerId: 1, customerId: 1, createdAt: -1 });
orderSchema.index({ ownerId: 1, createdAt: -1 });
orderSchema.index({ ownerId: 1, 'customer.phone': 1, orderNumber: 1 });
orderSchema.index(
  { trackingToken: 1 },
  {
    unique: true,
    partialFilterExpression: { trackingToken: { $gt: '' } },
    name: 'tracking_token_unique',
  }
);

const Order = mongoose.model('Order', orderSchema);
export default Order;
