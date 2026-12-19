import test from 'node:test';
import assert from 'node:assert/strict';
import Customer from '../src/models/Customer.js';
import Order from '../src/models/Order.js';
import Product from '../src/models/Product.js';
import DeliveryZone from '../src/models/DeliveryZone.js';
import Counter from '../src/models/Counter.js';
import * as orderService from '../src/services/orderService.js';

const OWNER_A = 'a'.repeat(24);
const OWNER_B = 'b'.repeat(24);
const CUSTOMER_ID = 'c'.repeat(24);
const ORDER_ID = 'd'.repeat(24);
const ZONE_ID = 'e'.repeat(24);
const PRODUCT_ID = 'f'.repeat(24);
const OTHER_PRODUCT_ID = '1'.repeat(24);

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

const makeProduct = (overrides = {}) => ({
  _id: PRODUCT_ID,
  ownerId: OWNER_A,
  name: 'Franela',
  price: 10,
  currency: 'USD',
  isActive: true,
  ...overrides,
});

const makeZone = (overrides = {}) => ({
  _id: ZONE_ID,
  ownerId: OWNER_A,
  name: 'Maracaibo',
  slug: 'maracaibo',
  type: 'local',
  fee: 2,
  currency: 'USD',
  freeFromAmount: 50,
  etaMinDays: 0,
  etaMaxDays: 1,
  needsConfig: false,
  active: true,
  ...overrides,
});

const baseInput = (overrides = {}) => ({
  customer: { name: 'Ana Pérez', phone: '+58 0414-1234567' },
  items: [{ productId: PRODUCT_ID, quantity: 1 }],
  zoneId: ZONE_ID,
  ...overrides,
});

const setupOrderMocks = ({
  product = makeProduct(),
  zone = makeZone(),
  existingCustomer = null,
  existingOrder = null,
  statsOrders = [],
  nextSeq = 7,
} = {}) => {
  const state = {
    productFilters: [],
    zoneFilters: [],
    customerFindFilters: [],
    customerCreates: [],
    counterCalls: [],
    orderDocs: [],
    customerUpdates: [],
    orderFindFilters: [],
    orderFindOneFilters: [],
  };

  const patches = [
    [Product, 'findOne', async (filter) => { state.productFilters.push(filter); return product; }],
    [DeliveryZone, 'findOne', async (filter) => { state.zoneFilters.push(filter); return zone; }],
    [DeliveryZone, 'bulkWrite', async () => ({})],
    [DeliveryZone, 'find', () => queryChain([])],
    [Order, 'findOne', async (filter) => {
      state.orderFindOneFilters.push(filter);
      return filter.idempotencyKey ? existingOrder : null;
    }],
    [Counter, 'findOneAndUpdate', async (filter, update) => {
      state.counterCalls.push({ filter, update });
      return { seq: nextSeq };
    }],
    [Customer, 'findOne', async (filter) => {
      state.customerFindFilters.push(filter);
      return existingCustomer;
    }],
    [Customer, 'create', async (doc) => {
      state.customerCreates.push(doc);
      return { ...doc, _id: CUSTOMER_ID, save: async () => {} };
    }],
    [Customer, 'updateOne', async (filter, update) => {
      state.customerUpdates.push({ filter, update });
      return { acknowledged: true };
    }],
    [Order, 'create', async (doc) => {
      state.orderDocs.push(doc);
      return { ...doc, _id: ORDER_ID, save: async () => {} };
    }],
    [Order, 'find', (filter) => {
      state.orderFindFilters.push(filter);
      return queryChain(statsOrders);
    }],
  ];

  return { state, patches };
};

// ─── resolveOrderItems ───────────────────────────────────────────────────────

