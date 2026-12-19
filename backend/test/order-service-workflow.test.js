import test from 'node:test';
import assert from 'node:assert/strict';
import Customer from '../src/models/Customer.js';
import Order from '../src/models/Order.js';
import * as orderService from '../src/services/orderService.js';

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

const makeOrderDoc = (overrides = {}) => {
  const saveState = { saves: 0 };
  const doc = {
    _id: ORDER_ID,
    ownerId: OWNER_A,
    orderNumber: 'PED-000001',
    customerId: CUSTOMER_ID,
    status: 'nuevo',
    paymentStatus: 'pendiente',
    statusHistory: [],
    deliveryType: 'local',
    shipment: { mode: 'local', status: 'pendiente', events: [] },
    dispatchedAt: null,
    deliveredAt: null,
    cancelledAt: null,
    confirmedAt: null,
    ...overrides,
  };
  doc.save = async () => { saveState.saves += 1; };
  return { doc, saveState };
};

const setupWorkflowMocks = (doc, { statsOrders = [] } = {}) => {
  const state = {
    orderFilters: [],
    timelineUpdates: [],
    statsQueries: [],
  };
  const patches = [
    [Order, 'findOne', async (filter) => {
      state.orderFilters.push(filter);
      return filter.ownerId === doc.ownerId && filter._id === doc._id ? doc : null;
    }],
    [Order, 'find', (filter) => {
      state.statsQueries.push(filter);
      return queryChain(statsOrders);
    }],
    [Customer, 'updateOne', async (filter, update) => {
      state.timelineUpdates.push({ filter, update });
      return { acknowledged: true };
    }],
  ];
  return { state, patches };
};

const makeDispatchedLocal = () =>
  makeOrderDoc({
    status: 'despachado',
    deliveryType: 'local',
    dispatchedAt: new Date('2026-12-18T10:00:00Z'),
    shipment: {
      mode: 'local',
      carrier: 'Motorizado local',
      driver: { name: 'Carlos', phone: '584141234567', vehicle: '' },
      trackingNumber: '',
      trackingUrl: '',
      status: 'asignado',
      assignedAt: new Date('2026-12-18T10:00:00Z'),
      pickedUpAt: null,
      deliveredAt: null,
      events: [{ status: 'asignado', at: new Date('2026-12-18T10:00:00Z'), by: 'human', note: 'Pedido despachado.' }],
      notes: '',
    },
  });

// ─── transitionOrderStatus ───────────────────────────────────────────────────

test('orders: transitionOrderStatus follows the workflow, logs history and scopes to the tenant', async () => {
  const { doc, saveState } = makeOrderDoc();
  const { state, patches } = setupWorkflowMocks(doc);

  await withMocks(patches, async () => {
    const updated = await orderService.transitionOrderStatus({
      ownerId: OWNER_A,
      orderId: ORDER_ID,
      status: 'confirmado',
      note: 'Confirmado por WhatsApp',
      paymentStatus: 'contraentrega',
      by: 'bot',
    });

    assert.equal(updated.status, 'confirmado');
    assert.equal(updated.paymentStatus, 'contraentrega');
    assert.ok(updated.confirmedAt instanceof Date);
    assert.equal(updated.statusHistory.length, 1);
    assert.deepEqual(
      {
        status: updated.statusHistory[0].status,
        by: updated.statusHistory[0].by,
        note: updated.statusHistory[0].note,
      },
      { status: 'confirmado', by: 'bot', note: 'Confirmado por WhatsApp' }
    );
    assert.equal(saveState.saves, 1);
    assert.deepEqual(state.orderFilters[0], { _id: ORDER_ID, ownerId: OWNER_A });

    const timelineCall = state.timelineUpdates.find((call) => call.update.$push);
    assert.ok(timelineCall);
    assert.equal(timelineCall.filter.ownerId, OWNER_A);
    assert.equal(timelineCall.filter._id, CUSTOMER_ID);
    assert.match(timelineCall.update.$push.timeline.$each[0].text, /PED-000001.*confirmado/);

    await expectHttpError(
      orderService.transitionOrderStatus({ ownerId: OWNER_A, orderId: ORDER_ID, status: 'confirmado' }),
      409,
      'ya está en estado'
    );
    await expectHttpError(
      orderService.transitionOrderStatus({ ownerId: OWNER_A, orderId: ORDER_ID, status: 'entregado' }),
      409,
      'No se puede cambiar'
    );
    await expectHttpError(
      orderService.transitionOrderStatus({ ownerId: OWNER_A, orderId: ORDER_ID, status: 'despachado' }),
      422,
      'dispatch'
    );
    await expectHttpError(
      orderService.transitionOrderStatus({ ownerId: OWNER_A, orderId: ORDER_ID, status: 'inventado' }),
      422,
      'Estado de pedido inválido'
    );
    await expectHttpError(
      orderService.transitionOrderStatus({ ownerId: OWNER_B, orderId: ORDER_ID, status: 'en_preparacion' }),
      404,
      'Pedido no encontrado'
    );
    await expectHttpError(
      orderService.transitionOrderStatus({ ownerId: OWNER_A, orderId: 'abc', status: 'confirmado' }),
      404,
      'Pedido no encontrado'
    );
    assert.equal(saveState.saves, 1);
  });
});

