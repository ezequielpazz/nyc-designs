/**
 * Pruebas de /api/confirm-order: no se arma un pedido con un pago que no
 * existe o que pertenece a otro checkout.
 * Correr con:  node --test api/_tests/
 */
const test = require('node:test');
const assert = require('node:assert');
const Module = require('node:module');

let paymentGet;          // lo define cada prueba
let created;             // pedidos "creados"
const realLoad = Module._load;
Module._load = function (request) {
  if (request === 'mercadopago') {
    return { MercadoPagoConfig: class {}, Payment: class { get(args) { return paymentGet(args); } } };
  }
  if (request.endsWith('_lib/firestoreAdmin')) {
    return { getDb: () => ({ collection: () => ({ doc: (ref) => ({ get: async () => (
      ref === 'order_1' ? { exists: true, data: () => ({ external_reference: 'order_1', total: 17800, items: [] }) } : { exists: false }) }) }) }) };
  }
  if (request === './webhook') {
    return { orderExistsForPayment: async () => false,
      processCheckoutOrder: async (args) => { created.push(args); return { skipped: false }; } };
  }
  return realLoad.apply(this, arguments);
};
const handler = require('../confirm-order');

async function call(body) {
  created = [];
  const res = { statusCode: 200, body: null, setHeader() {}, status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; }, end() { return this; } };
  await handler({ method: 'POST', headers: {}, body }, res);
  return res;
}
const base = { external_reference: 'order_1', payment_id: '123456789', status: 'approved' };

test('pago aprobado y del mismo checkout: crea el pedido', async () => {
  paymentGet = async () => ({ status: 'approved', external_reference: 'order_1', transaction_amount: 17800 });
  const r = await call(base);
  assert.equal(created.length, 1);
  assert.equal(r.body.ok, true);
  assert.ok(created[0].paymentData);
});

test('payment_id inexistente (MP responde 404): NO crea el pedido', async () => {
  paymentGet = async () => { const e = new Error('Payment not found'); e.status = 404; throw e; };
  const r = await call(base);
  assert.equal(created.length, 0);
  assert.equal(r.body.reason, 'payment_not_found');
});

test('404 informado dentro de cause: NO crea el pedido', async () => {
  paymentGet = async () => { throw { message: 'resource not found', cause: [{ code: 2000, description: 'Payment not found' }] }; };
  await call(base);
  assert.equal(created.length, 0);
});

test('pago real pero de otro checkout: NO crea el pedido', async () => {
  paymentGet = async () => ({ status: 'approved', external_reference: 'order_OTRO', transaction_amount: 1000 });
  const r = await call(base);
  assert.equal(created.length, 0);
  assert.equal(r.body.reason, 'payment_mismatch');
});

test('MP rechazó el pago: NO crea el pedido', async () => {
  paymentGet = async () => ({ status: 'rejected', external_reference: 'order_1' });
  await call(base);
  assert.equal(created.length, 0);
});

test('MP no deja leer el pago (bloqueo de credenciales): se conserva el respaldo', async () => {
  paymentGet = async () => { const e = new Error('Unauthorized use of live credentials'); e.status = 401; throw e; };
  await call(base);
  assert.equal(created.length, 1);
  assert.equal(created[0].paymentData, null);
});

test('payment_id que no es numérico: se rechaza', async () => {
  paymentGet = async () => { throw new Error('no debería llamarse'); };
  const r = await call({ ...base, payment_id: 'fake-123' });
  assert.equal(r.statusCode, 400);
  assert.equal(created.length, 0);
});
