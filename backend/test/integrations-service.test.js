import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import BotConfig from '../src/models/BotConfig.js';
import WebhookEvent from '../src/models/WebhookEvent.js';
import {
  DROPANAS_WEBHOOK_EVENTS,
  getOrCreateDropanasWebhookToken,
  rotateDropanasWebhookToken,
  setDropanasWebhookSecret,
  isDropanasWebhookSecretConfigured,
  signDropanasPayload,
  verifyDropanasSignature,
  buildDropanasWebhookUrl,
  receiveDropanasEvent,
  listDropanasEvents,
} from '../src/services/integrationsService.js';

const OWNER_A = 'a'.repeat(24);
const OWNER_B = 'b'.repeat(24);
const TOKEN_A = '1a2b3c4d'.repeat(6);
const TOKEN_B = '9f8e7d6c'.repeat(6);
const HEX_48 = /^[a-f0-9]{48}$/;

const withMocks = async (patches, run) => {
  const originals = patches.map(([target, key]) => [target, key, target[key]]);
  try {
    for (const [target, key, value] of patches) target[key] = value;
    return await run();
  } finally {
    for (const [target, key, value] of originals) target[key] = value;
  }
};

const expectHttpError = async (promise, status, fragment) => {
  await assert.rejects(promise, (error) => {
    assert.equal(error.status, status, `Estado esperado ${status}, recibido ${error.status}: ${error.message}`);
    if (fragment) {
      assert.ok(
        error.message.includes(fragment),
        `Se esperaba que "${error.message}" incluyera "${fragment}".`
      );
    }
    return true;
  });
};

const configFindChain = (result) => ({
  select() { return { lean: async () => result }; },
});

test('integrations: BotConfig schema stores the per-tenant Drop Panas webhook token', () => {
  const path = BotConfig.schema.path('dropanasWebhookToken');
  assert.ok(path, 'El campo dropanasWebhookToken debe existir en BotConfig.');
  assert.equal(path.options.default, '');
  const indexes = BotConfig.schema.indexes();
  const tokenIndex = indexes.find(([keys]) => keys.dropanasWebhookToken === 1);
  assert.ok(tokenIndex, 'Debe existir un índice para dropanasWebhookToken.');
  assert.equal(tokenIndex[1].unique, true);
  assert.deepEqual(tokenIndex[1].partialFilterExpression, { dropanasWebhookToken: { $gt: '' } });

  const secretPath = BotConfig.schema.path('dropanasWebhookSecret');
  assert.ok(secretPath, 'El campo dropanasWebhookSecret debe existir en BotConfig.');
  assert.equal(secretPath.options.default, '');
});

test('integrations: the supported Drop Panas events are exactly the 16 documented ones', () => {
  assert.deepEqual(DROPANAS_WEBHOOK_EVENTS, [
    'order.created',
    'order.status_changed',
    'order.delivered',
    'order.approved',
    'order.rejected',
    'order.guide_generated',
    'order.guide_failed',
    'order.queued',
    'order.queue_failed',
    'incident.created',
    'incident.resolved',
    'product.created',
    'product.updated',
    'product.stock_changed',
    'product.deleted',
    'product.image_failed',
  ]);
});

test('integrations: getOrCreateDropanasWebhookToken returns the existing token without writing', async () => {
  let writes = 0;
  await withMocks(
    [
      [BotConfig, 'getForUser', async (ownerId) => {
        assert.equal(ownerId, OWNER_A);
        return { ownerId, dropanasWebhookToken: TOKEN_A };
      }],
      [BotConfig, 'findOneAndUpdate', async () => { writes += 1; return null; }],
    ],
    async () => {
      const token = await getOrCreateDropanasWebhookToken({ ownerId: OWNER_A });
      assert.equal(token, TOKEN_A);
      assert.equal(writes, 0);
    }
  );
});

