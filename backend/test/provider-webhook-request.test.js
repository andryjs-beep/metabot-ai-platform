import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isMetaWebhookRequest,
  isProviderWebhookRequest,
  isUnthrottledWebhookRequest,
} from '../src/utils/webhookRequest.js';

const TOKEN = 'a1b2c3d4'.repeat(6);

test('provider webhook detection matches only /api/webhooks/<provider>/<token>', () => {
  assert.equal(isProviderWebhookRequest({ originalUrl: `/api/webhooks/dropanas/${TOKEN}` }), true);
  assert.equal(isProviderWebhookRequest({ originalUrl: `/api/webhooks/dropanas/${TOKEN}/` }), true);
  assert.equal(isProviderWebhookRequest({ originalUrl: `/api/webhooks/dropanas/${TOKEN}?debug=1` }), true);
  assert.equal(isProviderWebhookRequest({ originalUrl: '/api/webhooks/dropi/abc123' }), true);
  assert.equal(isProviderWebhookRequest({ url: `/api/webhooks/dropanas/${TOKEN}` }), true);

  assert.equal(isProviderWebhookRequest({ originalUrl: '/api/webhook' }), false);
  assert.equal(isProviderWebhookRequest({ originalUrl: '/api/webhooks/dropanas' }), false);
  assert.equal(isProviderWebhookRequest({ originalUrl: `/api/webhooks/dropanas/${TOKEN}/extra` }), false);
  assert.equal(isProviderWebhookRequest({ originalUrl: '/api/integrations/dropanas' }), false);
  assert.equal(isProviderWebhookRequest({ originalUrl: '/api/webhooks//abc' }), false);
  assert.equal(isProviderWebhookRequest({}), false);
});

test('rate-limit exclusion covers both Meta and provider webhooks but not normal routes', () => {
  assert.equal(isUnthrottledWebhookRequest({ originalUrl: '/api/webhook' }), true);
  assert.equal(isUnthrottledWebhookRequest({ originalUrl: '/api/webhook?hub.mode=subscribe' }), true);
  assert.equal(isUnthrottledWebhookRequest({ originalUrl: `/api/webhooks/dropanas/${TOKEN}` }), true);
  assert.equal(isUnthrottledWebhookRequest({ originalUrl: '/api/orders' }), false);
  assert.equal(isUnthrottledWebhookRequest({ originalUrl: '/api/integrations/dropanas' }), false);
  assert.equal(isMetaWebhookRequest({ originalUrl: '/api/webhook' }), true);
});
