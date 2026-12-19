/**
 * src/models/Message.js
 * Stores individual comments and DMs received from Instagram/Facebook.
 * Tracks the AI reply and its delivery status.
 */

import mongoose from 'mongoose';

const messageSchema = new mongoose.Schema(
  {
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    // Source social platform
    platform: {
      type: String,
      enum: ['instagram', 'facebook'],
      required: true,
    },

    // Whether this is a public comment or a private DM
    type: {
      type: String,
      enum: ['comment', 'dm'],
      required: true,
    },

    // Meta's unique ID for this message/comment (prevents duplicates per tenant)
    messageId: {
      type: String,
      required: true,
      index: true,
    },

    // Post or media ID the comment was left on
    postId: {
      type: String,
      default: null,
    },

    // Cached post preview so the Comments page can show which post was
    // commented (fetched best-effort from Meta, never blocks the webhook).
    postThumbnail: {
      type: String,
      default: null,
    },
    postPermalink: {
      type: String,
      default: null,
    },
    postCaption: {
      type: String,
      default: '',
    },

    // The sender's Meta user ID
    userId: {
      type: String,
      required: true,
      index: true,
    },

    // Display name (may be empty if Meta doesn't expose it)
    userName: {
      type: String,
      default: '',
    },

    // The raw text of the incoming message/comment
    content: {
      type: String,
      default: '',
    },

    // URL to any media attachment in the message
    mediaUrl: {
      type: String,
      default: null,
    },

    // The AI-generated (or manual) reply text
    aiReply: {
      type: String,
      default: null,
    },

    // Delivery status of the reply
    replyStatus: {
      type: String,
      enum: ['pending', 'sent', 'failed', 'manual'],
      default: 'pending',
      index: true,
    },

    // Who produced the reply: the automation/bot or a person from the dashboard
    replySource: {
      type: String,
      enum: ['', 'bot', 'human'],
      default: '',
    },

    // When the reply was actually sent to Meta
    sentAt: {
      type: Date,
      default: null,
    },

    // Why the last reply attempt failed (shown in the Comments UI)
    replyError: {
      type: String,
      default: '',
    },
  },
  {
    timestamps: true,
  }
);

messageSchema.index({ ownerId: 1, messageId: 1 }, { unique: true });

const Message = mongoose.model('Message', messageSchema);
export default Message;