test('orders: resolveOrderItems uses catalog price for the tenant and ignores client price', async () => {
  let productFilter = null;

  await withMocks(
    [
      [Product, 'findOne', async (filter) => {
        productFilter = filter;
        return makeProduct({ price: 12.5 });
      }],
    ],
    async () => {
      const result = await orderService.resolveOrderItems({
        ownerId: OWNER_A,
        items: [{ productId: PRODUCT_ID, quantity: 3, unitPrice: 0.01, notes: ' Talla M ' }],
      });

      assert.deepEqual(productFilter, { _id: PRODUCT_ID, ownerId: OWNER_A, isActive: true });
      assert.equal(result.currency, 'USD');
      assert.deepEqual(result.items, [
        {
          productId: PRODUCT_ID,
          name: 'Franela',
          quantity: 3,
          unitPrice: 12.5,
          currency: 'USD',
          lineTotal: 37.5,
          customItem: false,
          notes: 'Talla M',
        },
      ]);
    }
  );
});

test('orders: resolveOrderItems rejects invalid item structures, quantities and ids', async () => {
  const forbidden = async () => {
    throw new Error('No debería consultar el catálogo con ítems inválidos.');
  };

  await withMocks([[Product, 'findOne', forbidden]], async () => {
    const ownerId = OWNER_A;
    await expectHttpError(orderService.resolveOrderItems({ ownerId, items: [] }), 422, 'al menos un producto');
    await expectHttpError(orderService.resolveOrderItems({ ownerId, items: 'x' }), 422, 'al menos un producto');
    await expectHttpError(
      orderService.resolveOrderItems({
        ownerId,
        items: Array.from({ length: 101 }, () => ({ productId: PRODUCT_ID, quantity: 1 })),
      }),
      422,
      'más de 100 ítems'
    );
    await expectHttpError(
      orderService.resolveOrderItems({ ownerId, items: [null] }),
      422,
      'debe ser un objeto'
    );
    await expectHttpError(
      orderService.resolveOrderItems({ ownerId, items: [{ productId: PRODUCT_ID, quantity: 0 }] }),
      422,
      'cantidad entera mayor a 0'
    );
    await expectHttpError(
      orderService.resolveOrderItems({ ownerId, items: [{ productId: PRODUCT_ID, quantity: 1.5 }] }),
      422,
      'cantidad entera mayor a 0'
    );
    await expectHttpError(
      orderService.resolveOrderItems({ ownerId, items: [{ productId: 'abc', quantity: 1 }] }),
      422,
      'identificador de producto no es válido'
    );
  });
});

test('orders: resolveOrderItems rejects missing/inactive products and mixed currencies', async () => {
  await withMocks([[Product, 'findOne', async () => null]], async () => {
    await expectHttpError(
      orderService.resolveOrderItems({ ownerId: OWNER_A, items: [{ productId: PRODUCT_ID, quantity: 1 }] }),
      422,
      'no existe o está inactivo'
    );
  });

  await withMocks(
    [
      [Product, 'findOne', async (filter) => {
        if (filter._id === PRODUCT_ID) return makeProduct({ _id: PRODUCT_ID, currency: 'USD' });
        return makeProduct({ _id: OTHER_PRODUCT_ID, name: 'Pantalón', currency: 'EUR' });
      }],
    ],
    async () => {
      await expectHttpError(
        orderService.resolveOrderItems({
          ownerId: OWNER_A,
          items: [
            { productId: PRODUCT_ID, quantity: 1 },
            { productId: OTHER_PRODUCT_ID, quantity: 1 },
          ],
        }),
        422,
        'misma moneda (USD)'
      );
    }
  );
});

