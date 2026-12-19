/**
 * src/services/commentReplyService.js
 *
 * Sends a dashboard reply to a Facebook/Instagram comment and keeps the
 * Message document in sync. Failures are stored on the comment instead of
 * being swallowed, so the Comments UI can show the real Meta error instead
 * of looking like the button did nothing.
 */

import { replyToInstagramComment, replyToFacebookComment } from './metaApi.js';

/** Builds the Meta sender for a stored comment document. */
const metaSender = (comment) => (message) =>
  comment.platform === 'instagram'
    ? replyToInstagramComment(comment.messageId, message)
    : replyToFacebookComment(comment.messageId, message);

const fail = (message, statusCode) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
};

/**
 * @param {object} comment  Message document (type: 'comment'), not lean().
 * @param {string} message  Reply text.
 * @param {Function} [send] Injectable sender (tests). Defaults to Meta.
 * @returns {Promise<object>} the updated comment.
 */
export const sendCommentReply = async (comment, message, send = metaSender(comment)) => {
  const text = String(message ?? '').trim();
  if (!text) throw fail('La respuesta no puede estar vacía.', 422);
  if (!comment.messageId) {
    throw fail('Este comentario no tiene ID de Meta; vuelve a recibirlo desde el webhook.', 409);
  }

  try {
    await send(text);
  } catch (error) {
    const detail = String(error?.message || 'Meta rechazó la respuesta.').slice(0, 400);
    comment.aiReply = text;
    comment.replyStatus = 'failed';
    comment.replySource = 'human';
    comment.replyError = detail;
    await comment.save();
    // statusCode 502 keeps the Meta detail visible in production (a 500 is
    // masked as "Internal server error" by the global handler).
    throw fail(`No se pudo enviar la respuesta: ${detail}`, 502);
  }

  comment.aiReply = text;
  comment.replyStatus = 'manual';
  comment.replySource = 'human';
  comment.replyError = '';
  comment.sentAt = new Date();
  await comment.save();
  return comment;
};
