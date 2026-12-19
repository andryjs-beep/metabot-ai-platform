import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import Automation from '../src/models/Automation.js';
import BotConfig from '../src/models/BotConfig.js';
import Conversation from '../src/models/Conversation.js';
import Message from '../src/models/Message.js';
import { handleIncomingComment as handleInstagramComment, handleIncomingDM as handleInstagramDM } from '../src/services/instagramService.js';
import { handleIncomingComment as handleFacebookComment, handleIncomingDM as handleFacebookDM } from '../src/services/facebookService.js';
import { runWithTenant } from '../src/utils/tenantContext.js';
import { normalizeWhatsAppNumber } from '../src/utils/whatsappNumber.js';
import {
  extractMessagingEventsFromChange,
  getMessagingEventDedupeId,
  processMessagingEvent,
  signatureMatchesSecret,
  verifyMetaSignature,
} from '../src/routes/webhooks.js';
import { tryHandleButtonClickMessage } from '../src/services/automationService.js';
import { buildButtonMessagePayload, selectInstagramButtonEndpointId, getPostPreview } from '../src/services/metaApi.js';
import { sendCommentReply } from '../src/services/commentReplyService.js';
import { isMetaWebhookRequest } from '../src/utils/webhookRequest.js';
import { formatMetaGraphError, normalizeMetaGraphError } from '../src/utils/metaGraphError.js';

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

test('Meta webhook rate-limit exclusion matches only the exact callback path', () => {
  assert.equal(isMetaWebhookRequest({ originalUrl: '/api/webhook' }), true);
  assert.equal(isMetaWebhookRequest({ originalUrl: '/api/webhook?hub.verify_token=hidden' }), true);
  assert.equal(isMetaWebhookRequest({ originalUrl: '/api/webhook/' }), true);
  assert.equal(isMetaWebhookRequest({ originalUrl: '/api/webhook/extra' }), false);
  assert.equal(isMetaWebhookRequest({ originalUrl: '/api/webhook-not-real' }), false);
  assert.equal(isMetaWebhookRequest({ originalUrl: '/api/messages/conversations' }), false);
});

test('Meta Graph API error diagnostics preserve code, subcode and trace id without credentials', () => {
  const details = normalizeMetaGraphError(
    { error: { code: 200, error_subcode: 1234, type: 'OAuthException', message: 'Permission denied', fbtrace_id: 'trace-1' } },
    403
  );
  assert.deepEqual(details, {
    code: 200,
    errorSubcode: 1234,
    type: 'OAuthException',
    message: 'Permission denied',
    fbtraceId: 'trace-1',
    httpStatus: 403,
  });
  assert.match(formatMetaGraphError(details), /code 200/);
  assert.match(formatMetaGraphError(details), /subcode 1234/);
  assert.doesNotMatch(formatMetaGraphError(details), /access_token|app_secret/i);
});

test('Meta webhook HMAC can be checked against a tenant-specific app secret', async () => {
  const originalFind = BotConfig.find;
  const originalEnvSecret = process.env.META_APP_SECRET;
  process.env.META_APP_SECRET = 'different-global-app-secret';
  const body = { object: 'instagram', entry: [{ id: 'tenant-ig-id' }] };
  const rawBody = Buffer.from(JSON.stringify(body));
  const secret = 'tenant-specific-secret';
  const signature = `sha256=${crypto.createHmac('sha256', secret).update(rawBody).digest('hex')}`;
  BotConfig.find = () => ({
    select: () => ({ lean: async () => [{ metaAppSecret: secret }] }),
  });

  try {
    assert.equal(signatureMatchesSecret(signature, rawBody, secret), true);
    assert.equal(signatureMatchesSecret(signature, rawBody, 'different-secret'), false);
    assert.equal(
      await verifyMetaSignature({ headers: { 'x-hub-signature-256': signature }, rawBody }, body),
      true
    );
  } finally {
    BotConfig.find = originalFind;
    if (originalEnvSecret === undefined) delete process.env.META_APP_SECRET;
    else process.env.META_APP_SECRET = originalEnvSecret;
  }
});

test('Instagram private-reply endpoint uses Page ID; direct messages prefer Page ID on FB Login', () => {
  const credentials = { pageId: 'page-1543', instagramAccountId: 'ig-1784' };
  assert.equal(selectInstagramButtonEndpointId({ comment_id: 'comment-id' }, credentials), 'page-1543');
  // Direct DMs should prefer the Page endpoint (graph.facebook.com + Page token).
  assert.equal(selectInstagramButtonEndpointId({ id: 'customer-igsid' }, credentials), 'page-1543');
  // Fallback to IG account id when there is no Page id.
  assert.equal(selectInstagramButtonEndpointId('customer-igsid', { pageId: '', instagramAccountId: 'ig-1784' }), 'ig-1784');
});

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

