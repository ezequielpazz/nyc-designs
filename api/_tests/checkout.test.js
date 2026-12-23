/**
 * Pruebas del checkout (sin MercadoPago ni Firestore reales).
 * Correr con:  node --test api/_tests/
 */
const test = require('node:test');
const assert = require('node:assert');
const Module = require('node:module');

process.env.EPICK_LIVE = '1';
process.env.EPICK_API_KEY = 'test-key';

const rules = require('../_lib/checkoutRules');
// Las reales, antes de que las pruebas del handler las reemplacen por dobles.
const realExpectedShipping = rules.expectedShipping;
const realFetchProductInfo = rules.fetchProductInfo;

// ---------- reglas puras ----------
test('stock: ilimitado, texto, número y agotado', () => {
  assert.equal(rules.availableUnits('ilimitado'), Infinity);
  assert.equal(rules.availableUnits('2'), 2);
  assert.equal(rules.availableUnits(0), 0);
  assert.equal(rules.availableUnits('agotado'), 0);
  assert.equal(rules.availableUnits(undefined), Infinity);
});

test('cupón porcentaje y fijo', () => {
  assert.equal(rules.computeCoupon({ active: true, type: 'percentage', value: 10 }, 20000), 2000);
  assert.equal(rules.computeCoupon({ active: true, type: 'fixed', value: 1500 }, 20000), 1500);
});

test('cupón inactivo, vencido, agotado o que cubre todo: se rechaza', () => {
  const now = new Date('2026-12-23');
  assert.throws(() => rules.computeCoupon({ active: false, type: 'percentage', value: 10 }, 1000, now));
  assert.throws(() => rules.computeCoupon(null, 1000, now));
  assert.throws(() => rules.computeCoupon({ active: true, type: 'percentage', value: 10, expiry: new Date('2026-12-01') }, 1000, now));
  // Timestamp de Firestore (objeto con toDate)
  assert.throws(() => rules.computeCoupon({ active: true, type: 'percentage', value: 10, expiry: { toDate: () => new Date('2026-12-01') } }, 1000, now));
  assert.throws(() => rules.computeCoupon({ active: true, type: 'percentage', value: 10, maxUses: 5, uses: 5 }, 1000, now));
  assert.throws(() => rules.computeCoupon({ active: true, type: 'fixed', value: 5000 }, 4500, now));
  // vigente: no lanza
  assert.equal(rules.computeCoupon({ active: true, type: 'percentage', value: 10, expiry: new Date('2027-01-01'), maxUses: 5, uses: 4 }, 1000, now), 100);
});

test('el descuento repartido da el total exacto', () => {
  const items = [
    { id: 'a', quantity: 1, unit_price: 4500 },
    { id: 'b', quantity: 1, unit_price: 4500 },
    { id: 'c', quantity: 1, unit_price: 22335 }
  ];
  for (const d of [1, 333, 1500, 3133, 31334]) {
    const out = rules.applyDiscount(items, d);
    const total = out.reduce((s, it) => s + it.unit_price * it.quantity, 0);
    assert.equal(Math.round(total * 100), (31335 - d) * 100, `descuento ${d}`);
    assert.ok(out.every(it => it.unit_price > 0));
  }
  // sin descuento no cambia nada
  assert.deepEqual(rules.applyDiscount(items, 0), items);
});

test('envío: acepta igual o mayor, rechaza menor', () => {
  assert.ok(rules.shippingPriceOk(10020, 10020));
  assert.ok(rules.shippingPriceOk(10000, 10020));   // dentro del 1 %
  assert.ok(rules.shippingPriceOk(12000, 10020));
  assert.ok(!rules.shippingPriceOk(2500, 10020));
  assert.ok(!rules.shippingPriceOk(1, 10020));
});

