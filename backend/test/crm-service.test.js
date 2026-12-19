import test from 'node:test';
import assert from 'node:assert/strict';
import Customer from '../src/models/Customer.js';
import Order from '../src/models/Order.js';
import * as crmService from '../src/services/crmService.js';

const OWNER_A = 'a'.repeat(24);
const OWNER_B = 'b'.repeat(24);
const CUSTOMER_ID = 'c'.repeat(24);
const ORDER_ID = 'd'.repeat(24);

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

const queryChain = (result) => {
  const chain = {
    sort() { return chain; },
    skip() { return chain; },
    limit() { return chain; },
    select() { return chain; },
    lean: async () => result,
  };
  return chain;
};

test('CRM: createCustomer normalizes fields and scopes the duplicate check to the tenant', async () => {
  let findFilter = null;
  let createdDoc = null;

  await withMocks(
    [
      [Customer, 'findOne', async (filter) => { findFilter = filter; return null; }],
      [Customer, 'create', async (doc) => { createdDoc = doc; return { ...doc, _id: CUSTOMER_ID }; }],
    ],
    async () => {
      const customer = await crmService.createCustomer({
        ownerId: OWNER_A,
        input: {
          name: '  Ana Pérez ',
          phone: '+58 0414-1234567',
          email: 'ANA@Example.com',
          docType: 'Cédula',
          docId: 'V-123',
          tags: ['vip', 'VIP', 'zulia'],
          channels: [{ platform: 'whatsapp', userId: '584141234567' }],
        },
      });

      assert.equal(customer.ownerId, OWNER_A);
      assert.equal(customer.name, 'Ana Pérez');
      assert.equal(customer.phone, '584141234567');
      assert.equal(customer.email, 'ana@example.com');
      assert.equal(customer.docType, 'cedula');
      assert.deepEqual(customer.tags, ['vip', 'zulia']);
      assert.deepEqual(customer.channels, [
        { platform: 'whatsapp', userId: '584141234567', username: '' },
      ]);
      assert.equal(customer.source, 'manual');
      assert.equal(customer.createdBy, 'human');
      assert.equal(customer.timeline.length, 1);
      assert.equal(customer.timeline[0].type, 'sistema');
      assert.ok(createdDoc);

      assert.equal(findFilter.ownerId, OWNER_A);
      assert.ok(findFilter.$or.some((clause) => clause.phone === '584141234567'));
      assert.ok(findFilter.$or.some((clause) => clause.email === 'ana@example.com'));
    }
  );
});

test('CRM: createCustomer validates input before touching the database', async () => {
  const forbidden = async () => {
    throw new Error('La base de datos no debería consultarse para un payload inválido.');
  };

  await withMocks(
    [
      [Customer, 'findOne', forbidden],
      [Customer, 'create', forbidden],
    ],
    async () => {
      await expectHttpError(crmService.createCustomer({ ownerId: OWNER_A, input: { phone: '04141234567' } }), 422, 'nombre');
      await expectHttpError(crmService.createCustomer({ ownerId: OWNER_A, input: { name: 'Ana', phone: '12' } }), 422, 'teléfono');
      await expectHttpError(crmService.createCustomer({ ownerId: OWNER_A, input: { name: 'Ana', email: 'malo' } }), 422, 'correo');
      await expectHttpError(crmService.createCustomer({ ownerId: OWNER_A, input: { name: 'Ana', leadStage: 'inventado' } }), 422, 'Etapa inválida');
      await expectHttpError(crmService.createCustomer({ ownerId: OWNER_A, input: { name: 'Ana', docType: 'licencia' } }), 422, 'Tipo de documento inválido');
      await expectHttpError(crmService.createCustomer({ ownerId: '', input: { name: 'Ana' } }), 400, 'ownerId');
    }
  );
});

