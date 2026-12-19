import test from 'node:test';
import assert from 'node:assert/strict';
import DeliveryZone from '../src/models/DeliveryZone.js';
import Order from '../src/models/Order.js';
import * as deliveryService from '../src/services/deliveryService.js';

const OWNER_A = 'a'.repeat(24);
const OWNER_B = 'b'.repeat(24);
const ZONE_ID = 'e'.repeat(24);
const OTHER_ZONE_ID = 'f'.repeat(24);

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
    lean: async () => result,
  };
  return chain;
};

const seedZone = () => ({
  _id: ZONE_ID,
  ownerId: OWNER_A,
  name: 'Maracaibo',
  slug: 'maracaibo',
  type: 'local',
  fee: 0,
  currency: 'USD',
  freeFromAmount: null,
  etaMinDays: 0,
  etaMaxDays: 1,
  coverage: 'Municipio Maracaibo',
  municipalities: [],
  carriers: [],
  needsConfig: true,
  active: true,
  sortOrder: 1,
  notes: '',
});

test('delivery: ensureDefaultZones upserts the 3 seed zones per tenant with fee 0 and needsConfig', async () => {
  let capturedOps = null;
  let findFilter = null;

  await withMocks(
    [
      [DeliveryZone, 'bulkWrite', async (ops) => { capturedOps = ops; return {}; }],
      [DeliveryZone, 'find', (filter) => { findFilter = filter; return queryChain([]); }],
    ],
    async () => {
      const zones = await deliveryService.ensureDefaultZones(OWNER_A);
      assert.deepEqual(zones, []);
      assert.equal(capturedOps.length, 3);
      assert.deepEqual(
        capturedOps.map((op) => op.updateOne.filter.slug),
        ['maracaibo', 'san-francisco', 'nacional']
      );
      for (const op of capturedOps) {
        assert.equal(op.updateOne.upsert, true);
        assert.equal(op.updateOne.filter.ownerId, OWNER_A);
        assert.equal(op.updateOne.update.$setOnInsert.ownerId, OWNER_A);
        assert.equal(op.updateOne.update.$setOnInsert.fee, 0);
        assert.equal(op.updateOne.update.$setOnInsert.needsConfig, true);
        assert.equal(op.updateOne.update.$setOnInsert.currency, 'USD');
      }
      assert.deepEqual(findFilter, { ownerId: OWNER_A });

      await expectHttpError(deliveryService.ensureDefaultZones(''), 400, 'ownerId');
    }
  );
});

test('delivery: listZones hides inactive zones unless includeInactive is true', async () => {
  const zones = [
    { _id: ZONE_ID, ownerId: OWNER_A, slug: 'maracaibo', active: true },
    { _id: OTHER_ZONE_ID, ownerId: OWNER_A, slug: 'antigua', active: false },
  ];

  await withMocks(
    [
      [DeliveryZone, 'bulkWrite', async () => ({})],
      [DeliveryZone, 'find', () => queryChain(zones)],
    ],
    async () => {
      const visible = await deliveryService.listZones({ ownerId: OWNER_A });
      assert.equal(visible.length, 1);
      assert.equal(visible[0].slug, 'maracaibo');

      const all = await deliveryService.listZones({ ownerId: OWNER_A, includeInactive: true });
      assert.equal(all.length, 2);
    }
  );
});

test('delivery: resolveZone finds active zones by slug/name/id for the tenant only', async () => {
  const zone = seedZone();
  const findOneFilters = [];

  await withMocks(
    [
      [DeliveryZone, 'bulkWrite', async () => ({})],
      [DeliveryZone, 'find', () => queryChain([zone])],
      [DeliveryZone, 'findOne', async (filter) => {
        findOneFilters.push(filter);
        return { ...zone };
      }],
    ],
    async () => {
      const byId = await deliveryService.resolveZone({ ownerId: OWNER_A, zoneId: ZONE_ID });
      assert.deepEqual(findOneFilters[0], { ownerId: OWNER_A, active: true, _id: ZONE_ID });
      assert.equal(byId.slug, 'maracaibo');

      const bySlug = await deliveryService.resolveZone({ ownerId: OWNER_A, zoneSlug: 'San Francisco' });
      assert.deepEqual(findOneFilters[1], {
        ownerId: OWNER_A,
        active: true,
        slug: 'san-francisco',
      });
      assert.equal(bySlug.slug, 'maracaibo');

      const byName = await deliveryService.resolveZone({ ownerId: OWNER_A, zoneName: 'Maracaibo' });
      const nameFilter = findOneFilters[2].name;
      assert.equal(findOneFilters[2].ownerId, OWNER_A);
      assert.equal(findOneFilters[2].active, true);
      assert.ok(nameFilter instanceof RegExp);
      assert.equal(nameFilter.test('maracaibo'), true);
      assert.equal(nameFilter.test('Maracaibo '), false);

      // Missing or malformed selectors are rejected before any DB query.
      const callsBefore = findOneFilters.length;
      await expectHttpError(deliveryService.resolveZone({ ownerId: OWNER_A }), 422, 'Debes indicar la zona');
      await expectHttpError(deliveryService.resolveZone({ ownerId: OWNER_A, zoneId: 'abc' }), 422, 'identificador de zona');
      assert.equal(findOneFilters.length, callsBefore);
    }
  );

  await withMocks(
    [
      [DeliveryZone, 'bulkWrite', async () => ({})],
      [DeliveryZone, 'find', () => queryChain([])],
      [DeliveryZone, 'findOne', async (filter) => {
        assert.equal(filter.ownerId, OWNER_B);
        return null;
      }],
    ],
    async () => {
      await expectHttpError(
        deliveryService.resolveZone({ ownerId: OWNER_B, zoneSlug: 'maracaibo' }),
        422,
        'Zona de entrega no encontrada o inactiva'
      );
    }
  );
});

