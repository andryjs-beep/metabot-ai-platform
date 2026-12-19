/**
 * Shared helpers for service-layer errors and safe text search.
 */

/** Builds an Error carrying an HTTP status for the global Express error handler. */
export const httpError = (status, message, details) => {
  const error = new Error(message);
  error.status = status;
  if (details !== undefined) error.details = details;
  return error;
};

/** Escapes user input before using it inside a RegExp (search filters). */
export const escapeRegex = (value) =>
  String(value ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Strict 24-hex ObjectId check for user-supplied ids (avoids CastError 500s). */
export const isObjectIdString = (value) =>
  typeof value === 'string' && /^[a-f\d]{24}$/i.test(value);
