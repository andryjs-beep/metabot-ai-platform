import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ORDER_STATUSES,
  PAYMENT_STATUSES,
  SHIPMENT_STATUSES,
  ORDER_STATUS_TRANSITIONS,
  SHIPMENT_STATUS_TRANSITIONS,
  DEFAULT_ZONES,
  getDefaultZones,
  toCents,
  fromCents,
  roundMoney,
  computeLineTotal,
  computeOrderTotals,
  quoteDelivery,
  canTransitionOrderStatus,
  canTransitionShipmentStatus,
  formatOrderNumber,
  slugify,
  isHttpUrl,
  buildTrackingView,
} from '../src/utils/orderRules.js';
import {
  LEAD_STAGES,
  isLeadStage,
  normalizeLeadStage,
  normalizePhone,
  isValidPhone,
  normalizeEmail,
  isValidEmail,
  normalizeDocType,
  normalizeChannels,
  mergeChannels,
} from '../src/utils/crmRules.js';

// ─── Order money rules ───────────────────────────────────────────────────────

test('money helpers work in integer cents without floating point drift', () => {
  assert.equal(toCents(10.1), 1010);
  assert.equal(fromCents(1010), 10.1);
  assert.equal(roundMoney(0.1 + 0.2), 0.3);
  assert.equal(computeLineTotal(3, 0.1), 0.3);
  assert.equal(computeLineTotal(2, 19.99), 39.98);
});

test('computeOrderTotals sums items, adds delivery and applies free shipping threshold', () => {
  const items = [
    { quantity: 2, unitPrice: 10.1 },
    { quantity: 1, unitPrice: 5.05 },
  ];
  const paid = computeOrderTotals({ items, deliveryFee: 3.5 });
  assert.deepEqual(paid, {
    subtotal: 25.25,
    deliveryFee: 3.5,
    total: 28.75,
    freeShippingApplied: false,
  });

  const free = computeOrderTotals({ items, deliveryFee: 3.5, freeFromAmount: 25 });
  assert.deepEqual(free, {
    subtotal: 25.25,
    deliveryFee: 0,
    total: 25.25,
    freeShippingApplied: true,
  });

  const belowThreshold = computeOrderTotals({ items, deliveryFee: 3.5, freeFromAmount: 25.5 });
  assert.equal(belowThreshold.freeShippingApplied, false);
  assert.equal(belowThreshold.deliveryFee, 3.5);

  // freeFromAmount = 0 always grants free shipping; null/'' disables the rule.
  assert.equal(computeOrderTotals({ items, deliveryFee: 3, freeFromAmount: 0 }).deliveryFee, 0);
  assert.equal(computeOrderTotals({ items, deliveryFee: 3, freeFromAmount: null }).deliveryFee, 3);
  assert.equal(computeOrderTotals({ items, deliveryFee: 3, freeFromAmount: '' }).deliveryFee, 3);
});

test('computeOrderTotals rejects invalid quantities or prices', () => {
  assert.throws(() => computeOrderTotals({ items: [{ quantity: 0, unitPrice: 5 }] }), TypeError);
  assert.throws(() => computeOrderTotals({ items: [{ quantity: 1.5, unitPrice: 5 }] }), TypeError);
  assert.throws(() => computeOrderTotals({ items: [{ quantity: 1, unitPrice: -1 }] }), TypeError);
  assert.throws(() => computeOrderTotals({ items: [{ quantity: 1, unitPrice: 'abc' }] }), TypeError);
});

test('default zones start unconfigured with fee 0 and are tenant-independent copies', () => {
  assert.equal(DEFAULT_ZONES.length, 3);
  const zones = getDefaultZones();
  assert.deepEqual(
    zones.map((zone) => zone.slug),
    ['maracaibo', 'san-francisco', 'nacional']
  );
  for (const zone of zones) {
    assert.equal(zone.fee, 0);
    assert.equal(zone.needsConfig, true);
    assert.equal(zone.currency, 'USD');
  }
  assert.deepEqual(
    zones.map((zone) => zone.type),
    ['local', 'local', 'nacional']
  );
  assert.deepEqual(zones[2].carriers, ['Zoom', 'MRW', 'Tealca']);

  zones[0].name = 'Mutado';
  zones[2].carriers.push('Otro');
  const fresh = getDefaultZones();
  assert.equal(fresh[0].name, 'Maracaibo');
  assert.deepEqual(fresh[2].carriers, ['Zoom', 'MRW', 'Tealca']);
});

