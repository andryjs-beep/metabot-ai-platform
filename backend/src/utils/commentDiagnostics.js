/**
 * Stores the outcome of the last Instagram/Facebook comment processed for each
 * account, so Settings can explain why a post's automation replied, why the AI
 * answered instead, or why a comment was skipped.
 */

import BotConfig from '../models/BotConfig.js';

const clip = (value, max) => {
  const text = String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};

export const recordCommentOutcome = async (config, outcome = {}) => {
  if (!config?._id) return;

  const {
    platform = '',
    postId = '',
    route = '',
    note = '',
    comment = '',
    reply = '',
  } = outcome;

  try {
    await BotConfig.updateOne(
      { _id: config._id },
      {
        $set: {
          metaLastCommentAt: new Date(),
          metaLastCommentPlatform: clip(platform, 20),
          metaLastCommentPostId: clip(postId, 120),
          metaLastCommentRoute: clip(route, 40),
          metaLastCommentNote: clip(note, 400),
          metaLastCommentText: clip(comment, 160),
          metaLastCommentReply: clip(reply, 240),
        },
      }
    );
  } catch {
    // Diagnostics must never break comment handling.
  }
};