test('integrations: getOrCreateDropanasWebhookToken creates and persists a 48-hex token on first use', async () => {
  let updateCall = null;
  let calls = 0;
  await withMocks(
    [
      [BotConfig, 'getForUser', async (ownerId) => {
        calls += 1;
        return calls === 1 ? { ownerId, dropanasWebhookToken: '' } : { ownerId, dropanasWebhookToken: 'never' };
      }],
      [BotConfig, 'findOneAndUpdate', async (filter, update, options) => {
        updateCall = { filter, update, options };
        return { dropanasWebhookToken: update.$set.dropanasWebhookToken };
      }],
    ],
    async () => {
      const token = await getOrCreateDropanasWebhookToken({ ownerId: OWNER_A });
      assert.match(token, HEX_48);
      assert.ok(updateCall);
      assert.equal(updateCall.filter.ownerId, OWNER_A);
      assert.ok(updateCall.filter.$or.some((clause) => clause.dropanasWebhookToken === ''));
      assert.ok(updateCall.filter.$or.some((clause) => clause.dropanasWebhookToken?.$exists === false));
      assert.equal(updateCall.update.$set.dropanasWebhookToken, token);
      assert.equal(updateCall.options.new, true);
      assert.equal(calls, 1);
    }
  );
});

test('integrations: getOrCreateDropanasWebhookToken reuses the token stored by a concurrent request', async () => {
  let calls = 0;
  await withMocks(
    [
      [BotConfig, 'getForUser', async (ownerId) => {
        calls += 1;
        return { ownerId, dropanasWebhookToken: calls === 1 ? '' : TOKEN_A };
      }],
      [BotConfig, 'findOneAndUpdate', async () => null],
    ],
    async () => {
      const token = await getOrCreateDropanasWebhookToken({ ownerId: OWNER_A });
      assert.equal(token, TOKEN_A);
      assert.equal(calls, 2);
    }
  );

  await expectHttpError(getOrCreateDropanasWebhookToken({ ownerId: '' }), 400, 'ownerId');
  await expectHttpError(getOrCreateDropanasWebhookToken({ ownerId: 'no-es-id' }), 400, 'ownerId');
});

test('integrations: rotateDropanasWebhookToken replaces the secret for that tenant only', async () => {
  const calls = [];
  await withMocks(
    [
      [BotConfig, 'findOneAndUpdate', async (filter, update, options) => {
        calls.push({ filter, update, options });
        return { dropanasWebhookToken: update.$set.dropanasWebhookToken };
      }],
    ],
    async () => {
      const token = await rotateDropanasWebhookToken({ ownerId: OWNER_A });
      assert.match(token, HEX_48);
      assert.notEqual(token, TOKEN_A);
      assert.notEqual(token, TOKEN_B);
      assert.equal(calls.length, 1);
      assert.deepEqual(calls[0].filter, { ownerId: OWNER_A });
      assert.equal(calls[0].update.$set.dropanasWebhookToken, token);
      assert.equal(calls[0].options.upsert, true);
      assert.equal(calls[0].options.new, true);
    }
  );

  await expectHttpError(rotateDropanasWebhookToken({ ownerId: '' }), 400, 'ownerId');
  await expectHttpError(rotateDropanasWebhookToken({ ownerId: 'no-es-id' }), 400, 'ownerId');
});

test('integrations: buildDropanasWebhookUrl builds the public URL and validates both parts', () => {
  assert.equal(
    buildDropanasWebhookUrl({ baseUrl: 'https://metabot-ai-platform.onrender.com/', token: TOKEN_A }),
    `https://metabot-ai-platform.onrender.com/api/webhooks/dropanas/${TOKEN_A}`
  );
  assert.equal(
    buildDropanasWebhookUrl({ baseUrl: ` https://api.ejemplo.com/// `, token: ` ${TOKEN_A} ` }),
    `https://api.ejemplo.com/api/webhooks/dropanas/${TOKEN_A}`
  );
  assert.throws(
    () => buildDropanasWebhookUrl({ baseUrl: 'ftp://ejemplo.com', token: TOKEN_A }),
    (error) => error.status === 400 && /URL pública/.test(error.message)
  );
  assert.throws(
    () => buildDropanasWebhookUrl({ baseUrl: 'https://ejemplo.com', token: 'corto' }),
    (error) => error.status === 400 && /token/.test(error.message)
  );
});