test('quoteDelivery returns the zone snapshot, fee and free-shipping flag', () => {
  const zone = {
    _id: 'zone-1',
    name: 'Maracaibo',
    slug: 'maracaibo',
    type: 'local',
    fee: 2.5,
    currency: 'usd',
    freeFromAmount: 30,
    etaMinDays: 0,
    etaMaxDays: 1,
    coverage: 'Municipio Maracaibo',
    carriers: ['Motorizado'],
    needsConfig: false,
  };

  const paid = quoteDelivery(zone, 10);
  assert.deepEqual(paid, {
    zoneId: 'zone-1',
    zoneName: 'Maracaibo',
    zoneSlug: 'maracaibo',
    deliveryType: 'local',
    subtotal: 10,
    deliveryFee: 2.5,
    total: 12.5,
    freeShippingApplied: false,
    currency: 'USD',
    etaMinDays: 0,
    etaMaxDays: 1,
    coverage: 'Municipio Maracaibo',
    carriers: ['Motorizado'],
    needsConfig: false,
  });

  const free = quoteDelivery(zone, 30);
  assert.equal(free.deliveryFee, 0);
  assert.equal(free.freeShippingApplied, true);
  assert.equal(free.total, 30);

  const seed = quoteDelivery({ name: 'Nacional', type: 'nacional', fee: 0, needsConfig: true }, 15);
  assert.equal(seed.needsConfig, true);
  assert.equal(seed.currency, 'USD');
});

// ─── Order / shipment statuses ───────────────────────────────────────────────

test('every order status transition target is a valid status', () => {
  for (const [from, targets] of Object.entries(ORDER_STATUS_TRANSITIONS)) {
    assert.ok(ORDER_STATUSES.includes(from), `origen inválido: ${from}`);
    for (const target of targets) {
      assert.ok(ORDER_STATUSES.includes(target), `destino inválido: ${from} → ${target}`);
    }
  }
  for (const [from, targets] of Object.entries(SHIPMENT_STATUS_TRANSITIONS)) {
    assert.ok(SHIPMENT_STATUSES.includes(from), `origen de envío inválido: ${from}`);
    for (const target of targets) {
      assert.ok(SHIPMENT_STATUSES.includes(target), `destino de envío inválido: ${from} → ${target}`);
    }
  }
  assert.deepEqual(PAYMENT_STATUSES, ['pendiente', 'pagado', 'contraentrega', 'rechazado']);
});

test('order status transitions follow the workflow', () => {
  assert.equal(canTransitionOrderStatus('nuevo', 'confirmado'), true);
  assert.equal(canTransitionOrderStatus('nuevo', 'cancelado'), true);
  assert.equal(canTransitionOrderStatus('nuevo', 'despachado'), false);
  assert.equal(canTransitionOrderStatus('nuevo', 'entregado'), false);
  assert.equal(canTransitionOrderStatus('listo', 'despachado'), true);
  assert.equal(canTransitionOrderStatus('listo', 'entregado'), true);
  assert.equal(canTransitionOrderStatus('despachado', 'en_transito'), true);
  assert.equal(canTransitionOrderStatus('despachado', 'en_ruta'), true);
  assert.equal(canTransitionOrderStatus('en_ruta', 'entregado'), true);
  assert.equal(canTransitionOrderStatus('en_transito', 'devuelto'), true);
  assert.equal(canTransitionOrderStatus('entregado', 'cancelado'), false);
  assert.equal(canTransitionOrderStatus('cancelado', 'nuevo'), false);
  assert.equal(canTransitionOrderStatus('inexistente', 'confirmado'), false);
});