test('post preview returns an empty object instead of failing without a token', async () => {
  const original = BotConfig.getForUser;
  BotConfig.getForUser = async (ownerId) => ({ ownerId, metaPageAccessToken: '' });
  try {
    const preview = await runWithTenant({ ownerId: 'tenant-preview-test' }, () =>
      getPostPreview('instagram', 'post-without-token')
    );
    assert.deepEqual(preview, {});
  } finally {
    BotConfig.getForUser = original;
  }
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
    getMessagingEventDedupeId(
      'ig',
      { sender: { id: 'customer-igsid' }, postback: { mid: 'postback-mid', payload: 'AUTO_FLOW:flow-id' } },
      'tenant-store-ve'
    ),
    'ig:tenant-store-ve:pb:customer-igsid:AUTO_FLOW:flow-id:postback-mid'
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

test('Instagram comment private reply keeps the documented postback button template', () => {
  assert.deepEqual(
    buildButtonMessagePayload('Te envío la información.', 'HAZ CLIC WHATSAPP', 'AUTO_FLOW:flow-id'),
    {
      attachment: {
        type: 'template',
        payload: {
          template_type: 'button',
          text: 'Te envío la información.',
          buttons: [{ type: 'postback', title: 'HAZ CLIC WHATSAPP', payload: 'AUTO_FLOW:flow-id' }],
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
    _id: `conversation-${platform}-dm-test`,
    messages: [],
    save: async () => {},
  };
  let lastDmOutcome = null;

  const originals = {
    getForUser: BotConfig.getForUser,
    updateOne: BotConfig.updateOne,
    findOneAndUpdate: Conversation.findOneAndUpdate,
    conversationUpdateOne: Conversation.updateOne,
    findAutomations: Automation.find,
  };

  BotConfig.getForUser = async (requestedOwnerId) => {
    assert.equal(String(requestedOwnerId), ownerId);
    return config;
  };
  BotConfig.updateOne = async (_filter, update) => {
    if (update.$set?.metaLastDmOutcome) lastDmOutcome = update.$set.metaLastDmOutcome;
  };
  Conversation.findOneAndUpdate = async (filter, update) => {
    Object.assign(savedQuery, filter);
    if (update?.$push?.messages) {
      savedConversation.messages.push(update.$push.messages);
    }
    return savedConversation;
  };
  Conversation.updateOne = async () => ({ acknowledged: true });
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
    Conversation.updateOne = originals.conversationUpdateOne;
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

test('Instagram DM is stored even when legacy META_INSTAGRAM_ACCOUNT_ID matches the sender', async () => {
  const previous = process.env.META_INSTAGRAM_ACCOUNT_ID;
  process.env.META_INSTAGRAM_ACCOUNT_ID = 'customer-igsid';
  try {
    await testIncomingDmIsSaved({ platform: 'instagram', handler: handleInstagramDM });
  } finally {
    if (previous === undefined) delete process.env.META_INSTAGRAM_ACCOUNT_ID;
    else process.env.META_INSTAGRAM_ACCOUNT_ID = previous;
  }
});

test('Instagram comment is processed even when legacy META_INSTAGRAM_ACCOUNT_ID matches the sender', async () => {
  const previous = process.env.META_INSTAGRAM_ACCOUNT_ID;
  process.env.META_INSTAGRAM_ACCOUNT_ID = 'legacy-own-ig';
  const ownerId = 'tenant-instagram-comment-env-test';
  const config = {
    _id: 'config-comment-env-test',
    ownerId,
    metaPageId: 'own-page',
    metaInstagramAccountId: 'own-ig',
    autoReplyComments: false,
  };
  const originalFindOneAndUpdate = Message.findOneAndUpdate;
  let messageUpsertCalled = false;
  try {
    await withTenantConfig(ownerId, config, async () => {
      Message.findOneAndUpdate = async () => {
        messageUpsertCalled = true;
        return { _id: 'msg-env-test', replyStatus: 'sent' };
      };
      await handleInstagramComment({
        value: {
          id: 'comment-env-test',
          text: 'precio',
          from: { id: 'legacy-own-ig', username: 'customer' },
          media: { id: 'post-env-test' },
        },
      });
    });
  } finally {
    Message.findOneAndUpdate = originalFindOneAndUpdate;
    if (previous === undefined) delete process.env.META_INSTAGRAM_ACCOUNT_ID;
    else process.env.META_INSTAGRAM_ACCOUNT_ID = previous;
  }
  assert.equal(messageUpsertCalled, true);
});

test('dashboard comment reply stores the Meta error instead of failing silently', async () => {
  const saved = [];
  const comment = {
    platform: 'facebook',
    messageId: 'post_1_comment_2',
    async save() {
      saved.push({ replyStatus: this.replyStatus, replyError: this.replyError });
    },
  };

  await assert.rejects(
    () =>
      sendCommentReply(comment, 'Gracias por escribir', async () => {
        throw new Error('(#10) Permission denied: pages_manage_engagement is required');
      }),
    /No se pudo enviar la respuesta: \(#10\) Permission denied/
  );

  assert.equal(comment.replyStatus, 'failed');
  assert.equal(comment.replySource, 'human');
  assert.match(comment.replyError, /pages_manage_engagement/);
  assert.equal(saved.length, 1);
});

test('dashboard comment reply marks the comment as human-answered on success', async () => {
  const comment = {
    platform: 'instagram',
    messageId: 'ig_comment_1',
    replyError: 'previous failure',
    async save() {
      this.saved = true;
    },
  };

  await sendCommentReply(comment, '  Gracias  ', async () => {});

  assert.equal(comment.replyStatus, 'manual');
  assert.equal(comment.replySource, 'human');
  assert.equal(comment.aiReply, 'Gracias');
  assert.equal(comment.replyError, '');
  assert.ok(comment.sentAt instanceof Date);
  assert.equal(comment.saved, true);
});

test('dashboard comment reply rejects an empty message before calling Meta', async () => {
  let called = false;
  const comment = { platform: 'facebook', messageId: 'comment_1', async save() {} };

  await assert.rejects(
    () =>
      sendCommentReply(comment, '   ', async () => {
        called = true;
      }),
    /no puede estar vacía/
  );

  assert.equal(called, false);
  assert.equal(comment.replyStatus, undefined);
});
