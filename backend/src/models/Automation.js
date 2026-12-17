/**
 * src/models/Automation.js
 * Per-post ManyChat-style automation flow for Instagram and Facebook.
 * Supports up to 10 rotating comment replies (anti-spam) + Comment-to-DM
 * interactive button flow + per-post AI toggle.
 */

import mongoose from 'mongoose';

const automationSchema = new mongoose.Schema(
  {
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    platform: {
      type: String,
      enum: ['instagram', 'facebook'],
      required: true,
    },
    postId: {
      type: String,
      required: true,
      trim: true,
    },
    postCaption: {
      type: String,
      default: '',
    },
    postThumbnail: {
      type: String,
      default: null,
    },
    postPermalink: {
      type: String,
      default: null,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    useAI: {
      type: Boolean,
      default: true,
    },
    triggerType: {
      type: String,
      enum: ['all', 'keywords'],
      default: 'all',
    },
    keywords: {
      type: [String],
      default: [],
    },
    commentReplies: {
      type: [String],
      default: [],
      validate: {
        validator: (arr) => arr.length <= 10,
        message: 'Máximo 10 respuestas de comentario por publicación.',
      },
    },
    lastReplyIndex: {
      type: Number,
      default: -1,
    },
    dmFlow: {
      enabled: {
        type: Boolean,
        default: true,
      },
      initialMessage: {
        type: String,
        default: '¡Hola! 👋 Gracias por comentar. Presiona el botón de abajo para enviarte nuestro catálogo completo.',
      },
      buttonText: {
        type: String,
        // Meta allows a maximum of 20 characters for button titles.
        default: 'VER CATÁLOGO',
        trim: true,
        set: (value) => String(value ?? '').trim().slice(0, 20),
      },
      // International number, digits only after normalization. The postback
      // follow-up includes both the number and a clickable wa.me link.
      whatsappNumber: {
        type: String,
        default: '',
        trim: true,
      },
      followUpMessage: {
        type: String,
        default: '📦 ¡Aquí tienes nuestro catálogo actualizado! Cualquier consulta me escribes por aquí.',
      },
      catalogUrl: {
        type: String,
        default: '',
      },
    },
    stats: {
      triggeredCount: { type: Number, default: 0 },
      dmSentCount: { type: Number, default: 0 },
      buttonClickCount: { type: Number, default: 0 },
    },
  },
  { timestamps: true }
);

automationSchema.index({ ownerId: 1, platform: 1, postId: 1 }, { unique: true });

export default mongoose.model('Automation', automationSchema);