test('delivery: quoteDeliveryFor computes fee and free shipping from the tenant zone', async () => {
  const zone = { ...seedZone(), fee: 2.5, freeFromAmount: 20, needsConfig: false };

  await withMocks(
    [
      [DeliveryZone, 'bulkWrite', async () => ({})],
      [DeliveryZone, 'find', () => queryChain([zone])],
      [DeliveryZone, 'findOne', async (filter) => {
        assert.equal(filter.ownerId, OWNER_A);
        assert.equal(filter._id, ZONE_ID);
        return { ...zone };
      }],
    ],
    async () => {
      const paid = await deliveryService.quoteDeliveryFor({
        ownerId: OWNER_A,
        zoneId: ZONE_ID,
        subtotal: 10,
      });
      assert.equal(paid.deliveryFee, 2.5);
      assert.equal(paid.total, 12.5);
      assert.equal(paid.freeShippingApplied, false);
      assert.equal(paid.zoneName, 'Maracaibo');

      const free = await deliveryService.quoteDeliveryFor({
        ownerId: OWNER_A,
        zoneId: ZONE_ID,
        subtotal: '25',
      });
      assert.equal(free.deliveryFee, 0);
      assert.equal(free.total, 25);
      assert.equal(free.freeShippingApplied, true);

      await expectHttpError(
        deliveryService.quoteDeliveryFor({ ownerId: OWNER_A, zoneId: ZONE_ID, subtotal: -1 }),
        422,
        'subtotal'
      );
      await expectHttpError(
        deliveryService.quoteDeliveryFor({ ownerId: OWNER_A, zoneId: ZONE_ID, subtotal: 'mucho' }),
        422,
        'subtotal'
      );
    }
  );
});

test('delivery: createZone normalizes fields, defaults and validates ranges', async () => {
  let createdDoc = null;
  let duplicateFilter = null;

  await withMocks(
    [
      [DeliveryZone, 'findOne', async (filter) => { duplicateFilter = filter; return null; }],
      [DeliveryZone, 'create', async (doc) => { createdDoc = doc; return { ...doc, _id: ZONE_ID }; }],
    ],
    async () => {
      const zone = await deliveryService.createZone({
        ownerId: OWNER_A,
        input: {
          name: 'Costa Oriental',
          type: 'nacional',
          fee: '4.5',
          etaMinDays: 1,
          etaMaxDays: 3,
          municipalities: ['Cabimas', 'cabimas', 'Ciudad Ojeda'],
          carriers: 'MRW, Zoom',
        },
      });

      assert.equal(duplicateFilter.ownerId, OWNER_A);
      assert.equal(duplicateFilter.slug, 'costa-oriental');
      assert.equal(zone.ownerId, OWNER_A);
      assert.equal(zone.name, 'Costa Oriental');
      assert.equal(zone.slug, 'costa-oriental');
      assert.equal(zone.type, 'nacional');
      assert.equal(zone.fee, 4.5);
      assert.equal(zone.currency, 'USD');
      assert.equal(zone.freeFromAmount, null);
      assert.equal(zone.needsConfig, false);
      assert.equal(zone.active, true);
      assert.deepEqual(zone.municipalities, ['Cabimas', 'Ciudad Ojeda']);
      assert.deepEqual(zone.carriers, ['MRW', 'Zoom']);
      assert.ok(createdDoc);

      // Invalid payloads never reach the database.
      const invalidInputs = [
        [{ name: 'X', type: 'internacional' }, 'tipo de zona'],
        [{ name: 'X', fee: -1 }, 'fee'],
        [{ name: 'X', etaMinDays: 3, etaMaxDays: 1 }, 'etaMaxDays'],
        [{ name: 'X', currency: 'dolares' }, 'moneda'],
        [{ name: '   ' }, 'nombre de la zona'],
        [{ name: 'X', active: 'quizas' }, 'verdadero o falso'],
        [{ name: 'X', freeFromAmount: -5 }, 'freeFromAmount'],
      ];
      for (const [input, fragment] of invalidInputs) {
        await expectHttpError(
          deliveryService.createZone({ ownerId: OWNER_A, input }),
          422,
          fragment
        );
      }
    }
  );

  await withMocks(
    [
      [DeliveryZone, 'findOne', async () => ({ _id: OTHER_ZONE_ID })],
      [DeliveryZone, 'create', async () => { throw new Error('No debería crear un slug duplicado.'); }],
    ],
    async () => {
      await expectHttpError(
        deliveryService.createZone({ ownerId: OWNER_A, input: { name: 'Maracaibo', fee: 3 } }),
        409,
        'Ya existe una zona de entrega con ese identificador'
      );
    }
  );
});