test('shipment transitions allow direct delivery for assigned local couriers', () => {
  assert.equal(canTransitionShipmentStatus('pendiente', 'asignado'), true);
  assert.equal(canTransitionShipmentStatus('asignado', 'en_ruta'), true);
  assert.equal(canTransitionShipmentStatus('asignado', 'entregado'), true);
  assert.equal(canTransitionShipmentStatus('asignado', 'novedad'), true);
  assert.equal(canTransitionShipmentStatus('en_ruta', 'entregado'), true);
  assert.equal(canTransitionShipmentStatus('en_ruta', 'novedad'), true);
  assert.equal(canTransitionShipmentStatus('novedad', 'entregado'), true);
  assert.equal(canTransitionShipmentStatus('novedad', 'en_ruta'), true);
  assert.equal(canTransitionShipmentStatus('entregado', 'en_ruta'), false);
  assert.equal(canTransitionShipmentStatus('devuelto', 'entregado'), false);
  assert.equal(canTransitionShipmentStatus('pendiente', 'entregado'), false);
});

test('order numbers are formatted as PED-000001', () => {
  assert.equal(formatOrderNumber(1), 'PED-000001');
  assert.equal(formatOrderNumber(7), 'PED-000007');
  assert.equal(formatOrderNumber(123456), 'PED-123456');
  assert.equal(formatOrderNumber(1234567), 'PED-1234567');
  assert.throws(() => formatOrderNumber(0), TypeError);
  assert.throws(() => formatOrderNumber(-3), TypeError);
  assert.throws(() => formatOrderNumber(1.5), TypeError);
  assert.throws(() => formatOrderNumber('abc'), TypeError);
});

test('slugify and isHttpUrl sanitize zone slugs and tracking URLs', () => {
  assert.equal(slugify('San Francisco'), 'san-francisco');
  assert.equal(slugify('  Maracaibo!!! '), 'maracaibo');
  assert.equal(slugify('Costa Oriental / Zulia'), 'costa-oriental-zulia');
  assert.equal(slugify('¿?'), '');

  assert.equal(isHttpUrl('https://mrw.com/track/ABC'), true);
  assert.equal(isHttpUrl('http://localhost:3000/x'), true);
  assert.equal(isHttpUrl('javascript:alert(1)'), false);
  assert.equal(isHttpUrl('ftp://example.com/file'), false);
  assert.equal(isHttpUrl(''), false);
  assert.equal(isHttpUrl(null), false);
});

test('buildTrackingView never exposes customer, address or payment data', () => {
  const orderDoc = {
    orderNumber: 'PED-000010',
    status: 'en_ruta',
    deliveryType: 'local',
    zoneName: 'Maracaibo',
    customer: { name: 'Ana Pérez', phone: '584141234567', email: 'ana@example.com', docId: 'V12345678' },
    deliveryAddress: { sector: 'Bella Vista', street: 'Av. Principal', reference: 'Casa azul' },
    paymentMethod: 'Pago Móvil',
    paymentReference: 'REF-999',
    subtotal: 20,
    deliveryFee: 2,
    total: 22,
    items: [{ name: 'Franela', quantity: 1, unitPrice: 20 }],
    notes: 'Nota privada',
    shipment: {
      carrier: 'Motorizado local',
      driver: { name: 'Carlos', phone: '584249998877' },
      trackingNumber: 'TRK-55',
      trackingUrl: 'https://example.com/track/TRK-55',
      status: 'en_ruta',
      events: [
        { status: 'asignado', at: new Date('2026-12-18T10:00:00Z'), by: 'human', note: 'Asignado' },
        { status: 'en_ruta', at: new Date('2026-12-18T12:00:00Z'), by: 'human', note: 'En camino' },
      ],
    },
    dispatchedAt: new Date('2026-12-18T10:00:00Z'),
    deliveredAt: null,
    updatedAt: new Date('2026-12-18T12:00:00Z'),
  };

  const view = buildTrackingView(orderDoc);
  const serialized = JSON.stringify(view);

  assert.equal(view.orderNumber, 'PED-000010');
  assert.equal(view.status, 'en_ruta');
  assert.equal(view.shipmentStatus, 'en_ruta');
  assert.equal(view.carrier, 'Motorizado local');
  assert.equal(view.trackingNumber, 'TRK-55');
  assert.equal(view.trackingUrl, 'https://example.com/track/TRK-55');
  assert.deepEqual(view.lastEvent, {
    status: 'en_ruta',
    at: new Date('2026-12-18T12:00:00Z'),
    note: 'En camino',
  });
  assert.equal(Object.keys(view).includes('customer'), false);
  assert.equal(Object.keys(view).includes('deliveryAddress'), false);
  assert.equal(Object.keys(view).includes('items'), false);
  assert.doesNotMatch(serialized, /Ana|584141234567|Bella Vista|Pago Móvil|REF-999|Carlos|584249998877|Franela|Nota privada/);

  assert.deepEqual(buildTrackingView({}), {
    orderNumber: '',
    status: 'nuevo',
    deliveryType: 'local',
    zoneName: '',
    shipmentStatus: 'pendiente',
    carrier: '',
    trackingNumber: '',
    trackingUrl: '',
    lastEvent: null,
    dispatchedAt: null,
    deliveredAt: null,
    updatedAt: null,
  });
});

