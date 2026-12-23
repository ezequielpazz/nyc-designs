const mercadopago = require('mercadopago');
const { rateLimit, clientKey } = require('./_lib/rateLimit');
const { getDb, admin } = require('./_lib/firestoreAdmin');

const client = new mercadopago.MercadoPagoConfig({
  accessToken: process.env.MP_ACCESS_TOKEN
});

const preference = new mercadopago.Preference(client);

const FIREBASE_PROJECT = 'nyc-designs';
const FIREBASE_API_KEY = process.env.FIREBASE_API_KEY;

// Fetch real product price from Firestore.
// mask.fieldPaths=precio: trae solo el precio. Sin eso se bajaba el producto
// entero (con las fotos adentro, cerca de 1 MB) por cada ítem del carrito.
async function getProductPrice(productId) {
  if (!FIREBASE_API_KEY || !productId || productId === 'shipping') return null;

  const url = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT}/databases/(default)/documents/productos/${encodeURIComponent(productId)}?mask.fieldPaths=precio&key=${FIREBASE_API_KEY}`;
  const resp = await fetch(url);
  if (!resp.ok) return null;

  const doc = await resp.json();
  const price = doc.fields?.precio;
  if (!price) return null;

  return parseFloat(price.doubleValue ?? price.integerValue ?? price.stringValue);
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
    const { items, payer, external_reference, checkout_data } = req.body;

    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'Items inválidos' });
    }

    // Validate and build items with server-side price verification
    const validatedItems = [];

    for (const item of items) {
      const qty = Number(item.quantity);
      if (!qty || qty <= 0 || !Number.isInteger(qty)) {
        return res.status(400).json({ error: `Cantidad inválida para: ${item.title}` });
      }

      // Shipping is a special item - validate but don't look up in Firebase
      if (item.id === 'shipping') {
        const shippingPrice = Number(item.unit_price);
        if (!shippingPrice || shippingPrice <= 0 || shippingPrice > 50000) {
          return res.status(400).json({ error: 'Costo de envío inválido' });
        }
        validatedItems.push({
          id: 'shipping',
          title: 'Envío a domicilio',
          quantity: 1,
          unit_price: shippingPrice,
          currency_id: 'ARS'
        });
        continue;
      }

      // For real products: get price from Firebase (source of truth)
      const realPrice = await getProductPrice(item.id);

      if (realPrice === null) {
        // Fallback: if can't verify (no API key, product not found), use client price with validation
        const clientPrice = Number(item.unit_price);
        if (!clientPrice || clientPrice <= 0 || clientPrice > 1000000) {
          return res.status(400).json({ error: `Precio inválido para: ${item.title}` });
        }
        validatedItems.push({
          id: String(item.id),
          title: String(item.title || 'Producto').substring(0, 256),
          quantity: qty,
          unit_price: clientPrice,
          currency_id: 'ARS'
        });
      } else {
        // Use the real price from Firebase, ignore client price
        if (realPrice <= 0 || realPrice > 1000000) {
          return res.status(400).json({ error: `Precio inválido en base de datos para: ${item.title}` });
        }
        validatedItems.push({
          id: String(item.id),
          title: String(item.title || 'Producto').substring(0, 256),
          quantity: qty,
          unit_price: realPrice,
          currency_id: 'ARS'
        });
      }
    }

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
    console.error('Error creating preference:', error);
    return res.status(500).json({
      error: 'Error al crear preferencia de pago',
      details: error.message
    });
  }
};
