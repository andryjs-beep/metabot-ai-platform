/** Match the exact mounted Meta callback, ignoring query parameters. */
export const isMetaWebhookRequest = (req) => {
  const pathname = String(req?.originalUrl || req?.url || '').split('?')[0];
  return pathname === '/api/webhook' || pathname === '/api/webhook/';
};

/** Match the tenant-scoped provider webhook receiver (Drop Panas, etc.). */
export const isProviderWebhookRequest = (req) => {
  const pathname = String(req?.originalUrl || req?.url || '').split('?')[0];
  return /^\/api\/webhooks\/[a-z0-9-]+\/[^/]+\/?$/i.test(pathname);
};

/** Provider webhooks must not be throttled (they retry on 429, like Meta). */
export const isUnthrottledWebhookRequest = (req) =>
  isMetaWebhookRequest(req) || isProviderWebhookRequest(req);