test('orders: marking an in-route order as delivered updates the shipment and customer stats', async () => {
  const { doc, saveState } = makeOrderDoc({
    status: 'en_ruta',
    dispatchedAt: new Date('2026-12-18T10:00:00Z'),
    shipment: { mode: 'local', status: 'en_ruta', events: [] },
  });
  const { state, patches } = setupWorkflowMocks(doc, {
    statsOrders: [{ total: 22, createdAt: new Date('2026-12-18T09:00:00Z') }],
  });

  await withMocks(patches, async () => {
    await orderService.transitionOrderStatus({
      ownerId: OWNER_A,
      orderId: ORDER_ID,
      status: 'entregado',
      note: 'Recibido por la clienta',
    });

    assert.equal(doc.status, 'entregado');
    assert.ok(doc.deliveredAt instanceof Date);
    assert.equal(doc.shipment.status, 'entregado');
    assert.ok(doc.shipment.deliveredAt instanceof Date);
    assert.equal(doc.shipment.events.at(-1).status, 'entregado');
    assert.equal(saveState.saves, 1);

    const statsQuery = state.statsQueries.find((filter) => filter.customerId === CUSTOMER_ID);
    assert.ok(statsQuery);
    assert.equal(statsQuery.ownerId, OWNER_A);
    assert.deepEqual(statsQuery.status, { $nin: ['cancelado', 'devuelto'] });

    const statsCall = state.timelineUpdates.find(
      (call) => call.update.$set && call.update.$set.ordersCount !== undefined
    );
    assert.ok(statsCall);
    assert.equal(statsCall.update.$set.ordersCount, 1);
    assert.equal(statsCall.update.$set.totalSpent, 22);
  });
});

// ─── dispatchOrder ───────────────────────────────────────────────────────────

const runDispatch = async (orderOverrides, args) => {
  const { doc, saveState } = makeOrderDoc(orderOverrides);
  const { state, patches } = setupWorkflowMocks(doc);
  let result;
  await withMocks(patches, async () => {
    try {
      result = await orderService.dispatchOrder({
        ownerId: OWNER_A,
        orderId: ORDER_ID,
        ...args,
      });
    } catch (error) {
      result = { error };
    }
  });
  return { result, doc, saves: saveState.saves, state };
};

