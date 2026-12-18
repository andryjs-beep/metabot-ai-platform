/** Match the exact mounted Meta callback, ignoring query parameters. */
export const isMetaWebhookRequest = (req) => {
  const pathname = String(req?.originalUrl || req?.url || '').split('?')[0];
  return pathname === '/api/webhook' || pathname === '/api/webhook/';
};
