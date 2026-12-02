/**
 * src/models/Message.js
 * Stores individual comments and DMs received from Instagram/Facebook.
 * Tracks the AI reply and its delivery status.
 */

import mongoose from 'mongoose';

const messageSchema = new mongoose.Schema(
  {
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

    // Meta's unique ID for this message/comment (prevents duplicates)
    messageId: {
      type: String,
      unique: true,
      required: true,
      index: true,
    },

    // Post or media ID the comment was left on
    postId: {
      type: String,
      default: null,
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

    // When the reply was actually sent to Meta
    sentAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

const Message = mongoose.model('Message', messageSchema);
export default Message;