test('orders: custom free-price items are only allowed when explicitly flagged for humans', async () => {
  const forbidden = async () => {
    throw new Error('No debería consultar el catálogo para ítems libres.');
  };

  await withMocks([[Product, 'findOne', forbidden]], async () => {
    await expectHttpError(
      orderService.resolveOrderItems({
        ownerId: OWNER_A,
        items: [{ name: 'Diseño', quantity: 1, unitPrice: 5, customItem: true }],
      }),
      422,
      'productId del catálogo'
    );
    await expectHttpError(
      orderService.resolveOrderItems({
        ownerId: OWNER_A,
        allowCustomItems: true,
        items: [{ name: 'Diseño', quantity: 1, unitPrice: 5 }],
      }),
      422,
      'marcados como customItem'
    );

    const result = await orderService.resolveOrderItems({
      ownerId: OWNER_A,
      allowCustomItems: true,
      items: [
        {
          name: ' Diseño web ',
          quantity: 2,
          unitPrice: 5.25,
          customItem: true,
          notes: 'Entrega digital',
        },
      ],
    });
    assert.deepEqual(result, {
      currency: 'USD',
      items: [
        {
          productId: null,
          name: 'Diseño web',
          quantity: 2,
          unitPrice: 5.25,
          currency: 'USD',
          lineTotal: 10.5,
          customItem: true,
          notes: 'Entrega digital',
        },
      ],
    });

    await expectHttpError(
      orderService.resolveOrderItems({
        ownerId: OWNER_A,
        allowCustomItems: true,
        items: [{ name: 'X', quantity: 1, unitPrice: -1, customItem: true }],
      }),
      422,
      'precio unitario válido'
    );
    await expectHttpError(
      orderService.resolveOrderItems({
        ownerId: OWNER_A,
        allowCustomItems: true,
        items: [{ name: '   ', quantity: 1, unitPrice: 1, customItem: true }],
      }),
      422,
      'necesitan un nombre'
    );
    await expectHttpError(
      orderService.resolveOrderItems({
        ownerId: OWNER_A,
        allowCustomItems: true,
        items: [{ name: 'X', quantity: 1, unitPrice: 1, currency: 'US', customItem: true }],
      }),
      422,
      'moneda'
    );
  });
});

// ─── createOrder ─────────────────────────────────────────────────────────────

test('orders: createOrder computes totals server-side, upserts the customer and scopes everything to the tenant', async () => {
  const { state, patches } = setupOrderMocks();

  await withMocks(patches, async () => {
    const { order, created } = await orderService.createOrder({
      ownerId: OWNER_A,
      input: {
        customer: {
          name: 'Ana Pérez',
          phone: '+58 0414-1234567',
          email: 'ana@example.com',
          docType: 'Cédula',
          docId: 'V-1',
        },
        channel: 'whatsapp',
        channelUserId: '584141234567',
        items: [{ productId: PRODUCT_ID, quantity: 2, unitPrice: 0.01 }],
        zoneId: ZONE_ID,
        deliveryAddress: {
          state: 'Zulia',
          city: 'Maracaibo',
          sector: 'Bella Vista',
          reference: 'Casa azul',
        },
        paymentMethod: 'Pago Móvil',
        paymentStatus: 'contraentrega',
        notes: 'Llamar antes',
        idempotencyKey: 'pedido-chat-1',
      },
      createdBy: 'human',
    });

    assert.equal(created, true);
    assert.equal(order.orderNumber, 'PED-000007');
    assert.equal(state.orderDocs.length, 1);

    const doc = state.orderDocs[0];
    assert.equal(doc.ownerId, OWNER_A);
    assert.equal(doc.customerId, CUSTOMER_ID);
    assert.equal(doc.orderNumber, 'PED-000007');
    assert.equal(doc.subtotal, 20);
    assert.equal(doc.deliveryFee, 2);
    assert.equal(doc.total, 22);
    assert.equal(doc.currency, 'USD');
    assert.equal(doc.status, 'nuevo');
    assert.equal(doc.paymentStatus, 'contraentrega');
    assert.equal(doc.channel, 'whatsapp');
    assert.equal(doc.channelUserId, '584141234567');
    assert.equal(doc.deliveryType, 'local');
    assert.equal(doc.zoneName, 'Maracaibo');
    assert.equal(doc.items[0].unitPrice, 10);
    assert.equal(doc.items[0].lineTotal, 20);
    assert.match(doc.trackingToken, /^[a-f0-9]{36}$/);
    assert.deepEqual(doc.customer, {
      name: 'Ana Pérez',
      phone: '584141234567',
      email: 'ana@example.com',
      docType: 'cedula',
      docId: 'V-1',
    });
    assert.equal(doc.deliveryAddress.sector, 'Bella Vista');
    assert.equal(doc.deliveryAddress.city, 'Maracaibo');
    assert.equal(doc.shipment.status, 'pendiente');
    assert.equal(doc.shipment.mode, 'local');
    assert.equal(doc.idempotencyKey, 'pedido-chat-1');
    assert.equal(doc.statusHistory[0].status, 'nuevo');
    assert.equal(doc.createdBy, 'human');

    // Every query is scoped to the tenant.
    assert.deepEqual(state.productFilters[0], { _id: PRODUCT_ID, ownerId: OWNER_A, isActive: true });
    assert.deepEqual(state.zoneFilters[0], { ownerId: OWNER_A, active: true, _id: ZONE_ID });
    assert.deepEqual(state.counterCalls[0].filter, { ownerId: OWNER_A, key: 'order' });
    assert.deepEqual(state.counterCalls[0].update, { $inc: { seq: 1 } });

    // Customer created with normalized data and WhatsApp channel identity.
    const customerDoc = state.customerCreates[0];
    assert.equal(customerDoc.ownerId, OWNER_A);
    assert.equal(customerDoc.phone, '584141234567');
    assert.equal(customerDoc.source, 'whatsapp');
    assert.deepEqual(customerDoc.channels, [
      { platform: 'whatsapp', userId: '584141234567', username: 'Ana Pérez' },
    ]);

    // Customer timeline gets the order event and stats are recalculated.
    const timelineCall = state.customerUpdates.find((call) => call.update.$push);
    assert.ok(timelineCall);
    assert.equal(timelineCall.filter.ownerId, OWNER_A);
    assert.equal(timelineCall.filter._id, CUSTOMER_ID);
    assert.match(timelineCall.update.$push.timeline.$each[0].text, /PED-000007/);
    assert.equal(timelineCall.update.$push.timeline.$each[0].type, 'pedido');

    const statsCall = state.customerUpdates.find(
      (call) => call.update.$set && call.update.$set.ordersCount !== undefined
    );
    assert.ok(statsCall);
    assert.equal(statsCall.filter.ownerId, OWNER_A);
    assert.equal(statsCall.update.$set.ordersCount, 0);

    const statsQuery = state.orderFindFilters.find((filter) => filter.customerId === CUSTOMER_ID);
    assert.ok(statsQuery);
    assert.equal(statsQuery.ownerId, OWNER_A);
  });
});