// ─── CRM rules ───────────────────────────────────────────────────────────────

test('phone normalization accepts Venezuelan trunk prefix and validates length', () => {
  assert.equal(normalizePhone('+58 0414-1234567'), '584141234567');
  assert.equal(normalizePhone('0414-1234567'), '584141234567');
  assert.equal(normalizePhone('0424-1234567'), '584241234567');
  assert.equal(normalizePhone('584141234567'), '584141234567');
  assert.equal(normalizePhone('1234567'), '1234567');
  assert.equal(normalizePhone(''), '');
  assert.equal(isValidPhone('+58 414-1234567'), true);
  assert.equal(isValidPhone('123'), false);
  assert.equal(isValidPhone(''), false);
  assert.equal(isValidPhone('1'.repeat(16)), false);
});

test('lead stages normalize Spanish values and legacy English aliases', () => {
  assert.deepEqual(LEAD_STAGES, ['nuevo', 'contactado', 'calificado', 'propuesta', 'negociacion', 'ganado', 'perdido']);
  assert.equal(isLeadStage('ganado'), true);
  assert.equal(isLeadStage('won'), false);
  assert.equal(normalizeLeadStage('Nuevo'), 'nuevo');
  assert.equal(normalizeLeadStage('new'), 'nuevo');
  assert.equal(normalizeLeadStage('interested'), 'contactado');
  assert.equal(normalizeLeadStage('paid'), 'ganado');
  assert.equal(normalizeLeadStage('closed'), 'perdido');
  assert.equal(normalizeLeadStage('perdido'), 'perdido');
  assert.equal(normalizeLeadStage('otro'), null);
  assert.equal(normalizeLeadStage(null), null);
});

test('document types, emails and channels are normalized safely', () => {
  assert.equal(normalizeDocType('Cédula'), 'cedula');
  assert.equal(normalizeDocType('RIF'), 'rif');
  assert.equal(normalizeDocType('Pasaporte'), 'pasaporte');
  assert.equal(normalizeDocType('otro'), 'otro');
  assert.equal(normalizeDocType('inexistente'), '');

  assert.equal(normalizeEmail('  Test@Mail.COM '), 'test@mail.com');
  assert.equal(isValidEmail('ana@example.com'), true);
  assert.equal(isValidEmail('ana@example'), false);
  assert.equal(isValidEmail(''), false);

  const normalized = normalizeChannels([
    { platform: 'Instagram', userId: ' 123 ', username: 'ana' },
    { platform: 'instagram', userId: '123', username: 'duplicado' },
    { platform: 'whatsapp', userId: '584141234567' },
    { platform: 'tiktok', userId: 'x' },
    { platform: 'facebook', userId: '' },
    null,
    'texto',
  ]);
  assert.deepEqual(normalized, [
    { platform: 'instagram', userId: '123', username: 'ana' },
    { platform: 'whatsapp', userId: '584141234567', username: '' },
  ]);
  assert.deepEqual(normalizeChannels(null), []);
  assert.deepEqual(normalizeChannels('no-es-lista'), []);

  const merged = mergeChannels(
    [{ platform: 'instagram', userId: '123', username: 'viejo' }],
    [
      { platform: 'instagram', userId: '123', username: 'nuevo' },
      { platform: 'whatsapp', userId: '584141234567' },
    ]
  );
  assert.deepEqual(merged, [
    { platform: 'instagram', userId: '123', username: 'nuevo' },
    { platform: 'whatsapp', userId: '584141234567', username: '' },
  ]);

  const kept = mergeChannels(
    [{ platform: 'instagram', userId: '123', username: 'conservado' }],
    [{ platform: 'instagram', userId: '123', username: '' }]
  );
  assert.equal(kept[0].username, 'conservado');
});