test('integrations: receiveDropanasEvent rejects malformed tokens with a generic 404 before querying', async () => {
  const forbidden = async () => {
    throw new Error('No debería consultar la base de datos con un token inválido.');
  };
  await withMocks(
    [
      [BotConfig, 'findOne', forbidden],
      [WebhookEvent, 'create', forbidden],
    ],
    async () => {
      await expectHttpError(receiveDropanasEvent({ token: 'corto', body: {} }), 404, 'Webhook no encontrado');
      await expectHttpError(receiveDropanasEvent({ token: 'z'.repeat(48), body: {} }), 404, 'Webhook no encontrado');
      await expectHttpError(receiveDropanasEvent({ body: {} }), 404, 'Webhook no encontrado');
    }
  );
});

test('integrations: receiveDropanasEvent resolves the tenant by token and stores the raw event', async () => {
  let findFilter = null;
  let created = null;
  const payload = {
    event: 'order.created',
    event_id: 'evt-1',
    data: { id: 'orden-100', total: 12.5, customer: { phone: '584141234567' } },
  };

  await withMocks(
    [
      [BotConfig, 'findOne', (filter) => {
        findFilter = filter;
        const owners = { [TOKEN_A]: OWNER_A, [TOKEN_B]: OWNER_B };
        return configFindChain(owners[filter.dropanasWebhookToken] ? { ownerId: owners[filter.dropanasWebhookToken] } : null);
      }],
      [WebhookEvent, 'create', async (doc) => {
        created = doc;
        return { ...doc, _id: 'evento-1' };
      }],
    ],
    async () => {
      const result = await receiveDropanasEvent({
        token: TOKEN_A,
        body: payload,
        headers: { 'x-dropanas-event': 'ignored-because-body-wins' },
      });

      assert.deepEqual(findFilter, { dropanasWebhookToken: TOKEN_A });
      assert.deepEqual(result, {
        received: true,
        duplicate: false,
        eventId: 'evento-1',
        event: 'order.created',
      });
      assert.equal(created.ownerId, OWNER_A);
      assert.equal(created.provider, 'dropanas');
      assert.equal(created.event, 'order.created');
      assert.equal(created.eventId, 'evt-1');
      assert.deepEqual(created.payload, payload);
      assert.equal(created.status, 'recibido');

      // Another tenant token resolves to its own business.
      created = null;
      const other = await receiveDropanasEvent({
        token: TOKEN_B,
        body: payload,
      });
      assert.equal(other.received, true);
      assert.equal(created.ownerId, OWNER_B);
      assert.deepEqual(findFilter, { dropanasWebhookToken: TOKEN_B });
    }
  );
});

test('integrations: receiveDropanasEvent returns 404 for unknown tokens and accepts header metadata', async () => {
  let createCalls = 0;
  await withMocks(
    [
      [BotConfig, 'findOne', () => configFindChain(null)],
      [WebhookEvent, 'create', async () => { createCalls += 1; return {}; }],
    ],
    async () => {
      await expectHttpError(
        receiveDropanasEvent({ token: TOKEN_A, body: { event: 'order.created' } }),
        404,
        'Webhook no encontrado'
      );
      assert.equal(createCalls, 0);
    }
  );

  let created = null;
  await withMocks(
    [
      [BotConfig, 'findOne', () => configFindChain({ ownerId: OWNER_B })],
      [WebhookEvent, 'create', async (doc) => {
        created = doc;
        return { ...doc, _id: 'evento-2' };
      }],
    ],
    async () => {
      const result = await receiveDropanasEvent({
        token: TOKEN_B,
        body: null,
        headers: {
          'x-event-type': 'product.stock_changed',
          'x-webhook-id': 'wh-9',
        },
      });

      assert.equal(result.event, 'product.stock_changed');
      assert.equal(created.ownerId, OWNER_B);
      assert.equal(created.event, 'product.stock_changed');
      assert.equal(created.eventId, 'wh-9');
      assert.deepEqual(created.payload, {});
    }
  );

  // A top-level `id` is a resource id, never an event/delivery id.
  await withMocks(
    [
      [BotConfig, 'findOne', () => configFindChain({ ownerId: OWNER_A })],
      [WebhookEvent, 'create', async (doc) => {
        created = doc;
        return { ...doc, _id: 'evento-3' };
      }],
    ],
    async () => {
      await receiveDropanasEvent({
        token: TOKEN_A,
        body: { event: 'order.status_changed', id: 'orden-1', data: { id: 'orden-1' } },
      });
      assert.equal(created.eventId, '');
      assert.equal(created.event, 'order.status_changed');
    }
  );
  // Nested event objects are ignored: event comes from the header or "desconocido".
  await withMocks(
    [
      [BotConfig, 'findOne', () => configFindChain({ ownerId: OWNER_A })],
      [WebhookEvent, 'create', async (doc) => {
        created = doc;
        return { ...doc, _id: 'evento-4' };
      }],
    ],
    async () => {
      const result = await receiveDropanasEvent({
        token: TOKEN_A,
        body: { event: { name: 'order.created' } },
        headers: { 'x-event-type': 'incident.created' },
      });
      assert.equal(result.event, 'incident.created');
      assert.equal(created.event, 'incident.created');
    }
  );
});