test('orders: createOrder reuses an existing customer matched by normalized phone', async () => {
  let saves = 0;
  const existingCustomer = {
    _id: CUSTOMER_ID,
    ownerId: OWNER_A,
    name: 'Ana',
    phone: '584141234567',
    email: '',
    docType: '',
    docId: '',
    channels: [{ platform: 'whatsapp', userId: '584141234567', username: 'Ana' }],
    leadStage: 'contactado',
    tags: [],
    timeline: [],
    save: async () => { saves += 1; },
  };
  const { state, patches } = setupOrderMocks({ existingCustomer });

  await withMocks(patches, async () => {
    const { order } = await orderService.createOrder({
      ownerId: OWNER_A,
      input: baseInput({
        customer: { name: 'Ana Pérez', phone: '0414-1234567' },
        channel: 'whatsapp',
        channelUserId: '584141234567',
      }),
    });

    assert.equal(state.customerCreates.length, 0);
    assert.equal(saves, 1);
    assert.equal(existingCustomer.name, 'Ana Pérez');
    assert.equal(order.customerId, CUSTOMER_ID);
    assert.equal(state.orderDocs[0].customerId, CUSTOMER_ID);
    assert.equal(state.orderDocs[0].customer.phone, '584141234567');

    const reuseFilter = state.customerFindFilters[0];
    assert.equal(reuseFilter.ownerId, OWNER_A);
    assert.ok(reuseFilter.$or.some((clause) => clause.phone === '584141234567'));
  });
});