test('cotización esperada: E-Pick si responde, tabla si falla o tarda', async () => {
  const ok = await realExpectedShipping('1425', [], { callProxy: async () => ({ ok: true, data: { isValid: true, price: 10020 } }) });
  assert.deepEqual(ok, { price: 10020, source: 'epick' });
  const falla = await realExpectedShipping('1425', [], { callProxy: async () => ({ ok: false, error: 'x' }) });
  assert.deepEqual(falla, { price: 2500, source: 'tabla' });
  const lenta = await realExpectedShipping('1425', [], { callProxy: () => new Promise(() => {}), timeoutMs: 30 });
  assert.deepEqual(lenta, { price: 2500, source: 'tabla' });
  assert.equal(await realExpectedShipping('abc', []), null);
});

test('lectura de producto: encontrado, inexistente y sin conexión', async () => {
  const doc = { fields: { precio: { integerValue: '4500' }, stock: { stringValue: '2' }, tipo: { stringValue: 'virtual' }, peso: { doubleValue: 0.5 } } };
  const found = await realFetchProductInfo('x', { fetchImpl: async () => ({ ok: true, status: 200, json: async () => doc }) });
  assert.equal(found.found, true); assert.equal(found.precio, 4500); assert.equal(found.stock, '2'); assert.equal(found.tipo, 'virtual');
  const nf = await realFetchProductInfo('x', { fetchImpl: async () => ({ ok: false, status: 404 }) });
  assert.deepEqual(nf, { found: false });
  assert.equal(await realFetchProductInfo('x', { fetchImpl: async () => { throw new Error('red'); } }), null);
  assert.equal(await realFetchProductInfo('x', { fetchImpl: async () => ({ ok: false, status: 500 }) }), null);
});

// ---------- create-preference completo, con dobles ----------
const PRODUCTS = {
  taza:    { found: true, precio: 17800, stock: 'ilimitado', tipo: 'fisico', peso: 0, largo: 0, ancho: 0, alto: 0 },
  sticker: { found: true, precio: 4500,  stock: '1',         tipo: 'fisico', peso: 0, largo: 0, ancho: 0, alto: 0 },
  kit:     { found: true, precio: 2000,  stock: 'ilimitado', tipo: 'virtual', peso: 0, largo: 0, ancho: 0, alto: 0 },
  vacio:   { found: true, precio: 4500,  stock: 0,           tipo: 'fisico', peso: 0, largo: 0, ancho: 0, alto: 0 }
};
const COUPONS = { NYC10: { active: true, type: 'percentage', value: 10, uses: 0 } };
let lastPreference, lastCheckout;

rules.fetchProductInfo = async (id) => PRODUCTS[id] || { found: false };
rules.expectedShipping = async (cp) => (/^\d{4}$/.test(String(cp || '')) ? { price: 10020, source: 'epick' } : null);

const realLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'mercadopago') {
    return {
      MercadoPagoConfig: class {},
      Preference: class { async create({ body }) { lastPreference = body; return { id: 'pref_1', init_point: 'https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=pref_1' }; } },
      Payment: class {}
    };
  }
  if (request.endsWith('_lib/rateLimit')) {
    return { rateLimit: async () => ({ ok: true, remaining: 7, resetAt: Date.now() }), clientKey: () => 'ip' };
  }
  if (request.endsWith('_lib/firestoreAdmin')) {
    const db = {
      collection: (name) => ({
        where: (_f, _op, code) => ({ limit: () => ({ get: async () => {
          const c = COUPONS[code];
          return c ? { empty: false, docs: [{ id: 'cup_' + code, data: () => c }] } : { empty: true, docs: [] };
        } }) }),
        doc: () => ({ set: async (d) => { if (name === 'checkouts_pendientes') lastCheckout = d; } })
      })
    };
    return { getDb: () => db, admin: { firestore: { FieldValue: { serverTimestamp: () => 'ts' } } } };
  }
  return realLoad.apply(this, arguments);
};
const handler = require('../create-preference');

async function call(body) {
  lastPreference = null; lastCheckout = null;
  const res = { statusCode: 200, headers: {}, body: null,
    setHeader(k, v) { this.headers[k] = v; }, status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; }, end() { return this; } };
  await handler({ method: 'POST', headers: { origin: 'https://nycdesigns.com.ar' }, body }, res);
  return res;
}
const item = (id, price = 1) => ({ id, title: id, quantity: 1, unit_price: price });
const ship = (price) => ({ id: 'shipping', title: 'Envío', quantity: 1, unit_price: price });
const total = () => lastPreference.items.reduce((s, it) => s + it.unit_price * it.quantity, 0);

