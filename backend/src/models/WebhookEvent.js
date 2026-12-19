/**
 * src/models/WebhookEvent.js
 * Inbox of raw webhook events from external providers (Drop Panas, Dropi...).
 * Every event is stored under the tenant that owns the receiving token so a
 * worker or the dashboard can process it later (retries, audit, debugging).
 */

import mongoose from 'mongoose';

const webhookEventSchema = new mongoose.Schema(
  {
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    provider: {
      type: String,
      enum: ['dropanas', 'dropi', 'otro'],
      default: 'dropanas',
      index: true,
    },
    event: {
      type: String,
      default: '',
      trim: true,
      maxlength: 120,
    },
    eventId: {
      type: String,
      default: '',
      trim: true,
      maxlength: 160,
    },
    // Value of X-DroPanas-Account (or payload cuenta.id) that originated the
    // event. Useful when one tenant receives events from several shops.
    accountId: {
      type: String,
      default: '',
      trim: true,
      maxlength: 120,
    },
    // 'validada' when X-DroPanas-Signature matched the tenant secret;
    // 'sin-secreto' while the tenant has not configured the webhook secret yet.
    signatureStatus: {
      type: String,
      enum: ['validada', 'sin-secreto'],
      default: 'sin-secreto',
    },
    payload: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    status: {
      type: String,
      enum: ['recibido', 'procesado', 'ignorado', 'error'],
      default: 'recibido',
    },
    error: {
      type: String,
      default: '',
      trim: true,
      maxlength: 500,
    },
    processedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

webhookEventSchema.index({ ownerId: 1, provider: 1, createdAt: -1 });
webhookEventSchema.index(
  { ownerId: 1, provider: 1, eventId: 1 },
  {
    unique: true,
    partialFilterExpression: { eventId: { $gt: '' } },
    name: 'webhook_event_dedupe',
  }
);
webhookEventSchema.index({ status: 1, createdAt: 1 });

const WebhookEvent = mongoose.model('WebhookEvent', webhookEventSchema);
export default WebhookEvent;