test('orders: createOrder applies the free-shipping threshold using cents arithmetic', async () => {
  const { state, patches } = setupOrderMocks({
    product: makeProduct({ price: 10.1 }),
    zone: makeZone({ fee: 3.5, freeFromAmount: 30 }),
  });

  await withMocks(patches, async () => {
    await orderService.createOrder({
      ownerId: OWNER_A,
      input: baseInput({ items: [{ productId: PRODUCT_ID, quantity: 3 }] }),
    });
    const freeDoc = state.orderDocs[0];
    assert.equal(freeDoc.subtotal, 30.3);
    assert.equal(freeDoc.deliveryFee, 0);
    assert.equal(freeDoc.total, 30.3);

    await orderService.createOrder({
      ownerId: OWNER_A,
      input: baseInput({ items: [{ productId: PRODUCT_ID, quantity: 2 }] }),
    });
    const paidDoc = state.orderDocs[1];
    assert.equal(paidDoc.subtotal, 20.2);
    assert.equal(paidDoc.deliveryFee, 3.5);
    assert.equal(paidDoc.total, 23.7);
  });
});

test('orders: createOrder is idempotent by idempotencyKey and returns the existing order', async () => {
  const existing = { _id: ORDER_ID, orderNumber: 'PED-000003' };
  const { state, patches } = setupOrderMocks({ existingOrder: existing });

  await withMocks(patches, async () => {
    const result = await orderService.createOrder({
      ownerId: OWNER_A,
      input: { idempotencyKey: 'abc', items: [], customer: {} },
    });

    assert.equal(result.created, false);
    assert.equal(result.order, existing);
    assert.deepEqual(state.orderFindOneFilters[0], { ownerId: OWNER_A, idempotencyKey: 'abc' });
    assert.equal(state.productFilters.length, 0);
    assert.equal(state.counterCalls.length, 0);
    assert.equal(state.orderDocs.length, 0);
  });
});

test('orders: createOrder rejects unconfigured zones and currency mismatches without writing', async () => {
  const unconfigured = setupOrderMocks({ zone: makeZone({ needsConfig: true, fee: 0 }) });
  await withMocks(unconfigured.patches, async () => {
    await expectHttpError(
      orderService.createOrder({ ownerId: OWNER_A, input: baseInput() }),
      422,
      'aún no tiene tarifa configurada'
    );
    assert.equal(unconfigured.state.customerCreates.length, 0);
    assert.equal(unconfigured.state.counterCalls.length, 0);
    assert.equal(unconfigured.state.orderDocs.length, 0);
  });

  const mismatch = setupOrderMocks({ zone: makeZone({ currency: 'EUR' }) });
  await withMocks(mismatch.patches, async () => {
    await expectHttpError(
      orderService.createOrder({ ownerId: OWNER_A, input: baseInput() }),
      422,
      'cobra en EUR y el pedido está en USD'
    );
    assert.equal(mismatch.state.customerCreates.length, 0);
    assert.equal(mismatch.state.counterCalls.length, 0);
    assert.equal(mismatch.state.orderDocs.length, 0);
  });
});

test('orders: createOrder validates customer, payment, channel and address before any write', async () => {
  const { state, patches } = setupOrderMocks();

  await withMocks(patches, async () => {
    const cases = [
      [baseInput({ customer: { name: 'Ana' } }), 422, 'teléfono del cliente es obligatorio'],
      [baseInput({ customer: { name: 'Ana', phone: '12' } }), 422, 'teléfono del cliente no es válido'],
      [baseInput({ customer: { name: '   ', phone: '04141234567' } }), 422, 'nombre del cliente es obligatorio'],
      [baseInput({ customer: { name: 'Ana', phone: '04141234567', email: 'malo' } }), 422, 'correo del cliente no es válido'],
      [baseInput({ paymentStatus: 'inventado' }), 422, 'Estado de pago inválido'],
      [baseInput({ channel: 'tiktok' }), 422, 'Canal de pedido inválido'],
      [baseInput({ deliveryAddress: { coordinates: { lat: 200 } } }), 422, 'latitud'],
      [baseInput({ deliveryAddress: ['Calle 5'] }), 422, 'debe ser un objeto'],
      [baseInput({ customerId: 'abc' }), 422, 'identificador de cliente no es válido'],
    ];

    for (const [input, status, fragment] of cases) {
      await expectHttpError(orderService.createOrder({ ownerId: OWNER_A, input }), status, fragment);
    }
    assert.equal(state.customerCreates.length, 0);
    assert.equal(state.counterCalls.length, 0);
    assert.equal(state.orderDocs.length, 0);
    assert.equal(state.customerUpdates.length, 0);
  });
});