test('integrations: receiveDropanasEvent treats a duplicate event id as idempotent success', async () => {
  let createCalls = 0;
  await withMocks(
    [
      [BotConfig, 'findOne', () => configFindChain({ ownerId: OWNER_A })],
      [WebhookEvent, 'create', async () => {
        createCalls += 1;
        if (createCalls === 1) {
          const duplicate = new Error('E11000 duplicate key');
          duplicate.code = 11000;
          throw duplicate;
        }
        throw new Error('Fallo inesperado de base de datos');
      }],
    ],
    async () => {
      const result = await receiveDropanasEvent({
        token: TOKEN_A,
        body: { event: 'order.delivered', event_id: 'evt-dup' },
      });
      assert.deepEqual(result, {
        received: true,
        duplicate: true,
        eventId: '',
        event: 'order.delivered',
      });

      // Without an explicit event id, a unique-index error is a real failure.
      await assert.rejects(
        receiveDropanasEvent({
          token: TOKEN_A,
          body: { event: 'order.delivered', id: 'orden-1' },
        }),
        /Fallo inesperado/
      );
      assert.equal(createCalls, 2);
    }
  );
});

test('integrations: Drop Panas HMAC-SHA256 signatures match the documented algorithm', () => {
  const secret = 'whsec_dropanas_de_prueba_123456';
  const rawBody = Buffer.from(
    JSON.stringify({ evento: 'order.created', datos: { orden_id: 12345 } }),
    'utf8'
  );
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');

  assert.equal(signDropanasPayload(rawBody, secret), expected);
  assert.equal(signDropanasPayload(rawBody.toString('utf8'), secret), expected);
  assert.equal(
    verifyDropanasSignature({ rawBody, signature: expected, secret }),
    true
  );
  assert.equal(
    verifyDropanasSignature({ rawBody, signature: expected.toUpperCase(), secret }),
    true
  );
  assert.equal(
    verifyDropanasSignature({ rawBody, signature: `${expected}00`, secret }),
    false
  );
  assert.equal(
    verifyDropanasSignature({ rawBody, signature: '0'.repeat(64), secret }),
    false
  );
  assert.equal(
    verifyDropanasSignature({ rawBody: Buffer.from('{}'), signature: expected, secret }),
    false
  );
  assert.equal(verifyDropanasSignature({ rawBody, signature: expected, secret: '' }), false);
  assert.equal(verifyDropanasSignature({ rawBody, signature: '', secret }), false);
  assert.equal(verifyDropanasSignature({ signature: expected, secret }), false);
});

