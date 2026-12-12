/**
 * src/models/BotConfig.js
 * Singleton configuration document for the bot.
 * Use BotConfig.getSingleton() to always get/create the one config.
 */

import mongoose from 'mongoose';

const botConfigSchema = new mongoose.Schema(
  {
    // The base system prompt injected into every AI conversation
    systemPrompt: {
      type: String,
      default:
        'Eres un asistente amable y profesional. Responde de manera clara, concisa y útil. Si no sabes algo, dilo honestamente.',
    },

    // Which AI provider to use
    aiModel: {
      type: String,
      enum: ['gemini', 'openai'],
      default: 'gemini',
    },

    // Auto-reply to Instagram/Facebook comments
    autoReplyComments: {
      type: Boolean,
      default: false,
    },

    // Auto-reply to Instagram/Facebook DMs
    autoReplyDMs: {
      type: Boolean,
      default: true,
    },

    // Response language hint for the AI
    language: {
      type: String,
      default: 'es',
    },

    // Business display name (injected into system prompt)
    businessName: {
      type: String,
      default: '',
    },

    // Additional business context for the AI (hours, policies, etc.)
    businessInfo: {
      type: String,
      default: '',
    },

    // Meta credentials stored in DB (page access token, etc.)
    metaPageAccessToken: { type: String, default: '' },
    metaInstagramAccountId: { type: String, default: '' },
    metaInstagramUsername: { type: String, default: '' },
    metaPageId: { type: String, default: '' },
    metaPageName: { type: String, default: '' },
    metaAppId: { type: String, default: '' },
    metaAppSecret: { type: String, default: '' },
    metaVerifyToken: { type: String, default: '' },
    metaAvailablePages: {
      type: [
        new mongoose.Schema(
          {
            pageId: { type: String, required: true },
            pageName: { type: String, default: '' },
            pageAccessToken: { type: String, default: '' },
            instagramAccountId: { type: String, default: '' },
            instagramUsername: { type: String, default: '' },
          },
          { _id: false }
        ),
      ],
      default: [],
    },
  },
  {
    timestamps: true,
  }
);

/**
 * Static helper: always returns the single BotConfig document,
 * creating it with defaults if it doesn't exist yet.
 */
botConfigSchema.statics.getSingleton = async function () {
  const config = await this.findOneAndUpdate(
    {}, // match anything (there's only one)
    { $setOnInsert: {} }, // don't overwrite existing fields
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  return config;
};

const BotConfig = mongoose.model('BotConfig', botConfigSchema);
export default BotConfig;