test('orders: bot-created orders never accept free-price custom items', async () => {
  const { state, patches } = setupOrderMocks();

  await withMocks(patches, async () => {
    await expectHttpError(
      orderService.createOrder({
        ownerId: OWNER_A,
        createdBy: 'bot',
        input: baseInput({
          items: [{ name: 'Producto inventado', quantity: 1, unitPrice: 1, customItem: true }],
        }),
      }),
      422,
      'productId del catálogo'
    );
    assert.equal(state.customerCreates.length, 0);
    assert.equal(state.zoneFilters.length, 0);
    assert.equal(state.counterCalls.length, 0);
    assert.equal(state.orderDocs.length, 0);
  });
});

test('orders: createOrder with unknown customerId returns 404 before generating a number', async () => {
  const { state, patches } = setupOrderMocks({ existingCustomer: null });

  await withMocks(patches, async () => {
    await expectHttpError(
      orderService.createOrder({
        ownerId: OWNER_A,
        input: baseInput({
          customerId: CUSTOMER_ID,
          customer: { name: 'Ana', phone: '04141234567' },
        }),
      }),
      404,
      'Cliente no encontrado'
    );
    assert.equal(state.counterCalls.length, 0);
    assert.equal(state.orderDocs.length, 0);
  });
});

// ─── updateOrder / listOrders / stats ────────────────────────────────────────

test('orders: updateOrder edits allowed fields only and merges the delivery address', async () => {
  let saves = 0;
  let lookupFilter = null;
  const order = {
    _id: ORDER_ID,
    ownerId: OWNER_A,
    notes: '',
    paymentMethod: '',
    paymentReference: '',
    paymentStatus: 'pendiente',
    deliveryAddress: {
      state: 'Zulia',
      city: 'Maracaibo',
      municipality: '',
      parish: '',
      sector: '',
      street: '',
      reference: '',
      agency: '',
      coordinates: { lat: null, lng: null },
    },
    save: async () => { saves += 1; },
  };

  await withMocks(
    [
      [Order, 'findOne', async (filter) => {
        lookupFilter = filter;
        return filter.ownerId === OWNER_A ? order : null;
      }],
    ],
    async () => {
      const updated = await orderService.updateOrder({
        ownerId: OWNER_A,
        orderId: ORDER_ID,
        updates: {
          notes: 'Entregar en la tarde',
          paymentStatus: 'pagado',
          paymentMethod: 'Pago Móvil',
          paymentReference: 'REF-123',
          deliveryAddress: {
            sector: 'Bella Vista',
            coordinates: { lat: 10.65, lng: -71.61 },
          },
        },
      });

      assert.deepEqual(lookupFilter, { _id: ORDER_ID, ownerId: OWNER_A });
      assert.equal(updated.notes, 'Entregar en la tarde');
      assert.equal(updated.paymentStatus, 'pagado');
      assert.equal(updated.paymentMethod, 'Pago Móvil');
      assert.equal(updated.paymentReference, 'REF-123');
      assert.equal(updated.deliveryAddress.city, 'Maracaibo');
      assert.equal(updated.deliveryAddress.sector, 'Bella Vista');
      assert.deepEqual(updated.deliveryAddress.coordinates, { lat: 10.65, lng: -71.61 });
      assert.equal(saves, 1);

      const forbidden = [
        'items',
        'subtotal',
        'deliveryFee',
        'total',
        'currency',
        'status',
        'orderNumber',
        'customer',
        'customerId',
        'zoneId',
        'zoneName',
        'deliveryType',
        'shipment',
      ];
      for (const field of forbidden) {
        await expectHttpError(
          orderService.updateOrder({
            ownerId: OWNER_A,
            orderId: ORDER_ID,
            updates: { [field]: 'x' },
          }),
          422,
          'No se pueden modificar'
        );
      }
      assert.equal(saves, 1);

      await expectHttpError(
        orderService.updateOrder({
          ownerId: OWNER_A,
          orderId: ORDER_ID,
          updates: { paymentStatus: 'inventado' },
        }),
        422,
        'Estado de pago inválido'
      );
      await expectHttpError(
        orderService.updateOrder({
          ownerId: OWNER_A,
          orderId: ORDER_ID,
          updates: { deliveryAddress: { coordinates: { lat: 500 } } },
        }),
        422,
        'latitud'
      );
      await expectHttpError(
        orderService.updateOrder({ ownerId: OWNER_B, orderId: ORDER_ID, updates: { notes: 'x' } }),
        404,
        'Pedido no encontrado'
      );
      assert.equal(saves, 1);
    }
  );
});