test('CRM: duplicate phone/email returns 409 and race conditions on create are mapped to 409', async () => {
  await withMocks(
    [
      [Customer, 'findOne', async () => ({ phone: '584141234567', email: '' })],
      [Customer, 'create', async () => { throw new Error('No debería crear un duplicado.'); }],
    ],
    async () => {
      await expectHttpError(
        crmService.createCustomer({ ownerId: OWNER_A, input: { name: 'Otra', phone: '0414-1234567' } }),
        409,
        'Ya existe un cliente con ese teléfono'
      );
    }
  );

  await withMocks(
    [
      [Customer, 'findOne', async () => null],
      [Customer, 'create', async () => {
        const error = new Error('E11000 duplicate key');
        error.code = 11000;
        throw error;
      }],
    ],
    async () => {
      await expectHttpError(
        crmService.createCustomer({ ownerId: OWNER_A, input: { name: 'Ana', email: 'ana@example.com' } }),
        409,
        'Ya existe un cliente'
      );
    }
  );
});

test('CRM: updateCustomer records stage changes in the timeline and keeps channels merged', async () => {
  let saves = 0;
  let lookupFilter = null;
  const customer = {
    _id: CUSTOMER_ID,
    ownerId: OWNER_A,
    name: 'Ana',
    leadStage: 'nuevo',
    phone: '584141234567',
    email: '',
    channels: [{ platform: 'whatsapp', userId: '584141234567', username: 'Ana' }],
    timeline: [],
    save: async () => {
      saves += 1;
      lookupFilter = lookupFilter || null;
    },
  };

  await withMocks(
    [
      [Customer, 'findOne', async (filter) => {
        lookupFilter = { ...filter };
        return filter.ownerId === OWNER_A ? customer : null;
      }],
    ],
    async () => {
      const updated = await crmService.updateCustomer({
        ownerId: OWNER_A,
        customerId: CUSTOMER_ID,
        updates: {
          leadStage: 'contactado',
          tags: ['vip'],
          channels: [{ platform: 'instagram', userId: 'ana_ig', username: 'ana' }],
        },
      });

      assert.equal(updated.leadStage, 'contactado');
      assert.deepEqual(updated.tags, ['vip']);
      assert.deepEqual(updated.channels, [
        { platform: 'whatsapp', userId: '584141234567', username: 'Ana' },
        { platform: 'instagram', userId: 'ana_ig', username: 'ana' },
      ]);
      assert.equal(updated.timeline.length, 1);
      assert.equal(updated.timeline[0].type, 'etapa');
      assert.match(updated.timeline[0].text, /nuevo.*contactado/);
      assert.equal(saves, 1);
      assert.deepEqual(lookupFilter, { _id: CUSTOMER_ID, ownerId: OWNER_A });

      // Another tenant cannot fetch or modify this customer.
      await expectHttpError(
        crmService.updateCustomer({ ownerId: OWNER_B, customerId: CUSTOMER_ID, updates: { name: 'Robada' } }),
        404,
        'Cliente no encontrado'
      );
      assert.equal(customer.name, 'Ana');
    }
  );
});

test('CRM: updateCustomer rejects a phone that already belongs to another customer', async () => {
  let calls = 0;
  const customer = {
    _id: CUSTOMER_ID,
    ownerId: OWNER_A,
    name: 'Ana',
    leadStage: 'nuevo',
    phone: '584141234567',
    email: '',
    channels: [],
    timeline: [],
    save: async () => { throw new Error('No debería guardar un duplicado.'); },
  };

  await withMocks(
    [
      [Customer, 'findOne', async (filter) => {
        calls += 1;
        if (calls === 1) {
          assert.deepEqual(filter, { _id: CUSTOMER_ID, ownerId: OWNER_A });
          return customer;
        }
        assert.equal(filter.ownerId, OWNER_A);
        assert.deepEqual(filter._id, { $ne: CUSTOMER_ID });
        return calls === 2 ? { phone: '584149999999', email: '' } : null;
      }],
    ],
    async () => {
      await expectHttpError(
        crmService.updateCustomer({
          ownerId: OWNER_A,
          customerId: CUSTOMER_ID,
          updates: { phone: '+58 414-9999999' },
        }),
        409,
        'Ya existe un cliente con ese teléfono'
      );
      assert.equal(customer.phone, '584141234567');
    }
  );
});