test('delivery: updateZone edits a seed zone, clears needsConfig and regenerates slug on rename', async () => {
  let saves = 0;
  const zone = { ...seedZone(), save: async () => { saves += 1; } };
  const findOneCalls = [];

  await withMocks(
    [
      [DeliveryZone, 'findOne', async (filter) => {
        findOneCalls.push(filter);
        return filter._id === ZONE_ID && filter.ownerId === OWNER_A ? zone : null;
      }],
    ],
    async () => {
      const updated = await deliveryService.updateZone({
        ownerId: OWNER_A,
        zoneId: ZONE_ID,
        updates: {
          fee: 3,
          freeFromAmount: 25,
          coverage: 'Maracaibo urbano',
          carriers: ['Motorizado'],
        },
      });

      assert.equal(findOneCalls[0].ownerId, OWNER_A);
      assert.equal(updated.fee, 3);
      assert.equal(updated.freeFromAmount, 25);
      assert.equal(updated.needsConfig, false);
      assert.equal(updated.coverage, 'Maracaibo urbano');
      assert.deepEqual(updated.carriers, ['Motorizado']);
      assert.equal(updated.name, 'Maracaibo');
      assert.equal(updated.slug, 'maracaibo');
      assert.equal(updated.etaMinDays, 0);
      assert.equal(updated.etaMaxDays, 1);
      assert.equal(saves, 1);
    }
  );

  // Renaming a zone regenerates the slug and checks for duplicates within the tenant.
  const renameCalls = [];
  const renameZone = { ...seedZone(), save: async () => { saves += 100; } };
  await withMocks(
    [
      [DeliveryZone, 'findOne', async (filter) => {
        renameCalls.push(filter);
        if (filter._id === ZONE_ID) return renameZone;
        return null;
      }],
    ],
    async () => {
      const updated = await deliveryService.updateZone({
        ownerId: OWNER_A,
        zoneId: ZONE_ID,
        updates: { name: 'Maracaibo Norte' },
      });
      assert.equal(updated.slug, 'maracaibo-norte');
      assert.deepEqual(renameCalls[1], {
        ownerId: OWNER_A,
        slug: 'maracaibo-norte',
        _id: { $ne: ZONE_ID },
      });
    }
  );

  await withMocks(
    [
      [DeliveryZone, 'findOne', async (filter) => {
        if (filter._id === ZONE_ID) return { ...seedZone(), save: async () => {} };
        return { _id: OTHER_ZONE_ID };
      }],
    ],
    async () => {
      await expectHttpError(
        deliveryService.updateZone({
          ownerId: OWNER_A,
          zoneId: ZONE_ID,
          updates: { name: 'San Francisco' },
        }),
        409,
        'Ya existe una zona de entrega'
      );
    }
  );

  // ETA ranges are checked against the stored values.
  await withMocks(
    [
      [DeliveryZone, 'findOne', async (filter) =>
        filter._id === ZONE_ID && filter.ownerId === OWNER_A
          ? { ...seedZone(), save: async () => {} }
          : null
      ],
    ],
    async () => {
      await expectHttpError(
        deliveryService.updateZone({
          ownerId: OWNER_A,
          zoneId: ZONE_ID,
          updates: { etaMinDays: 3 },
        }),
        422,
        'etaMaxDays'
      );
      await expectHttpError(
        deliveryService.updateZone({
          ownerId: OWNER_B,
          zoneId: ZONE_ID,
          updates: { fee: 1 },
        }),
        404,
        'Zona de entrega no encontrada'
      );
    }
  );
});

test('delivery: deleteZone refuses zones with open orders and deletes otherwise', async () => {
  let deleted = 0;
  const zone = { ...seedZone(), deleteOne: async () => { deleted += 1; } };
  let countFilter = null;

  await withMocks(
    [
      [DeliveryZone, 'findOne', async () => zone],
      [Order, 'countDocuments', async (filter) => { countFilter = filter; return 2; }],
    ],
    async () => {
      await expectHttpError(
        deliveryService.deleteZone({ ownerId: OWNER_A, zoneId: ZONE_ID }),
        409,
        'No se puede eliminar la zona'
      );
      assert.deepEqual(countFilter, {
        ownerId: OWNER_A,
        zoneId: ZONE_ID,
        status: { $nin: ['entregado', 'cancelado', 'devuelto'] },
      });
      assert.equal(deleted, 0);
    }
  );

  await withMocks(
    [
      [DeliveryZone, 'findOne', async () => zone],
      [Order, 'countDocuments', async () => 0],
    ],
    async () => {
      const result = await deliveryService.deleteZone({ ownerId: OWNER_A, zoneId: ZONE_ID });
      assert.deepEqual(result, { deleted: true });
      assert.equal(deleted, 1);
    }
  );
});