test('orders: listOrders scopes by tenant, escapes search, parses dates and validates filters', async () => {
  let listFilter = null;
  let countFilter = null;

  await withMocks(
    [
      [Order, 'find', (filter) => {
        listFilter = filter;
        return queryChain([{ _id: ORDER_ID, orderNumber: 'PED-000001' }]);
      }],
      [Order, 'countDocuments', async (filter) => { countFilter = filter; return 1; }],
    ],
    async () => {
      const result = await orderService.listOrders({
        ownerId: OWNER_A,
        status: 'nuevo',
        paymentStatus: 'contraentrega',
        deliveryType: 'local',
        channel: 'whatsapp',
        zoneId: ZONE_ID,
        search: 'a.*b',
        from: '2026-12-01',
        to: '2026-12-19',
        page: 2,
        limit: 10,
      });

      assert.equal(listFilter.ownerId, OWNER_A);
      assert.equal(listFilter.status, 'nuevo');
      assert.equal(listFilter.paymentStatus, 'contraentrega');
      assert.equal(listFilter.deliveryType, 'local');
      assert.equal(listFilter.channel, 'whatsapp');
      assert.equal(listFilter.zoneId, ZONE_ID);
      assert.equal(listFilter.createdAt.$gte.toISOString(), '2026-12-01T00:00:00.000Z');
      assert.equal(listFilter.createdAt.$lte.toISOString(), '2026-12-19T23:59:59.999Z');
      assert.equal(countFilter.ownerId, OWNER_A);

      const numberRegex = listFilter.$or[0].orderNumber;
      assert.equal(numberRegex.test('a.*b'), true);
      assert.equal(numberRegex.test('axxb'), false);

      assert.deepEqual(result.pagination, { page: 2, limit: 10, total: 1, pages: 1 });
      assert.equal(result.data.length, 1);

      const invalid = [
        [{ status: 'inventado' }, 'Estado de pedido inválido'],
        [{ paymentStatus: 'inventado' }, 'Estado de pago inválido'],
        [{ deliveryType: 'avion' }, 'local o nacional'],
        [{ channel: 'tiktok' }, 'Canal de pedido inválido'],
        [{ zoneId: 'abc' }, 'zoneId no es válido'],
        [{ from: 'fecha-mala' }, 'La fecha del filtro no es válida'],
        [{ to: '2026-13-99' }, 'La fecha del filtro no es válida'],
      ];
      for (const [query, fragment] of invalid) {
        await expectHttpError(orderService.listOrders({ ownerId: OWNER_A, ...query }), 422, fragment);
      }
      await expectHttpError(orderService.listOrders({ ownerId: '' }), 400, 'ownerId');
    }
  );
});

test('orders: getOrderStats aggregates tenant-only status counts and revenue', async () => {
  await withMocks(
    [
      [Order, 'countDocuments', async (filter) => {
        assert.equal(filter.ownerId, OWNER_A);
        if (typeof filter.status === 'string') return filter.status === 'entregado' ? 2 : 1;
        return 3;
      }],
      [Order, 'find', (filter) => {
        assert.equal(filter.ownerId, OWNER_A);
        assert.deepEqual(filter.status, { $nin: ['cancelado', 'devuelto'] });
        return queryChain([{ total: 10.5 }, { total: 20 }]);
      }],
    ],
    async () => {
      const stats = await orderService.getOrderStats({ ownerId: OWNER_A });
      assert.equal(stats.total, 11);
      assert.equal(stats.active, 3);
      assert.equal(stats.byStatus.entregado, 2);
      assert.equal(stats.byStatus.nuevo, 1);
      assert.equal(stats.revenue, 30.5);
    }
  );

  await expectHttpError(orderService.getOrderStats({ ownerId: '' }), 400, 'ownerId');
});