test('CRM: notes require text and invalid customer ids return 404 without querying', async () => {
  let pushes = 0;
  let saves = 0;
  const customer = {
    _id: CUSTOMER_ID,
    ownerId: OWNER_A,
    timeline: [],
    push: null,
    save: async () => { saves += 1; },
  };

  await withMocks(
    [
      [Customer, 'findOne', async () => customer],
    ],
    async () => {
      await expectHttpError(
        crmService.addCustomerNote({ ownerId: OWNER_A, customerId: CUSTOMER_ID, text: '   ' }),
        422,
        'nota no puede estar vacía'
      );
      assert.equal(customer.timeline.length, 0);

      const updated = await crmService.addCustomerNote({
        ownerId: OWNER_A,
        customerId: CUSTOMER_ID,
        text: 'Prefiere entregas en la tarde.',
        by: 'bot',
      });
      pushes = updated.timeline.length;
      assert.equal(pushes, 1);
      assert.equal(updated.timeline[0].type, 'nota');
      assert.equal(updated.timeline[0].by, 'bot');
      assert.equal(saves, 1);

      await expectHttpError(
        crmService.addCustomerNote({ ownerId: OWNER_A, customerId: 'no-es-id', text: 'Hola' }),
        404,
        'Cliente no encontrado'
      );
    }
  );
});

test('CRM: deleteCustomer blocks customers with orders and deletes the rest', async () => {
  let deleteCalls = 0;
  const customer = {
    _id: CUSTOMER_ID,
    ownerId: OWNER_A,
    deleteOne: async () => { deleteCalls += 1; },
  };

  let countFilter = null;
  await withMocks(
    [
      [Customer, 'findOne', async () => customer],
      [Order, 'countDocuments', async (filter) => {
        countFilter = filter;
        return 1;
      }],
    ],
    async () => {
      await expectHttpError(
        crmService.deleteCustomer({ ownerId: OWNER_A, customerId: CUSTOMER_ID }),
        409,
        'No se puede eliminar un cliente con pedidos'
      );
      assert.deepEqual(countFilter, { ownerId: OWNER_A, customerId: CUSTOMER_ID });
      assert.equal(deleteCalls, 0);
    }
  );

  await withMocks(
    [
      [Customer, 'findOne', async () => customer],
      [Order, 'countDocuments', async () => 0],
    ],
    async () => {
      const result = await crmService.deleteCustomer({ ownerId: OWNER_A, customerId: CUSTOMER_ID });
      assert.deepEqual(result, { deleted: true });
      assert.equal(deleteCalls, 1);
    }
  );
});

test('CRM: upsertCustomer reuses the customer matched by phone and merges channels/tags', async () => {
  let saves = 0;
  let findFilter = null;
  const existing = {
    _id: CUSTOMER_ID,
    ownerId: OWNER_A,
    name: 'Viejo',
    phone: '584141234567',
    email: '',
    channels: [{ platform: 'whatsapp', userId: '584141234567', username: 'Ana' }],
    tags: ['base'],
    timeline: [],
    leadStage: 'nuevo',
    save: async () => { saves += 1; },
  };

  await withMocks(
    [
      [Customer, 'findOne', async (filter) => { findFilter = filter; return existing; }],
      [Customer, 'create', async () => { throw new Error('No debería crear un cliente nuevo.'); }],
    ],
    async () => {
      const result = await crmService.upsertCustomer({
        ownerId: OWNER_A,
        input: {
          name: 'Ana',
          phone: '0414-1234567',
          tags: ['vip'],
          leadStage: 'contactado',
        },
        channel: { platform: 'instagram', userId: 'ana_ig', username: 'ana' },
        actor: 'bot',
        timelineEvent: { type: 'mensaje', text: 'Hola, quiero info' },
      });

      assert.equal(result._id, CUSTOMER_ID);
      assert.equal(existing.name, 'Ana');
      assert.equal(existing.leadStage, 'contactado');
      assert.deepEqual(existing.tags, ['base', 'vip']);
      assert.deepEqual(existing.channels, [
        { platform: 'whatsapp', userId: '584141234567', username: 'Ana' },
        { platform: 'instagram', userId: 'ana_ig', username: 'ana' },
      ]);
      assert.equal(existing.timeline.length, 1);
      assert.equal(existing.timeline[0].type, 'mensaje');
      assert.equal(existing.timeline[0].by, 'bot');
      assert.equal(saves, 1);

      assert.equal(findFilter.ownerId, OWNER_A);
      const phoneClause = findFilter.$or.find((clause) => clause.phone);
      assert.equal(phoneClause.phone, '584141234567');
      assert.ok(
        findFilter.$or.some(
          (clause) =>
            clause.channels?.$elemMatch?.platform === 'instagram' &&
            clause.channels?.$elemMatch?.userId === 'ana_ig'
        )
      );
    }
  );
});

