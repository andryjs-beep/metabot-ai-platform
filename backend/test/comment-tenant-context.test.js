import test from 'node:test';
import assert from 'node:assert/strict';
import BotConfig from '../src/models/BotConfig.js';
import { handleIncomingComment as handleInstagramComment } from '../src/services/instagramService.js';
import { handleIncomingComment as handleFacebookComment } from '../src/services/facebookService.js';
import { runWithTenant } from '../src/utils/tenantContext.js';

const withTenantConfig = async (ownerId, config, run) => {
  const original = BotConfig.getForUser;
  const lookedUpOwners = [];
  BotConfig.getForUser = async (requestedOwnerId) => {
    lookedUpOwners.push(String(requestedOwnerId));
    return { ownerId: requestedOwnerId, ...config };
  };

  try {
    await runWithTenant({ ownerId }, run);
  } finally {
    BotConfig.getForUser = original;
  }
  return lookedUpOwners;
};

test('Instagram comment handler resolves tenant config before checking the sender', async () => {
  const ownerId = 'tenant-instagram-test';
  const lookedUpOwners = await withTenantConfig(
    ownerId,
    { metaPageId: 'own-page', metaInstagramAccountId: 'own-ig' },
    () =>
      handleInstagramComment({
        value: {
          id: 'comment-test-ig',
          text: 'test comment',
          from: { id: 'own-ig', username: 'business' },
          media: { id: 'post-test-ig' },
        },
      })
  );

  assert.deepEqual(lookedUpOwners, [ownerId]);
});

test('Facebook comment handler resolves tenant config before checking the sender', async () => {
  const ownerId = 'tenant-facebook-test';
  const lookedUpOwners = await withTenantConfig(
    ownerId,
    { metaPageId: 'own-page', metaInstagramAccountId: 'own-ig' },
    () =>
      handleFacebookComment({
        value: {
          id: 'comment-test-fb',
          message: 'test comment',
          from: { id: 'own-page', name: 'Business Page' },
          post_id: 'post-test-fb',
          verb: 'add',
        },
      })
  );

  assert.deepEqual(lookedUpOwners, [ownerId]);
});