test('integrations: setDropanasWebhookSecret stores the secret without returning it', async () => {
  let saved = null;
  await withMocks(
    [
      [BotConfig, 'findOneAndUpdate', async (filter, update, options) => {
        saved = { filter, update, options };
        return { ownerId: OWNER_A, ...update.$set };
      }],
    ],
    async () => {
      const secret = '  whsec_secreto_dropanas_123456  ';
      const result = await setDropanasWebhookSecret({ ownerId: OWNER_A, secret });
      assert.deepEqual(result, { configured: true });
      assert.equal(JSON.stringify(result).includes('whsec'), false);
      assert.equal(saved.filter.ownerId, OWNER_A);
      assert.equal(saved.update.$set.dropanasWebhookSecret, 'whsec_secreto_dropanas_123456');
      assert.equal(saved.update.$setOnInsert.ownerId, OWNER_A);
      assert.equal(saved.options.upsert, true);

      await expectHttpError(
        setDropanasWebhookSecret({ ownerId: OWNER_A, secret: 'corto' }),
        422,
        'secreto del webhook'
      );
      await expectHttpError(
        setDropanasWebhookSecret({ ownerId: OWNER_A, secret: 'x'.repeat(513) }),
        422,
        'secreto del webhook'
      );
      await expectHttpError(
        setDropanasWebhookSecret({ ownerId: OWNER_A, secret: { $ne: '' } }),
        422,
        'secreto del webhook'
      );
      await expectHttpError(setDropanasWebhookSecret({ ownerId: '', secret: 'whsec_12345678' }), 400, 'ownerId');
    }
  );
});

test('integrations: isDropanasWebhookSecretConfigured checks the tenant secret', async () => {
  const filters = [];
  await withMocks(
    [
      [BotConfig, 'exists', async (filter) => {
        filters.push(filter);
        return filter.ownerId === OWNER_A ? { _id: 'cfg-1' } : null;
      }],
    ],
    async () => {
      assert.equal(await isDropanasWebhookSecretConfigured({ ownerId: OWNER_A }), true);
      assert.equal(await isDropanasWebhookSecretConfigured({ ownerId: OWNER_B }), false);
      assert.deepEqual(filters[0], {
        ownerId: OWNER_A,
        dropanasWebhookSecret: { $gt: '' },
      });
      await expectHttpError(isDropanasWebhookSecretConfigured({ ownerId: '' }), 400, 'ownerId');
    }
  );
});

test('integrations: receiveDropanasEvent validates X-DroPanas-Signature when a secret is configured', async () => {
  const secret = 'whsec_dropanas_secreto_real';
  const body = {
    evento: 'order.status_changed',
    timestamp: '2026-12-19T15:30:00-04:00',
    sandbox: true,
    cuenta: { id: 321, nombre: 'Tienda Ana' },
    datos: {
      orden_id: 12345,
      status_anterior: 'En preparacion',
      status_nuevo: 'En camino',
    },
  };
  const rawBody = Buffer.from(JSON.stringify(body), 'utf8');
  const signature = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const headers = {
    'X-DroPanas-Signature': signature,
    'X-DroPanas-Timestamp': '1797713400',
    'X-DroPanas-Event': 'order.status_changed',
    'X-DroPanas-Delivery': 'dlv-abc-123',
    'X-DroPanas-Account': '321',
  };

  let created = null;
  let createCalls = 0;
  await withMocks(
    [
      [BotConfig, 'findOne', () =>
        configFindChain({ ownerId: OWNER_A, dropanasWebhookSecret: secret })
      ],
      [WebhookEvent, 'create', async (doc) => {
        createCalls += 1;
        created = doc;
        return { ...doc, _id: 'evento-firmado' };
      }],
    ],
    async () => {
      const result = await receiveDropanasEvent({
        token: TOKEN_A,
        body,
        rawBody,
        headers,
      });
      assert.equal(result.received, true);
      assert.equal(result.event, 'order.status_changed');
      assert.equal(created.ownerId, OWNER_A);
      assert.equal(created.event, 'order.status_changed');
      assert.equal(created.eventId, 'dlv-abc-123');
      assert.equal(created.accountId, '321');
      assert.equal(created.signatureStatus, 'validada');
      assert.deepEqual(created.payload, body);

      // Wrong signature, missing signature or tampered body are rejected with 401.
      const invalid = [
        { rawBody, headers: { ...headers, 'X-DroPanas-Signature': 'f'.repeat(64) } },
        { rawBody, headers: { ...headers, 'X-DroPanas-Signature': '' } },
        { rawBody: Buffer.from('{"evento":"order.created"}'), headers },
        { rawBody: undefined, headers },
      ];
      for (const payload of invalid) {
        await expectHttpError(
          receiveDropanasEvent({ token: TOKEN_A, body, ...payload }),
          401,
          'Firma del webhook no válida'
        );
      }
      assert.equal(createCalls, 1);
    }
  );
});

