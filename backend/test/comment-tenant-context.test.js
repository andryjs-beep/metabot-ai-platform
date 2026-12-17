import test from 'node:test';
import assert from 'node:assert/strict';
import Automation from '../src/models/Automation.js';
import BotConfig from '../src/models/BotConfig.js';
import Conversation from '../src/models/Conversation.js';
import { handleIncomingComment as handleInstagramComment, handleIncomingDM as handleInstagramDM } from '../src/services/instagramService.js';
import { handleIncomingComment as handleFacebookComment, handleIncomingDM as handleFacebookDM } from '../src/services/facebookService.js';
import { runWithTenant } from '../src/utils/tenantContext.js';
import { normalizeWhatsAppNumber } from '../src/utils/whatsappNumber.js';
import { getMessagingEventDedupeId } from '../src/routes/webhooks.js';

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
  const ownerId = 'tenant-instagram-comment-test';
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
  const ownerId = 'tenant-facebook-comment-test';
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

test('Venezuela WhatsApp phone is normalized for wa.me links', () => {
  assert.equal(normalizeWhatsAppNumber('+58 0414 1673478'), '584141673478');
  assert.equal(normalizeWhatsAppNumber('584141673478'), '584141673478');
});

test('Instagram postback dedupe uses click identity rather than original button message mid', () => {
  const event = {
    sender: { id: 'customer-igsid' },
    timestamp: 1712345678901,
    message: { mid: 'original-outgoing-button-mid' },
    postback: { title: 'HAZ CLIC WHATSAPP', payload: 'AUTO_FLOW:flow-id' },
  };
  assert.equal(
    getMessagingEventDedupeId('ig', event, 'tenant-store-ve'),
    'ig:tenant-store-ve:pb:customer-igsid:AUTO_FLOW:flow-id:1712345678901'
  );
  assert.equal(
    getMessagingEventDedupeId('ig', { message: { mid: 'inbound-message-mid' } }, 'tenant-store-ve'),
    'ig:tenant-store-ve:m:inbound-message-mid'
  );
  assert.notEqual(
    getMessagingEventDedupeId('ig', { message: { mid: 'same-mid' } }, 'tenant-textile'),
    getMessagingEventDedupeId('ig', { message: { mid: 'same-mid' } }, 'tenant-store-ve')
  );
});

const testIncomingDmIsSaved = async ({ platform, handler }) => {
  const ownerId = `tenant-${platform}-dm-test`;
  const config = {
    _id: `config-${platform}-dm-test`,
    ownerId,
    metaPageId: 'own-page',
    metaInstagramAccountId: 'own-ig',
    autoReplyDMs: false,
  };
  const savedQuery = {};
  const savedConversation = {
    messages: [],
    save: async () => {},
  };
  let lastDmOutcome = null;

  const originals = {
    getForUser: BotConfig.getForUser,
    updateOne: BotConfig.updateOne,
    findOneAndUpdate: Conversation.findOneAndUpdate,
    findAutomations: Automation.find,
  };

  BotConfig.getForUser = async (requestedOwnerId) => {
    assert.equal(String(requestedOwnerId), ownerId);
    return config;
  };
  BotConfig.updateOne = async (_filter, update) => {
    if (update.$set?.metaLastDmOutcome) lastDmOutcome = update.$set.metaLastDmOutcome;
  };
  Conversation.findOneAndUpdate = async (filter) => {
    Object.assign(savedQuery, filter);
    return savedConversation;
  };
  Automation.find = async () => [];

  try {
    await runWithTenant({ ownerId }, () =>
      handler({
        sender: { id: 'customer-igsid' },
        recipient: { id: 'own-ig' },
        timestamp: Date.now(),
        message: { mid: `dm-${platform}-test`, text: 'Hola, quiero información' },
      })
    );
  } finally {
    BotConfig.getForUser = originals.getForUser;
    BotConfig.updateOne = originals.updateOne;
    Conversation.findOneAndUpdate = originals.findOneAndUpdate;
    Automation.find = originals.findAutomations;
  }

  assert.equal(String(savedQuery.ownerId), ownerId);
  assert.equal(savedQuery.platform, platform);
  assert.equal(savedQuery.userId, 'customer-igsid');
  assert.equal(savedConversation.messages.length, 1);
  assert.equal(savedConversation.messages[0].role, 'user');
  assert.equal(savedConversation.messages[0].content, 'Hola, quiero información');
  assert.equal(lastDmOutcome, 'stored_no_reply');
};

test('Instagram inbound DM is stored in the matching tenant conversation', async () => {
  await testIncomingDmIsSaved({ platform: 'instagram', handler: handleInstagramDM });
});

test('Facebook inbound DM is stored in the matching tenant conversation', async () => {
  await testIncomingDmIsSaved({ platform: 'facebook', handler: handleFacebookDM });
});
