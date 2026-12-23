const mercadopago = require('mercadopago');
const { rateLimit, clientKey } = require('./_lib/rateLimit');
const { getDb, admin } = require('./_lib/firestoreAdmin');

const client = new mercadopago.MercadoPagoConfig({
  accessToken: process.env.MP_ACCESS_TOKEN
});

const preference = new mercadopago.Preference(client);

const rules = require('./_lib/checkoutRules');
const { CheckoutError } = rules;

/**
 * Busca un cupón activo por código. Devuelve { id, ...datos } o null.
 */
async function findCoupon(code) {
  const snap = await getDb().collection('cupones')
    .where('code', '==', code)
    .limit(1)
    .get();
  if (snap.empty) return null;
  return { id: snap.docs[0].id, ...snap.docs[0].data() };
}

const ALLOWED_ORIGINS = [
  'https://nycdesigns.com.ar',
  'https://www.nycdesigns.com.ar',
  'https://nyc-designs.vercel.app'
];

// Rate limit shape — backed by Upstash if configured, else in-memory.
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX = 8; // a real human won't try to pay 8 times in 60s

module.exports = async (req, res) => {
  const origin = req.headers.origin;
  if (ALLOWED_ORIGINS.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
  }
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // Reject requests from unknown origins (defense in depth, beyond CORS)
  if (origin && !ALLOWED_ORIGINS.includes(origin)) {
    return res.status(403).json({ error: 'Origen no permitido' });
  }

  // Distributed rate limit per IP. With Upstash configured the counter is
  // shared across every Vercel instance, so 12 quick requests from the same
  // IP are actually blocked at the 9th — not just within a single warm box.
  const ip = clientKey(req);
  const rl = await rateLimit({
    bucket: 'create-preference',
    key: ip,
    max: RATE_LIMIT_MAX,
    windowMs: RATE_LIMIT_WINDOW_MS
  });
  res.setHeader('X-RateLimit-Limit', String(RATE_LIMIT_MAX));
  res.setHeader('X-RateLimit-Remaining', String(rl.remaining));
  if (!rl.ok) {
    res.setHeader('Retry-After', String(Math.ceil((rl.resetAt - Date.now()) / 1000)));
    return res.status(429).json({ error: 'Demasiadas solicitudes. Intentá en un minuto.' });
  }

  // Limit body size implicitly: reject obviously malicious payloads
  const bodyStr = JSON.stringify(req.body || {});
  if (bodyStr.length > 50_000) {
    return res.status(413).json({ error: 'Payload demasiado grande' });
  }

  try {
    const { items, payer, external_reference, checkout_data, coupon_code } = req.body;

    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'Items inválidos' });
    }

    // ---- Productos: precio, existencia y stock se validan en el servidor ----
    let productItems = [];
    let shippingClientPrice = null;
    const infoById = new Map();   // una sola consulta por producto
    const unitsById = new Map();
    const packages = [];
    let allVirtual = true;

    for (const item of items) {
      const qty = Number(item.quantity);
      if (!qty || qty <= 0 || !Number.isInteger(qty)) {
        return res.status(400).json({ error: `Cantidad inválida para: ${item.title}` });
      }

      // El envío es un renglón especial: se valida más abajo contra la cotización.
      if (item.id === 'shipping') {
        shippingClientPrice = Number(item.unit_price);
        continue;
      }

      const id = String(item.id || '');
      if (!infoById.has(id)) infoById.set(id, await rules.fetchProductInfo(id));
      const info = infoById.get(id);
      const title = String(item.title || 'Producto').substring(0, 256);

      // El producto ya no existe (carrito viejo) o el id fue inventado.
      if (info && info.found === false) {
        return res.status(400).json({ error: `"${title}" ya no está disponible. Quitalo del carrito para continuar.` });
      }

      let unitPrice;
      if (info === null) {
        // No se pudo consultar Firestore: se usa el precio del navegador, con tope.
        unitPrice = Number(item.unit_price);
        if (!unitPrice || unitPrice <= 0 || unitPrice > 1000000) {
          return res.status(400).json({ error: `Precio inválido para: ${title}` });
        }
        allVirtual = false;
      } else {
        unitPrice = info.precio;
        if (!unitPrice || unitPrice <= 0 || unitPrice > 1000000) {
          return res.status(400).json({ error: `Precio inválido en base de datos para: ${title}` });
        }
        unitsById.set(id, (unitsById.get(id) || 0) + qty);
        const disponibles = rules.availableUnits(info.stock);
        if (unitsById.get(id) > disponibles) {
          return res.status(400).json({
            error: disponibles === 0
              ? `"${title}" está sin stock. Quitalo del carrito para continuar.`
              : `De "${title}" quedan ${disponibles} unidad(es). Ajustá el carrito para continuar.`
          });
        }
        if (info.tipo !== 'virtual') allVirtual = false;
      }

      for (let i = 0; i < qty; i++) packages.push(rules.packageForProduct(info));
      productItems.push({ id, title, quantity: qty, unit_price: unitPrice, currency_id: 'ARS' });
    }

    if (productItems.length === 0) {
      return res.status(400).json({ error: 'Items inválidos' });
    }

    // ---- Envío: el costo se contrasta con la cotización del servidor ----
    const wantsDelivery = checkout_data && checkout_data.shipping_type === 'delivery';
    let shippingItem = null;
    if (shippingClientPrice !== null || (wantsDelivery && !allVirtual)) {
      if (!shippingClientPrice || shippingClientPrice <= 0 || shippingClientPrice > 50000) {
        return res.status(400).json({ error: 'Calculá el costo de envío con tu código postal antes de pagar.' });
      }
      const expected = await rules.expectedShipping(checkout_data && checkout_data.postal_code, packages);
      if (!expected) {
        return res.status(400).json({ error: 'Revisá el código postal del envío y volvé a calcularlo.' });
      }
      if (!rules.shippingPriceOk(shippingClientPrice, expected.price)) {
        return res.status(409).json({
          error: `El costo de envío se actualizó a $${Math.round(expected.price).toLocaleString('es-AR')}. Volvé a calcularlo para continuar.`,
          shipping_price: expected.price
        });
      }
      shippingItem = { id: 'shipping', title: 'Envío a domicilio', quantity: 1, unit_price: shippingClientPrice, currency_id: 'ARS' };
    }

    // ---- Cupón: se valida y se aplica acá, no en el navegador ----
    let couponApplied = null;
    const couponCode = String(coupon_code || '').trim().toUpperCase().substring(0, 40);
    if (couponCode) {
      let coupon;
      try {
        coupon = await findCoupon(couponCode);
      } catch (couponErr) {
        console.error('coupon lookup failed:', couponErr.message);
        return res.status(400).json({ error: 'No pudimos validar el cupón. Probá de nuevo en un momento o quitá el cupón.' });
      }
      const subtotal = productItems.reduce((s, it) => s + it.unit_price * it.quantity, 0);
      const discount = rules.computeCoupon(coupon, subtotal);
      productItems = rules.applyDiscount(productItems, discount);
      couponApplied = { id: coupon.id, code: couponCode, discount };
    }

    const validatedItems = shippingItem ? [...productItems, shippingItem] : productItems;

    // ---- Checkout data → metadata (NO external_reference) ----
    // external_reference tiene un límite de 256 caracteres en MercadoPago.
    // Antes metíamos ahí todo el JSON (cliente + dirección + paquetes), que
    // llegaba a ~380 chars: la preferencia se creaba igual pero el checkout
    // fallaba con CPT01 al momento de pagar. `metadata` es el campo que MP
    // provee justamente para datos propios del comercio y admite objetos.
    let checkoutMeta = checkout_data && typeof checkout_data === 'object'
      ? checkout_data
      : null;
    if (!checkoutMeta && external_reference) {
      // Compatibilidad con el front viejo, que mandaba el JSON embebido.
      try { checkoutMeta = JSON.parse(external_reference); } catch (_) { checkoutMeta = null; }
    }

    if (couponApplied) {
      checkoutMeta = { ...(checkoutMeta || {}), coupon: couponApplied };
    }

    // Referencia corta y segura (siempre bajo el límite de MP).
    const shortRef = `order_${Date.now()}`;

    const preferenceData = {
      items: validatedItems,
      // Solo nombre + email. El teléfono se omite a propósito: MP lo espera
      // como { area_code, number } y mandarlo como { number: "1160490630" }
      // hacía fallar el checkout. El teléfono viaja en metadata para nosotros.
      payer: payer ? {
        name: payer.name,
        email: payer.email
      } : undefined,
      back_urls: {
        success: 'https://nycdesigns.com.ar/?status=approved',
        failure: 'https://nycdesigns.com.ar/?status=failure',
        pending: 'https://nycdesigns.com.ar/?status=pending'
      },
      auto_return: 'approved',
      // Webhook por preferencia: MP notifica cada evento de pago directo a
      // nuestra API, sin depender de la config del panel de MP.
      notification_url: 'https://nycdesigns.com.ar/api/webhook',
      external_reference: shortRef,
      metadata: checkoutMeta || undefined,
      statement_descriptor: 'NYC DESIGNS'
    };

    const response = await preference.create({ body: preferenceData });

    // Resiliencia: guardamos el checkout en Firestore ANTES de pagar, indexado
    // por external_reference. Así, si MercadoPago nos bloquea la LECTURA del
    // pago (payment.get), igual podemos armar el pedido y mandar los emails a
    // partir de estos datos (los toma /api/confirm-order al volver el cliente).
    // Los precios ya vienen validados contra Firestore, así que no se pueden
    // manipular. Fire-and-forget: si falla, el flujo normal por webhook sigue.
    try {
      const total = validatedItems.reduce(
        (sum, it) => sum + (Number(it.unit_price) || 0) * (Number(it.quantity) || 1), 0
      );
      await getDb().collection('checkouts_pendientes').doc(shortRef).set({
        external_reference: shortRef,
        preference_id: response.id,
        items: validatedItems,
        total,
        customer: checkoutMeta?.customer || (payer ? { name: payer.name, email: payer.email } : {}),
        shipping_type: checkoutMeta?.shipping_type || 'pickup',
        postal_code: checkoutMeta?.postal_code || '',
        address: checkoutMeta?.address || null,
        packages: Array.isArray(checkoutMeta?.packages) ? checkoutMeta.packages : null,
        coupon: couponApplied,
        created_at: admin.firestore.FieldValue.serverTimestamp()
      });
    } catch (persistErr) {
      console.error('checkout persist skipped:', persistErr.message);
    }

    return res.status(200).json({
      id: response.id,
      init_point: response.init_point,
      external_reference: shortRef
    });

  } catch (error) {
    if (error instanceof CheckoutError) {
      return res.status(error.status).json({ error: error.message, ...error.extra });
    }
    console.error('Error creating preference:', error);
    return res.status(500).json({
      error: 'Error al crear preferencia de pago',
      details: error.message
    });
  }
};