test('retiro: cobra el precio real aunque el navegador mande otro', async () => {
  const r = await call({ items: [item('taza', 1)], payer: { name: 'A', email: 'a@a.com' }, checkout_data: { shipping_type: 'pickup' } });
  assert.equal(r.statusCode, 200);
  assert.equal(total(), 17800);
  assert.equal(lastCheckout.total, 17800);
});

test('producto inexistente o inventado: se rechaza', async () => {
  const r = await call({ items: [item('inventado', 1)], checkout_data: { shipping_type: 'pickup' } });
  assert.equal(r.statusCode, 400);
  assert.match(r.body.error, /ya no está disponible/);
  assert.equal(lastPreference, null);
});

test('sin stock o más unidades que el stock: se rechaza', async () => {
  let r = await call({ items: [item('vacio')], checkout_data: { shipping_type: 'pickup' } });
  assert.equal(r.statusCode, 400); assert.match(r.body.error, /sin stock/);
  r = await call({ items: [item('sticker'), item('sticker')], checkout_data: { shipping_type: 'pickup' } });
  assert.equal(r.statusCode, 400); assert.match(r.body.error, /quedan 1/);
  r = await call({ items: [item('sticker')], checkout_data: { shipping_type: 'pickup' } });
  assert.equal(r.statusCode, 200);
});

test('envío a domicilio: precio correcto pasa, rebajado no, y sin envío no', async () => {
  let r = await call({ items: [item('taza'), ship(10020)], checkout_data: { shipping_type: 'delivery', postal_code: '1425' } });
  assert.equal(r.statusCode, 200); assert.equal(total(), 27820);
  r = await call({ items: [item('taza'), ship(1)], checkout_data: { shipping_type: 'delivery', postal_code: '1425' } });
  assert.equal(r.statusCode, 409); assert.equal(r.body.shipping_price, 10020); assert.equal(lastPreference, null);
  r = await call({ items: [item('taza')], checkout_data: { shipping_type: 'delivery', postal_code: '1425' } });
  assert.equal(r.statusCode, 400); assert.match(r.body.error, /costo de envío/);
  r = await call({ items: [item('taza'), ship(10020)], checkout_data: { shipping_type: 'delivery', postal_code: '' } });
  assert.equal(r.statusCode, 400);
});

test('producto digital con "envío" marcado: no exige envío', async () => {
  const r = await call({ items: [item('kit')], checkout_data: { shipping_type: 'delivery', postal_code: '' } });
  assert.equal(r.statusCode, 200); assert.equal(total(), 2000);
});

test('cupón: descuenta en MercadoPago, no toca el envío y queda registrado', async () => {
  const r = await call({ items: [item('taza'), item('sticker'), ship(10020)], coupon_code: 'nyc10',
    checkout_data: { shipping_type: 'delivery', postal_code: '1425', customer: { name: 'A' } } });
  assert.equal(r.statusCode, 200);
  assert.equal(Math.round(total()), 22300 - 2230 + 10020);
  assert.equal(lastPreference.items.find(i => i.id === 'shipping').unit_price, 10020);
  assert.deepEqual(lastPreference.metadata.coupon, { id: 'cup_NYC10', code: 'NYC10', discount: 2230 });
  assert.deepEqual(lastCheckout.coupon, { id: 'cup_NYC10', code: 'NYC10', discount: 2230 });
});

test('cupón inexistente: se rechaza con mensaje claro', async () => {
  const r = await call({ items: [item('taza')], coupon_code: 'NOEXISTE', checkout_data: { shipping_type: 'pickup' } });
  assert.equal(r.statusCode, 400); assert.match(r.body.error, /cupón/i); assert.equal(lastPreference, null);
});

test('sin cupón: el pedido no lleva cupón', async () => {
  const r = await call({ items: [item('taza')], checkout_data: { shipping_type: 'pickup' } });
  assert.equal(r.statusCode, 200); assert.equal(lastCheckout.coupon, null);
  assert.equal(lastPreference.metadata.coupon, undefined);
});