// ─── Tracking ────────────────────────────────────────────────────────────────

const trackingOrder = {
  orderNumber: 'PED-000001',
  status: 'en_transito',
  deliveryType: 'nacional',
  zoneName: 'Nacional',
  customer: { name: 'Ana', phone: '584141234567' },
  deliveryAddress: { sector: 'Bella Vista' },
  shipment: {
    carrier: 'MRW',
    trackingNumber: 'A-1',
    trackingUrl: 'https://mrw.com/track/A-1',
    status: 'en_transito',
    events: [
      { status: 'en_transito', at: new Date('2026-12-18T10:00:00Z'), note: 'En camino' },
    ],
  },
};

test('orders: trackOrder requires order number + phone and hides personal data', async () => {
  let findFilter = null;

  await withMocks(
    [
      [Order, 'findOne', (filter) => {
        findFilter = filter;
        return { lean: async () => trackingOrder };
      }],
    ],
    async () => {
      const view = await orderService.trackOrder({
        ownerId: OWNER_A,
        orderNumber: ' ped-000001 ',
        phone: '+58 0414-1234567',
      });
      assert.deepEqual(findFilter, {
        ownerId: OWNER_A,
        orderNumber: 'PED-000001',
        'customer.phone': '584141234567',
      });
      assert.equal(view.orderNumber, 'PED-000001');
      assert.equal(view.status, 'en_transito');
      assert.equal(view.trackingNumber, 'A-1');
      assert.equal(JSON.stringify(view).includes('Bella Vista'), false);
      assert.equal(JSON.stringify(view).includes('584141234567'), false);

      await expectHttpError(
        orderService.trackOrder({ ownerId: OWNER_A, orderNumber: 'PED-000001', phone: '12' }),
        422,
        'teléfono'
      );
      await expectHttpError(
        orderService.trackOrder({ ownerId: OWNER_A, orderNumber: '', phone: '04141234567' }),
        422,
        'número de pedido'
      );
      await expectHttpError(
        orderService.trackOrder({ ownerId: '', orderNumber: 'PED-1', phone: '04141234567' }),
        400,
        'ownerId'
      );
    }
  );

  await withMocks([[Order, 'findOne', () => ({ lean: async () => null })]], async () => {
    await expectHttpError(
      orderService.trackOrder({ ownerId: OWNER_A, orderNumber: 'PED-999999', phone: '04141234567' }),
      404,
      'Pedido no encontrado'
    );
  });
});

test('orders: trackOrderByToken looks up by unguessable token and rejects malformed tokens', async () => {
  let findFilter = null;

  await withMocks(
    [
      [Order, 'findOne', (filter) => {
        findFilter = filter;
        return { lean: async () => trackingOrder };
      }],
    ],
    async () => {
      const token = 'ab12'.repeat(9);
      const view = await orderService.trackOrderByToken({ token });
      assert.deepEqual(findFilter, { trackingToken: token });
      assert.equal(view.orderNumber, 'PED-000001');

      await expectHttpError(orderService.trackOrderByToken({ token: 'corto' }), 404, 'no válido');
      await expectHttpError(orderService.trackOrderByToken({ token: 'g'.repeat(36) }), 404, 'no válido');
      await expectHttpError(orderService.trackOrderByToken({}), 404, 'no válido');
    }
  );

  await withMocks([[Order, 'findOne', () => ({ lean: async () => null })]], async () => {
    await expectHttpError(orderService.trackOrderByToken({ token: 'a'.repeat(36) }), 404, 'no válido');
  });
});