test('orders: dispatchOrder local requires a valid courier and builds the shipment snapshot', async () => {
  const ready = { status: 'listo', deliveryType: 'local' };

  const ok = await runDispatch(ready, {
    mode: 'local',
    driver: { name: 'Carlos', phone: '+58 0414-1234567', vehicle: 'Moto' },
    note: 'Sale en 10 minutos',
  });
  assert.equal(ok.result.error, undefined);
  assert.equal(ok.result.status, 'despachado');
  assert.ok(ok.result.dispatchedAt instanceof Date);
  assert.equal(ok.result.shipment.mode, 'local');
  assert.equal(ok.result.shipment.carrier, 'Motorizado local');
  assert.deepEqual(ok.result.shipment.driver, {
    name: 'Carlos',
    phone: '584141234567',
    vehicle: 'Moto',
  });
  assert.equal(ok.result.shipment.status, 'asignado');
  assert.ok(ok.result.shipment.assignedAt instanceof Date);
  assert.equal(ok.result.shipment.events.length, 1);
  assert.equal(ok.result.shipment.events[0].status, 'asignado');
  assert.equal(ok.result.statusHistory.at(-1).status, 'despachado');
  assert.equal(ok.saves, 1);

  const namedCarrier = await runDispatch(ready, {
    mode: 'local',
    carrier: 'Delivery Express',
    driver: { name: 'Luis', phone: '0424-1234567' },
  });
  assert.equal(namedCarrier.result.shipment.carrier, 'Delivery Express');

  const missingDriver = await runDispatch(ready, { mode: 'local' });
  assert.equal(missingDriver.result.error.status, 422);
  assert.match(missingDriver.result.error.message, /motorizado/);
  assert.equal(missingDriver.saves, 0);

  const badPhone = await runDispatch(ready, {
    mode: 'local',
    driver: { name: 'Carlos', phone: '12' },
  });
  assert.equal(badPhone.result.error.status, 422);
  assert.match(badPhone.result.error.message, /teléfono válido/);
  assert.equal(badPhone.saves, 0);

  const wrongStatus = await runDispatch(
    { status: 'nuevo', deliveryType: 'local' },
    { mode: 'local', driver: { name: 'Carlos', phone: '04141234567' } }
  );
  assert.equal(wrongStatus.result.error.status, 409);
  assert.match(wrongStatus.result.error.message, /debe estar en estado "listo"/);

  const mismatch = await runDispatch(
    { status: 'listo', deliveryType: 'nacional' },
    { mode: 'local', driver: { name: 'Carlos', phone: '0414-1234567' } }
  );
  assert.equal(mismatch.result.error.status, 422);
  assert.match(mismatch.result.error.message, /no puede despacharse como/);

  const already = await runDispatch(
    { status: 'despachado', deliveryType: 'local', dispatchedAt: new Date() },
    { mode: 'local', driver: { name: 'Carlos', phone: '0414-1234567' } }
  );
  assert.equal(already.result.error.status, 409);
  assert.match(already.result.error.message, /ya fue despachado/);
});

test('orders: dispatchOrder national requires carrier + tracking number and validates tracking URL', async () => {
  const ready = { status: 'listo', deliveryType: 'nacional' };

  const ok = await runDispatch(ready, {
    mode: 'nacional',
    carrier: 'MRW',
    trackingNumber: 'A-123456',
    trackingUrl: 'https://mrw.com/track/A-123456',
    note: 'Enviado a agencia',
  });
  assert.equal(ok.result.error, undefined);
  assert.equal(ok.result.status, 'despachado');
  assert.equal(ok.result.shipment.mode, 'nacional');
  assert.equal(ok.result.shipment.carrier, 'MRW');
  assert.equal(ok.result.shipment.trackingNumber, 'A-123456');
  assert.equal(ok.result.shipment.trackingUrl, 'https://mrw.com/track/A-123456');
  assert.equal(ok.result.shipment.status, 'asignado');
  assert.deepEqual(ok.result.shipment.driver, { name: '', phone: '', vehicle: '' });
  assert.equal(ok.saves, 1);

  // Omitting mode falls back to the order's delivery type.
  const defaulted = await runDispatch(ready, {
    carrier: 'Zoom',
    trackingNumber: 'Z-1',
  });
  assert.equal(defaulted.result.error, undefined);
  assert.equal(defaulted.result.shipment.mode, 'nacional');

  const noCarrier = await runDispatch(ready, { mode: 'nacional', trackingNumber: 'A-1' });
  assert.equal(noCarrier.result.error.status, 422);
  assert.match(noCarrier.result.error.message, /transportadora/);

  const noTracking = await runDispatch(ready, { mode: 'nacional', carrier: 'MRW' });
  assert.equal(noTracking.result.error.status, 422);
  assert.match(noTracking.result.error.message, /guía/);

  const badUrl = await runDispatch(ready, {
    mode: 'nacional',
    carrier: 'MRW',
    trackingNumber: 'A-1',
    trackingUrl: 'javascript:alert(1)',
  });
  assert.equal(badUrl.result.error.status, 422);
  assert.match(badUrl.result.error.message, /http/);

  const badMode = await runDispatch(ready, { mode: 'avion' });
  assert.equal(badMode.result.error.status, 422);
  assert.match(badMode.result.error.message, /"local" o "nacional"/);

  for (const outcome of [noCarrier, noTracking, badUrl, badMode]) {
    assert.equal(outcome.saves, 0);
  }
});