test('CRM: upsertCustomer creates a tenant-scoped customer for a new channel identity', async () => {
  let createdDoc = null;

  await withMocks(
    [
      [Customer, 'findOne', async () => null],
      [Customer, 'create', async (doc) => { createdDoc = doc; return { ...doc, _id: CUSTOMER_ID }; }],
    ],
    async () => {
      const result = await crmService.upsertCustomer({
        ownerId: OWNER_A,
        input: {},
        channel: { platform: 'instagram', userId: 'ig-1', username: 'ana_ig' },
        actor: 'bot',
      });

      assert.equal(result.ownerId, OWNER_A);
      assert.ok(createdDoc);
      assert.equal(createdDoc.name, 'ana_ig');
      assert.equal(createdDoc.phone, '');
      assert.equal(createdDoc.source, 'instagram');
      assert.equal(createdDoc.createdBy, 'bot');
      assert.equal(createdDoc.leadStage, 'nuevo');
      assert.deepEqual(createdDoc.channels, [
        { platform: 'instagram', userId: 'ig-1', username: 'ana_ig' },
      ]);
      assert.equal(createdDoc.timeline[0].text, 'Cliente creado automáticamente.');

      // Invalid data is rejected before any query.
      await expectHttpError(
        crmService.upsertCustomer({ ownerId: OWNER_A, input: { phone: '12' } }),
        422,
        'teléfono'
      );
      await expectHttpError(
        crmService.upsertCustomer({ ownerId: OWNER_A, input: { leadStage: 'raro' } }),
        422,
        'Etapa de cliente inválida'
      );
    }
  );
});

test('CRM: getCrmStats aggregates tenant-only stage counters and conversion', async () => {
  const countsByStage = {
    nuevo: 4,
    contactado: 3,
    calificado: 2,
    propuesta: 1,
    negociacion: 1,
    ganado: 2,
    perdido: 1,
  };

  await withMocks(
    [
      [Customer, 'countDocuments', async (filter) => {
        assert.equal(filter.ownerId, OWNER_A);
        return countsByStage[filter.leadStage];
      }],
    ],
    async () => {
      const stats = await crmService.getCrmStats({ ownerId: OWNER_A });
      assert.equal(stats.total, 14);
      assert.equal(stats.won, 2);
      assert.deepEqual(stats.byStage, countsByStage);
      assert.equal(stats.conversionRate, 14.29);
    }
  );

  await expectHttpError(crmService.getCrmStats({ ownerId: '' }), 400, 'ownerId');
});

