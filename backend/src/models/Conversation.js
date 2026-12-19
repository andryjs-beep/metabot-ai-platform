/**
 * src/models/Conversation.js
 * Stores full DM conversation threads per user per platform.
 * Each message in the history carries role, content, and optional media.
 */

import mongoose from 'mongoose';

// Sub-schema for individual messages within a conversation
const messageSchema = new mongoose.Schema(
  {
    // 'user' | 'assistant' | 'note' (internal team note)
    role: {
      type: String,
      enum: ['user', 'assistant', 'note'],
      required: true,
    },
    content: {
      type: String,
      default: '',
    },
    // Optional: URL to an image/video sent in this message
    mediaUrl: {
      type: String,
      default: null,
    },
    timestamp: {
      type: Date,
      default: Date.now,
    },
  },
  { _id: false } // no need for sub-document IDs
);

const conversationSchema = new mongoose.Schema(
  {
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    platform: {
      type: String,
      enum: ['instagram', 'facebook', 'whatsapp'],
      required: true,
    },

    // Meta's user ID (the sender's PSID or IGSID)
    userId: {
      type: String,
      required: true,
      index: true,
    },

    // Display name pulled from Meta profile
    userName: {
      type: String,
      default: 'Unknown User',
    },

    // Profile picture URL (may be fetched from Meta)
    userProfilePic: {
      type: String,
      default: null,
    },

    // Full message history (kept for AI context window)
    messages: [messageSchema],

    // Date of the most recent message (for sorting inboxes)
    lastActivity: {
      type: Date,
      default: Date.now,
      index: true,
    },

    // Whether the conversation is still active / open in the inbox
    isOpen: {
      type: Boolean,
      default: true,
    },

    // Lightweight CRM stage & per-chat AI pause
    crmStatus: {
      type: String,
      enum: ['new', 'interested', 'paid', 'closed'],
      default: 'new',
      index: true,
    },
    aiPaused: {
      type: Boolean,
      default: false,
    },
    labels: {
      type: [String],
      default: [],
    },

    // Meta 24-hour messaging window tracking (updated ONLY on incoming user interaction)
    lastUserInteractionAt: {
      type: Date,
      default: null,
      index: true,
    },
    remarketingSent: {
      type: Boolean,
      default: false,
    },
    remarketingSentAt: {
      type: Date,
      default: null,
    },

    // Arbitrary extra data (e.g., postId that triggered the DM)
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
  },
  {
    timestamps: true,
  }
);

// Compound index to quickly find a user's conversation on a platform per SaaS tenant
conversationSchema.index({ ownerId: 1, platform: 1, userId: 1 }, { unique: true });

const Conversation = mongoose.model('Conversation', conversationSchema);
export default Conversation;
