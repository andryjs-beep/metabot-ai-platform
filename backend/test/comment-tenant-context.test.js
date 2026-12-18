import test from 'node:test';
import assert from 'node:assert/strict';
import Automation from '../src/models/Automation.js';
import BotConfig from '../src/models/BotConfig.js';
import Conversation from '../src/models/Conversation.js';
import { handleIncomingComment as handleInstagramComment, handleIncomingDM as handleInstagramDM } from '../src/services/instagramService.js';
import { handleIncomingComment as handleFacebookComment, handleIncomingDM as handleFacebookDM } from '../src/services/facebookService.js';
import { runWithTenant } from '../src/utils/tenantContext.js';
import { normalizeWhatsAppNumber } from '../src/utils/whatsappNumber.js';
import {
  extractMessagingEventsFromChange,
  getMessagingEventDedupeId,
  processMessagingEvent,
} from '../src/routes/webhooks.js';
import { tryHandleButtonClickMessage } from '../src/services/automationService.js';
import { buildButtonMessagePayload } from '../src/services/metaApi.js';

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

test('Instagram automation CTA uses a quick reply routed through messages webhook', () => {
  assert.deepEqual(
    buildButtonMessagePayload(
      'Te envío la información.',
      'HAZ CLIC WHATSAPP',
      'AUTO_FLOW:flow-id',
      'instagram'
    ),
    {
      text: 'Te envío la información.',
      quick_replies: [
        {
          content_type: 'text',
          title: 'HAZ CLIC WHATSAPP',
          payload: 'AUTO_FLOW:flow-id',
        },
      ],
    }
  );
});

test('Facebook automation CTA remains a postback button', () => {
  assert.deepEqual(
    buildButtonMessagePayload('Te envío la información.', 'VER CATÁLOGO', 'AUTO_FLOW:flow-id', 'facebook'),
    {
      attachment: {
        type: 'template',
        payload: {
          template_type: 'button',
          text: 'Te envío la información.',
          buttons: [{ type: 'postback', title: 'VER CATÁLOGO', payload: 'AUTO_FLOW:flow-id' }],
        },
      },
    }
  );
});

test('messaging_postbacks and messages change fields normalize into webhook events', () => {
  const postback = {
    sender: { id: 'customer-igsid' },
    timestamp: 1712345678901,
    postback: { title: 'HAZ CLIC WHATSAPP', payload: 'AUTO_FLOW:flow-id' },
  };
  const message = {
    sender: { id: 'customer-igsid' },
    timestamp: 1712345678902,
    message: { mid: 'inbound-message-mid', text: 'Hola' },
  };

  assert.deepEqual(
    extractMessagingEventsFromChange({ field: 'messaging_postbacks', value: postback }),
    [postback]
  );
  assert.deepEqual(
    extractMessagingEventsFromChange({ field: 'messages', value: { messaging: [message] } }),
    [message]
  );
  assert.deepEqual(extractMessagingEventsFromChange({ field: 'comments', value: postback }), []);
});

test('processing a flow postback does not block the next inbound DM event', async () => {
  const config = { ownerId: 'tenant-postback-sequence-test' };
  const seen = [];
  const postback = {
    sender: { id: 'customer-igsid' },
    timestamp: 1712345678910,
    postback: { title: 'VER CATÁLOGO', payload: 'AUTO_FLOW:flow-sequence-test' },
  };
  const nextDm = {
    sender: { id: 'customer-igsid' },
    timestamp: 1712345678920,
    message: { mid: 'after-button-dm-sequence-test', text: 'Tengo una pregunta' },
  };
  const options = {
    platform: 'instagram',
    config,
    entryId: 'business-ig-id',
    handleDM: async () => {
      seen.push('dm');
      return true;
    },
    handlePostback: async () => {
      seen.push('postback');
      return true;
    },
  };

  await processMessagingEvent({ ...options, event: postback });
  await processMessagingEvent({ ...options, event: nextDm });

  assert.deepEqual(seen, ['postback', 'dm']);
});

test('a button-text fallback does not consume the message when its flow is missing', async () => {
  const ownerId = 'tenant-missing-button-flow-test';
  const originals = {
    find: Automation.find,
    findOne: Automation.findOne,
    updateOne: BotConfig.updateOne,
  };
  let lastButtonOutcome = '';

  Automation.find = async () => [{ _id: 'missing-flow', dmFlow: { buttonText: 'HAZ CLIC WHATSAPP' } }];
  Automation.findOne = async () => null;
  BotConfig.updateOne = async (_filter, update) => {
    lastButtonOutcome = update.$set?.metaLastButtonOutcome || '';
  };

  try {
    const handled = await runWithTenant({ ownerId }, () =>
      tryHandleButtonClickMessage('instagram', 'customer-igsid', 'HAZ CLIC WHATSAPP')
    );
    assert.equal(handled, false, 'the DM should continue through normal storage/AI handling');
    assert.equal(lastButtonOutcome, 'flow_not_found');
  } finally {
    Automation.find = originals.find;
    Automation.findOne = originals.findOne;
    BotConfig.updateOne = originals.updateOne;
  }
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
