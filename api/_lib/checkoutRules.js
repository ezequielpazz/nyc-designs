/**
 * Reglas del checkout que se validan en el servidor (no se confía en el
 * navegador): producto real, stock, costo de envío y cupón.
 *
 * Funciones puras o con dependencias inyectadas, para poder probarlas sin
 * MercadoPago ni Firestore (ver api/_tests/checkout.test.js).
 */

const { EPICK_CONFIG, priceForPostalCode, callEpickProxy } = require('../../config/shipping');

const FIREBASE_PROJECT = 'nyc-designs';
const PRODUCT_FIELDS = ['precio', 'stock', 'tipo', 'nombre', 'peso', 'largo', 'ancho', 'alto'];

// Tope de espera a E-Pick al momento de pagar. Si no contesta a tiempo se usa
// la tabla de zonas: el checkout nunca queda colgado por el correo.
const QUOTE_TIMEOUT_MS = 6000;
// Margen por redondeos entre la cotización que vio el cliente y la de ahora.
const SHIPPING_TOLERANCE = 0.01;

class CheckoutError extends Error {
  constructor(message, status = 400, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

function fsValue(v) {
  if (v == null) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('booleanValue' in v) return v.booleanValue;
  return null;
}

/**
 * Lee del producto solo lo que el checkout necesita (precio, stock, tipo y
 * medidas). Devuelve:
 *   { found: true, ...datos }  producto existente
 *   { found: false }           el producto no existe (404)
 *   null                       no se pudo consultar (red / Firestore caído)
 */
async function fetchProductInfo(productId, { fetchImpl = fetch, apiKey = process.env.FIREBASE_API_KEY } = {}) {
  if (!productId) return { found: false };
  const mask = PRODUCT_FIELDS.map(f => `mask.fieldPaths=${f}`).join('&');
  const url = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT}/databases/(default)/documents/productos/${encodeURIComponent(productId)}?${mask}${apiKey ? `&key=${apiKey}` : ''}`;
  let resp;
  try {
    resp = await fetchImpl(url);
  } catch (_) {
    return null;
  }
  if (resp.status === 404) return { found: false };
  if (!resp.ok) return null;
  const doc = await resp.json();
  const f = doc.fields || {};
  return {
    found: true,
    precio: Number(fsValue(f.precio)),
    stock: fsValue(f.stock),
    tipo: fsValue(f.tipo) === 'virtual' ? 'virtual' : 'fisico',
    nombre: fsValue(f.nombre) || '',
    peso: Number(fsValue(f.peso)) || 0,
    largo: Number(fsValue(f.largo)) || 0,
    ancho: Number(fsValue(f.ancho)) || 0,
    alto: Number(fsValue(f.alto)) || 0
  };
}

/** Unidades disponibles: Infinity si es ilimitado o no se puede saber. */
function availableUnits(stock) {
  if (stock == null || stock === '' || stock === 'ilimitado') return Infinity;
  if (typeof stock === 'string' && stock.toLowerCase() === 'agotado') return 0;
  const n = parseInt(stock, 10);
  return Number.isNaN(n) ? Infinity : Math.max(0, n);
}

/** Mismo armado de paquetes que hace la tienda (buildCartPackages). */
function packageForProduct(info) {
  const D = EPICK_CONFIG.DEFAULT_PACKAGE;
  return {
    sizeWidth:  info && info.ancho > 0 ? info.ancho : D.sizeWidth,
    sizeHeight: info && info.alto  > 0 ? info.alto  : D.sizeHeight,
    sizeDepth:  info && info.largo > 0 ? info.largo : D.sizeDepth,
    weight:     info && info.peso  > 0 ? info.peso  : D.weight
  };
}

/** Elige el servicio más barato de la respuesta de E-Pick (get_rates). */
function pickCheapest(rates) {
  if (!rates) return null;
  if (rates.isValid !== undefined || (rates.price !== undefined && !Array.isArray(rates))) {
    if (rates.isValid === false) return null;
    const price = Number(rates.price ?? rates.cost ?? 0);
    return price ? price : null;
  }
  const list = Array.isArray(rates) ? rates
             : Array.isArray(rates.rates) ? rates.rates
             : Array.isArray(rates.services) ? rates.services
             : Array.isArray(rates.data) ? rates.data
             : null;
  if (!list || !list.length) return null;
  const prices = list
    .map(r => Number(r.price ?? r.cost ?? r.total ?? r.amount ?? r.precio ?? 0))
    .filter(p => p > 0)
    .sort((a, b) => a - b);
  return prices.length ? prices[0] : null;
}

/**
 * Costo de envío esperado para un código postal: E-Pick si contesta a tiempo,
 * si no la tabla de zonas. Devuelve null si el código postal no es válido.
 */
async function expectedShipping(postalCode, packages, { callProxy = callEpickProxy, timeoutMs = QUOTE_TIMEOUT_MS } = {}) {
  const table = priceForPostalCode(postalCode);
  if (!table) return null;
  if (EPICK_CONFIG.SANDBOX_MODE) return { price: table.price, source: 'tabla' };

  let timer;
  const timeout = new Promise(resolve => { timer = setTimeout(() => resolve(null), timeoutMs); });
  try {
    const result = await Promise.race([
      callProxy('get_rates', {
        origZip: EPICK_CONFIG.SENDER.postalCode,
        destZip: postalCode,
        api_key: EPICK_CONFIG.API_KEY,
        Packages: packages && packages.length ? packages : [EPICK_CONFIG.DEFAULT_PACKAGE]
      }).catch(() => null),
      timeout
    ]);
    const live = result && result.ok ? pickCheapest(result.data) : null;
    if (live) return { price: live, source: 'epick' };
  } finally {
    clearTimeout(timer);
  }
  return { price: table.price, source: 'tabla' };
}

/** ¿El costo de envío que mandó el navegador alcanza el esperado? */
function shippingPriceOk(clientPrice, expectedPrice) {
  return Number(clientPrice) >= Number(expectedPrice) * (1 - SHIPPING_TOLERANCE);
}

function toDate(v) {
  if (!v) return null;
  if (typeof v.toDate === 'function') return v.toDate();
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Valida un cupón (documento de la colección `cupones`) y calcula el
 * descuento sobre el subtotal de productos (sin envío). Lanza CheckoutError
 * con el motivo si no se puede usar.
 */
function computeCoupon(coupon, subtotal, now = new Date()) {
  if (!coupon || coupon.active !== true) throw new CheckoutError('El cupón no es válido o está desactivado.');
  const expiry = toDate(coupon.expiry);
  if (expiry && expiry < now) throw new CheckoutError('El cupón está vencido.');
  if (coupon.maxUses && Number(coupon.uses || 0) >= Number(coupon.maxUses)) {
    throw new CheckoutError('El cupón ya no está disponible.');
  }
  const value = Number(coupon.value);
  if (!(value > 0)) throw new CheckoutError('El cupón no es válido.');
  const discount = coupon.type === 'percentage'
    ? Math.round(subtotal * (Math.min(value, 100) / 100))
    : Math.round(value);
  if (discount >= subtotal) {
    throw new CheckoutError('Este cupón cubre todo el pedido. Escribinos por WhatsApp para coordinarlo.');
  }
  return discount;
}

/**
 * Reparte un descuento en pesos entre los ítems (MercadoPago no acepta
 * renglones negativos). Devuelve ítems nuevos cuyo total es exactamente
 * subtotal - descuento cuando hay algún ítem de cantidad 1 donde ajustar el
 * redondeo; si no, la diferencia es de centavos a favor del cliente.
 */
function applyDiscount(items, discount) {
  const subtotal = items.reduce((s, it) => s + it.unit_price * it.quantity, 0);
  if (!(discount > 0) || !(subtotal > 0)) return items.map(it => ({ ...it }));
  const target = subtotal - discount;
  const factor = target / subtotal;
  const out = items.map(it => ({ ...it, unit_price: Math.max(0.01, Math.floor(it.unit_price * factor * 100) / 100) }));
  const got = out.reduce((s, it) => s + it.unit_price * it.quantity, 0);
  const diff = Math.round((target - got) * 100) / 100;
  if (diff !== 0) {
    const single = out.find(it => it.quantity === 1 && it.unit_price + diff > 0);
    if (single) single.unit_price = Math.round((single.unit_price + diff) * 100) / 100;
  }
  return out;
}

module.exports = {
  CheckoutError,
  fetchProductInfo,
  availableUnits,
  packageForProduct,
  pickCheapest,
  expectedShipping,
  shippingPriceOk,
  computeCoupon,
  applyDiscount
};