// ─── addShipmentEvent ────────────────────────────────────────────────────────

test('orders: shipment events walk from asignado to en_ruta and entregado, syncing the order', async () => {
  const { doc, saveState } = makeDispatchedLocal();
  const { state, patches } = setupWorkflowMocks(doc, { statsOrders: [] });

  await withMocks(patches, async () => {
    const onRoute = await orderService.addShipmentEvent({
      ownerId: OWNER_A,
      orderId: ORDER_ID,
      status: 'en_ruta',
      note: 'Motorizado en camino',
    });

    assert.equal(onRoute.shipment.status, 'en_ruta');
    assert.equal(onRoute.shipment.events.at(-1).status, 'en_ruta');
    assert.equal(onRoute.shipment.events.at(-1).note, 'Motorizado en camino');
    assert.equal(onRoute.status, 'en_ruta');
    assert.equal(onRoute.statusHistory.at(-1).status, 'en_ruta');
    assert.equal(saveState.saves, 1);

    const delivered = await orderService.addShipmentEvent({
      ownerId: OWNER_A,
      orderId: ORDER_ID,
      status: 'entregado',
      note: 'Recibido por Ana',
    });

    assert.equal(delivered.shipment.status, 'entregado');
    assert.ok(delivered.shipment.deliveredAt instanceof Date);
    assert.equal(delivered.status, 'entregado');
    assert.ok(delivered.deliveredAt instanceof Date);
    assert.equal(saveState.saves, 2);

    const statsCall = state.timelineUpdates.find(
      (call) => call.update.$set && call.update.$set.ordersCount !== undefined
    );
    assert.ok(statsCall);

    await expectHttpError(
      orderService.addShipmentEvent({ ownerId: OWNER_A, orderId: ORDER_ID, status: 'en_ruta' }),
      409,
      'No se puede cambiar el envío'
    );
    await expectHttpError(
      orderService.addShipmentEvent({ ownerId: OWNER_A, orderId: ORDER_ID, status: 'inventado' }),
      422,
      'Estado de envío inválido'
    );
    await expectHttpError(
      orderService.addShipmentEvent({ ownerId: OWNER_B, orderId: ORDER_ID, status: 'entregado' }),
      404,
      'Pedido no encontrado'
    );
    assert.equal(saveState.saves, 2);
  });
});

test('orders: a novedad keeps the order in transit and can later be delivered or returned', async () => {
  const { doc, saveState } = makeDispatchedLocal();
  const { patches } = setupWorkflowMocks(doc);

  await withMocks(patches, async () => {
    await orderService.addShipmentEvent({ ownerId: OWNER_A, orderId: ORDER_ID, status: 'en_ruta' });
    const incident = await orderService.addShipmentEvent({
      ownerId: OWNER_A,
      orderId: ORDER_ID,
      status: 'novedad',
      note: 'Cliente ausente, se reintenta mañana',
    });

    assert.equal(incident.shipment.status, 'novedad');
    assert.equal(incident.status, 'en_ruta');
    assert.equal(incident.shipment.events.at(-1).status, 'novedad');
    assert.equal(saveState.saves, 2);

    const recovered = await orderService.addShipmentEvent({
      ownerId: OWNER_A,
      orderId: ORDER_ID,
      status: 'en_ruta',
      note: 'Reintento en curso',
    });
    assert.equal(recovered.shipment.status, 'en_ruta');
    assert.equal(recovered.status, 'en_ruta');

    const delivered = await orderService.addShipmentEvent({
      ownerId: OWNER_A,
      orderId: ORDER_ID,
      status: 'entregado',
    });
    assert.equal(delivered.status, 'entregado');
    assert.equal(delivered.shipment.status, 'entregado');
    assert.equal(saveState.saves, 4);
  });
});