test('CRM: listCustomers scopes by tenant, escapes search input and paginates', async () => {
  let capturedFilter = null;

  await withMocks(
    [
      [Customer, 'find', (filter) => {
        capturedFilter = filter;
        return queryChain([{ _id: CUSTOMER_ID, name: 'Ana' }]);
      }],
      [Customer, 'countDocuments', async (filter) => {
        assert.equal(filter.ownerId, OWNER_A);
        return 1;
      }],
    ],
    async () => {
      const result = await crmService.listCustomers({
        ownerId: OWNER_A,
        search: 'a.*b',
        leadStage: 'new',
        channel: 'WhatsApp',
        tag: 'vip',
        page: '2',
        limit: '10',
      });

      assert.equal(capturedFilter.ownerId, OWNER_A);
      assert.equal(capturedFilter.leadStage, 'nuevo');
      assert.equal(capturedFilter['channels.platform'], 'whatsapp');
      assert.equal(capturedFilter.tags, 'vip');
      const nameRx = capturedFilter.$or.find((clause) => clause.name).name;
      assert.equal(nameRx.test('a.*b'), true);
      assert.equal(nameRx.test('axxb'), false);
      assert.deepEqual(result.pagination, { page: 2, limit: 10, total: 1, pages: 1 });
      assert.equal(result.data.length, 1);

      // Limit is capped at 100 and page can't be lower than 1.
      const clamped = await crmService.listCustomers({ ownerId: OWNER_A, page: '-4', limit: '5000' });
      assert.equal(clamped.pagination.page, 1);
      assert.equal(clamped.pagination.limit, 100);

      await expectHttpError(
        crmService.listCustomers({ ownerId: OWNER_A, leadStage: 'inventado' }),
        422,
        'Etapa inválida'
      );
    }
  );
});

test('CRM: recomputeCustomerStats ignores cancelled/returned orders and keeps latest order date', async () => {
  let statsUpdate = null;

  await withMocks(
    [
      [Order, 'find', (filter) => {
        assert.equal(filter.ownerId, OWNER_A);
        assert.equal(filter.customerId, CUSTOMER_ID);
        assert.deepEqual(filter.status, { $nin: ['cancelado', 'devuelto'] });
        return queryChain([
          { total: 10.1, createdAt: new Date('2026-12-01T10:00:00Z') },
          { total: 20.2, createdAt: new Date('2026-12-05T10:00:00Z') },
          { total: 5, createdAt: new Date('2026-11-20T10:00:00Z') },
        ]);
      }],
      [Customer, 'updateOne', async (filter, update) => {
        statsUpdate = { filter, update };
        return { acknowledged: true };
      }],
    ],
    async () => {
      const stats = await crmService.recomputeCustomerStats({ ownerId: OWNER_A, customerId: CUSTOMER_ID });
      assert.equal(stats.ordersCount, 3);
      assert.equal(stats.totalSpent, 35.3);
      assert.equal(stats.lastOrderAt.toISOString(), '2026-12-05T10:00:00.000Z');
      assert.deepEqual(statsUpdate.filter, { _id: CUSTOMER_ID, ownerId: OWNER_A });
      assert.deepEqual(statsUpdate.update.$set, stats);

      // Invalid ids are ignored instead of throwing CastError.
      assert.equal(await crmService.recomputeCustomerStats({ ownerId: OWNER_A, customerId: 'abc' }), null);
      assert.equal(await crmService.recomputeCustomerStats({ ownerId: '', customerId: CUSTOMER_ID }), null);
    }
  );
});

test('CRM: getCustomerOrders enforces tenant in the customer lookup', async () => {
  const orderFindFilters = [];

  await withMocks(
    [
      [Customer, 'findOne', async (filter) => (filter.ownerId === OWNER_A ? { _id: CUSTOMER_ID } : null)],
      [Order, 'find', (filter) => {
        orderFindFilters.push(filter);
        return queryChain([{ _id: ORDER_ID, orderNumber: 'PED-000001' }]);
      }],
    ],
    async () => {
      const orders = await crmService.getCustomerOrders({ ownerId: OWNER_A, customerId: CUSTOMER_ID, limit: 5 });
      assert.equal(orders.length, 1);
      assert.deepEqual(orderFindFilters[0], { ownerId: OWNER_A, customerId: CUSTOMER_ID });

      await expectHttpError(
        crmService.getCustomerOrders({ ownerId: OWNER_B, customerId: CUSTOMER_ID }),
        404,
        'Cliente no encontrado'
      );
      assert.equal(orderFindFilters.length, 1);
    }
  );
});