test('integrations: receiveDropanasEvent reads evento, delivery, account and timestamp from the documented format', async () => {
  const secret = 'whsec_otro_secreto_123456';
  const body = {
    evento: 'order.created',
    timestamp: '2026-12-19T10:30:00-04:00',
    sandbox: false,
    cuenta: { id: 77, nombre: 'Tienda Ana' },
    datos: {
      orden_id: 555,
      tracking_number: 'DP555',
      cliente: { nombre: 'Juan', telefono: '04125555555' },
      productos_count: 2,
    },
  };
  const rawBody = Buffer.from(JSON.stringify(body), 'utf8');
  const signature = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');

  let created = null;
  await withMocks(
    [
      [BotConfig, 'findOne', () =>
        configFindChain({ ownerId: OWNER_A, dropanasWebhookSecret: secret })
      ],
      [WebhookEvent, 'create', async (doc) => {
        created = doc;
        return { ...doc, _id: 'evento-doc' };
      }],
    ],
    async () => {
      // Only the signature header is sent: evento, cuenta.id and datos come from the body.
      const result = await receiveDropanasEvent({
        token: TOKEN_A,
        body,
        rawBody,
        headers: { 'x-dropanas-signature': signature },
      });
      assert.equal(result.event, 'order.created');
      assert.equal(created.event, 'order.created');
      assert.equal(created.eventId, '');
      assert.equal(created.accountId, '77');
      assert.equal(created.signatureStatus, 'validada');
      assert.equal(created.payload.datos.orden_id, 555);

      // A delivery header takes precedence for deduplication.
      await receiveDropanasEvent({
        token: TOKEN_A,
        body,
        rawBody,
        headers: {
          'x-dropanas-signature': signature,
          'x-dropanas-delivery': 'dlv-999',
        },
      });
      assert.equal(created.eventId, 'dlv-999');
    }
  );
});

test('integrations: listDropanasEvents scopes by tenant, sorts newest first and caps the limit', async () => {
  const calls = [];
  const events = [{ _id: 'evento-1', event: 'order.created' }];
  const makeQuery = (limit) => ({
    sort(value) { calls.push(['sort', value]); return this; },
    limit(value) { calls.push(['limit', value]); return { lean: async () => events }; },
  });

  await withMocks(
    [
      [WebhookEvent, 'find', (filter) => {
        calls.push(['find', filter]);
        return makeQuery();
      }],
    ],
    async () => {
      const result = await listDropanasEvents({ ownerId: OWNER_A });
      assert.deepEqual(result, events);
      assert.deepEqual(calls[0], ['find', { ownerId: OWNER_A, provider: 'dropanas' }]);
      assert.ok(calls.some(([name, value]) => name === 'sort' && value.createdAt === -1));
      assert.ok(calls.some(([name, value]) => name === 'limit' && value === 50));

      calls.length = 0;
      await listDropanasEvents({ ownerId: OWNER_A, limit: '500' });
      assert.ok(calls.some(([name, value]) => name === 'limit' && value === 100));

      calls.length = 0;
      await listDropanasEvents({ ownerId: OWNER_A, limit: '-5' });
      assert.ok(calls.some(([name, value]) => name === 'limit' && value === 1));

      calls.length = 0;
      await expectHttpError(listDropanasEvents({ ownerId: '' }), 400, 'ownerId');
      assert.equal(calls.length, 0);
    }
  );
});