test('orders: national shipment events update the guide and move the order to en_transito', async () => {
  const { doc, saveState } = makeOrderDoc({
    status: 'despachado',
    deliveryType: 'nacional',
    dispatchedAt: new Date('2026-12-18T10:00:00Z'),
    shipment: {
      mode: 'nacional',
      carrier: 'MRW',
      driver: { name: '', phone: '', vehicle: '' },
      trackingNumber: 'A-1',
      trackingUrl: '',
      status: 'asignado',
      events: [{ status: 'asignado', at: new Date('2026-12-18T10:00:00Z'), by: 'human', note: 'Pedido despachado.' }],
    },
  });
  const { patches } = setupWorkflowMocks(doc);

  await withMocks(patches, async () => {
    const inTransit = await orderService.addShipmentEvent({
      ownerId: OWNER_A,
      orderId: ORDER_ID,
      status: 'en_transito',
      carrier: 'MRW',
      trackingNumber: 'A-2',
      trackingUrl: 'https://mrw.com/track/A-2',
      note: 'Recibido en agencia Maracaibo',
    });

    assert.equal(inTransit.shipment.status, 'en_transito');
    assert.equal(inTransit.shipment.carrier, 'MRW');
    assert.equal(inTransit.shipment.trackingNumber, 'A-2');
    assert.equal(inTransit.shipment.trackingUrl, 'https://mrw.com/track/A-2');
    assert.equal(inTransit.status, 'en_transito');
    assert.equal(inTransit.statusHistory.at(-1).status, 'en_transito');
    assert.equal(saveState.saves, 1);

    const returned = await orderService.addShipmentEvent({
      ownerId: OWNER_A,
      orderId: ORDER_ID,
      status: 'devuelto',
      note: 'Devuelto al remitente',
    });
    assert.equal(returned.shipment.status, 'devuelto');
    assert.equal(returned.status, 'devuelto');
    assert.equal(saveState.saves, 2);
  });
});

test('orders: shipment events are rejected before dispatch and for legacy statuses', async () => {
  const { doc, saveState } = makeOrderDoc({ status: 'listo' });
  const { patches } = setupWorkflowMocks(doc);

  await withMocks(patches, async () => {
    await expectHttpError(
      orderService.addShipmentEvent({ ownerId: OWNER_A, orderId: ORDER_ID, status: 'en_ruta' }),
      409,
      'aún no ha sido despachado'
    );
    await expectHttpError(
      orderService.addShipmentEvent({ ownerId: OWNER_A, orderId: ORDER_ID, status: 'inventado' }),
      409,
      'aún no ha sido despachado'
    );
    assert.equal(saveState.saves, 0);
  });

  // Once dispatched, an invalid shipment status is validated as 422.
  const dispatched = makeDispatchedLocal();
  const setup = setupWorkflowMocks(dispatched.doc);
  await withMocks(setup.patches, async () => {
    await expectHttpError(
      orderService.addShipmentEvent({ ownerId: OWNER_A, orderId: ORDER_ID, status: 'inventado' }),
      422,
      'Estado de envío inválido'
    );
    await expectHttpError(
      orderService.addShipmentEvent({
        ownerId: OWNER_A,
        orderId: ORDER_ID,
        status: 'en_ruta',
        trackingUrl: 'ftp://malo',
      }),
      422,
      'http'
    );
    assert.equal(dispatched.saveState.saves, 0);
  });
});
