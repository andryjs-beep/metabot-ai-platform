/** Normalize Meta Graph API errors without retaining or exposing request tokens. */
export const normalizeMetaGraphError = (body, status = null) => {
  const error = body?.error || {};
  return {
    code: error.code ?? null,
    errorSubcode: error.error_subcode ?? null,
    type: error.type || '',
    message: error.message || (status ? `HTTP ${status}` : 'Meta Graph API request failed'),
    fbtraceId: error.fbtrace_id || '',
    httpStatus: status,
  };
};

export const formatMetaGraphError = (details) => {
  if (!details) return 'Meta Graph API request failed';
  const parts = [];
  if (details.code !== null && details.code !== undefined) parts.push(`code ${details.code}`);
  if (details.errorSubcode !== null && details.errorSubcode !== undefined) {
    parts.push(`subcode ${details.errorSubcode}`);
  }
  if (details.httpStatus) parts.push(`HTTP ${details.httpStatus}`);
  if (details.type) parts.push(details.type);
  if (details.fbtraceId) parts.push(`fbtrace_id ${details.fbtraceId}`);
  return `${parts.length ? `[${parts.join(' | ')}] ` : ''}${details.message}`;
};
