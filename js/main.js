/* ============================================
   NYC DESIGNS - JAVASCRIPT PRINCIPAL
   ============================================
   Tecnologías: JavaScript ES6+, LocalStorage
   Autor: NYC Designs
   Versión: 2.0
   
   📦 DEPLOYMENT NOTE:
   Este código se ejecuta en el navegador del cliente.
   Las URLs y configuración funcionan automáticamente en Vercel.
   Firebase carga productos desde Firestore de cualquier origen.
   ============================================ */

// ========== UTILS ==========
function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function trapFocus(modal) {
  const focusable = modal.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
  if (focusable.length === 0) return null;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  first.focus();
  function handler(e) {
    if (e.key !== 'Tab') return;
    if (e.shiftKey) {
      if (document.activeElement === first) { e.preventDefault(); last.focus(); }
    } else {
      if (document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  }
  modal.addEventListener('keydown', handler);
  return () => modal.removeEventListener('keydown', handler);
}

function debounce(fn, delay) {
  let timer;
  return function(...args) {
    clearTimeout(timer);
    timer = setTimeout(() => fn.apply(this, args), delay);
  };
}

// ========== CONFIGURACIÓN ==========
// ⚠️ CAMBIAR ESTOS VALORES POR LOS REALES
const CONFIG = {
  WHATSAPP_NUMBER: '5491160490630',  // ← Tu número de WhatsApp
  INSTAGRAM_USER: 'newyorkcitydesigns',  // ← Tu usuario de Instagram
  EMAIL: 'newyorkcitydesigns4@gmail.com',  // ← Tu email
  STORE_NAME: 'NYC Designs'
};

// ========== MODO DE VENTA (interruptor) ==========
// 'whatsapp'    → todo se cierra por WhatsApp con Sol (MP en pausa total).
// 'mercadopago' → checkout automático con MercadoPago (el de siempre).
// 'hibrido'     → botón "Comprar por WhatsApp" en cada producto (nunca falla)
//                 Y el carrito sigue cobrando por MercadoPago. Ideal mientras
//                 la cuenta de MP solo acepta saldo/dinero en cuenta
//                 (address_pending bloquea tarjetas).
//
// Cambiar SOLO esta línea para alternar. Nada se borra ni se restaura.
const MODO_VENTA = 'hibrido';

function esModoWhatsApp() {
  return MODO_VENTA === 'whatsapp';
}

function esModoHibrido() {
  return MODO_VENTA === 'hibrido';
}

// URL de la API de backend (cambiar en producción si usa otro host)
const API_URL = window.location.hostname === 'localhost'
  ? 'http://localhost:3000'
  : '/api';

// ========== FIREBASE CONFIG ==========
// Configuración de Firebase para Firestore y Autenticación
const firebaseConfig = {
  apiKey: "AIzaSyDTZdpmpGLxOQVVw0Q3k4g2yKzZZ8K8XIw",
  authDomain: "nyc-designs.firebaseapp.com",
  projectId: "nyc-designs",
  storageBucket: "nyc-designs.firebasestorage.app",
  messagingSenderId: "377493242036",
  appId: "1:377493242036:web:c1ded401db8fbdc08017e1",
  measurementId: "G-6NZTMSC6XR"
};

const USE_FIREBASE = true; // Cambiar a false para usar productos estáticos


// ========== CATEGORÍAS DINÁMICAS ==========
// Final taxonomy — 8 buckets only. Within each category we use `productType`
// to group variations (e.g. fotos-recuerdos contains Mini Polaroids, Polaroids,
// Kodak, Enmarcadas) and `variant` for specific sub-options ("30 Polaroids",
// "Set Green", "20x30").
const CATEGORIES = [
  { id: 'stickers-escena-3d',     label: 'Stickers Escena 3D',     emoji: '🏠',  description: 'Escenas en miniatura con stickers 3D' },
  { id: 'totebag-personalizada',  label: 'Totebag Personalizada',  emoji: '👜',  description: 'Bolsas de tela con tu diseño' },
  { id: 'stickers-celular',       label: 'Stickers para celular',  emoji: '📱',  description: 'Sets de stickers para personalizar el cel' },
  { id: 'cuadros',                label: 'Cuadros',                 emoji: '🖼️', description: 'Cuadros personalizados' },
  { id: 'fotos-recuerdos',        label: 'Fotos y Recuerdos',       emoji: '📸',  description: 'Polaroids, Kodak, Mini Polaroids y Enmarcadas' },
  { id: 'tazas-vasos',            label: 'Tazas y Vasos',           emoji: '☕',  description: 'Tazas sublimadas y vasos personalizados' },
  { id: 'fiestas-eventos',        label: 'Fiestas & Eventos',       emoji: '🎉',  description: 'Kits para cumpleaños y eventos' },
  { id: 'imprimibles-plantillas', label: 'Imprimibles & Plantillas', emoji: '📄', description: 'Plantillas digitales para imprimir' }
];

/**
 * Guess the productType (sub-grouping within a category) from a product name.
 * Lets us show a second-level filter inside, e.g., "Fotos y Recuerdos":
 * Mini Polaroids / Polaroids / Kodak / Enmarcadas.
 */
function extractProductTypeFromName(name) {
  if (!name) return '';
  const n = String(name).toLowerCase();
  if (/mini\s*polaroid/.test(n)) return 'Mini Polaroids';
  if (/polaroid/.test(n))        return 'Polaroids';
  if (/kodak/.test(n))           return 'Kodak';
  if (/enmarcad/.test(n))        return 'Enmarcadas';
  if (/^taza|tazas? /.test(n))   return 'Taza';
  if (/^vaso|vasos? /.test(n))   return 'Vaso';
  if (/tote ?bag/.test(n))       return 'Totebag';
  if (/cuadro/.test(n))          return 'Cuadro';
  if (/escena\s*3d/.test(n))     return 'Escena 3D';
  if (/sticker.*celular|stickers? para celular/.test(n)) return 'Sticker celular';
  return '';
}

/**
 * Pull a "variante" string from a product name when the legacy data didn't
 * have a separate field. Two heuristics:
 *   - "Algo (Variante)" → "Variante"
 *   - "30 Mini Polaroids" → "30 unidades" (number + noun)
 *   - "Set Green" / "Pack 5" / "20x30" → captured as-is
 */
function extractVariantFromName(name) {
  if (!name) return '';
  const n = String(name).trim();
  // Pattern 1: text inside parentheses
  const paren = n.match(/\(([^)]+)\)/);
  if (paren) return paren[1].trim();
  // Pattern 2: leading "N <noun>"
  const qty = n.match(/^(\d+\s+[A-Za-zÁÉÍÓÚáéíóúñÑ]+(?:\s+[A-Za-zÁÉÍÓÚáéíóúñÑ]+)?)/);
  if (qty) return qty[1].trim();
  // Pattern 3: dimension "20x30" or "20 x 30"
  const dim = n.match(/(\d+\s*x\s*\d+)/i);
  if (dim) return dim[1].replace(/\s+/g, '').toLowerCase();
  // Pattern 4: "Set <color>"
  const setColor = n.match(/Set\s+\w+/i);
  if (setColor) return setColor[0];
  return '';
}

// ========== PRECIOS PARA CALCULADORA ==========
const PRICES = {
  taza: 4500,
  pack: 8900,
  calendario: 6200,
  personalizacion: 1500,
  cajaRegalo: 800,
  envio: 1800
};


// ========== GOOGLE SHEETS REMOVIDO ==========
// ✅ Ahora usamos Firebase Firestore en su lugar
// Los productos se cargan automáticamente desde la colección 'productos' en Firebase

// Estado global para paginación
let allProducts = [];
let filteredProducts = [];
let currentPage = 1;
let productsPerPage = 12;
let sheetConfig = {
  mostrar_agotados: true,
  moneda: '$',
  texto_agotado: 'Sin stock',
  texto_cargar_mas: 'Cargar más productos',
  categorias: 'tazas,regalos,calendarios,personalizados'
};

// ========== FIREBASE INITIALIZATION ==========

let firebaseDb;
let firebaseInitialized = false;

// ===== Firebase App Check (anti-bot) =====
// Se activa SOLO cuando RECAPTCHA_V3_SITE_KEY tenga la clave real de
// reCAPTCHA v3. Con el placeholder queda inactivo y no rompe nada.
// Para activarlo: crear la key en google.com/recaptcha/admin, registrarla en
// Firebase Console → App Check (proveedor reCAPTCHA v3) y pegarla acá.
const RECAPTCHA_V3_SITE_KEY = 'TU_RECAPTCHA_V3_SITE_KEY';

function activateAppCheck() {
  try {
    if (!RECAPTCHA_V3_SITE_KEY || RECAPTCHA_V3_SITE_KEY.indexOf('TU_') === 0) return;
    if (typeof firebase === 'undefined' || !firebase.appCheck) return;
    firebase.appCheck().activate(RECAPTCHA_V3_SITE_KEY, true);
  } catch (e) {
    console.warn('App Check no activado:', e.message);
  }
}

function initializeFirebase() {
  if (firebaseInitialized) return;

  try {
    // Firebase COMPAT API (global firebase object)
    firebase.initializeApp(firebaseConfig);
    activateAppCheck();
    firebaseDb = firebase.firestore();
    firebaseInitialized = true;
  } catch (error) {
    console.error('❌ Error inicializando Firebase:', error);
    return false;
  }
}

// ========== FIREBASE COLLECTIONS FOR PUBLIC STORE ==========
let testimonialsRef = null;
let configRef = null;
let couponsRef = null;

function getFirebaseCollections() {
  if (firebaseDb && !testimonialsRef) {
    testimonialsRef = firebaseDb.collection('testimonios');
    configRef = firebaseDb.collection('configuracion');
    couponsRef = firebaseDb.collection('cupones');
  }
  return { testimonialsRef, configRef, couponsRef };
}

// ========== CARGAR PRODUCTOS DESDE FIREBASE ==========

async function loadProductsFromFirebase() {
  try {
    // Inicializar Firebase si no está listo
    if (!firebaseInitialized) {
      initializeFirebase();
    }
    
    if (!firebaseDb) {
      console.warn('⚠️ Firebase no está disponible. Usando productos estáticos.');
      return false;
    }
    
    // Obtener productos visibles ordenados por 'orden' (COMPAT API)
    const snapshot = await firebaseDb.collection('productos')
      .where('visible', '==', true)
      .orderBy('orden', 'asc')
      .get();
    
    const products = [];
    
    
    snapshot.docs.forEach(doc => {
      const data = doc.data();
      
      // Transformar datos de Firebase al formato esperado
      products.push({
        id: doc.id,
        // Un producto a medio cargar (sin nombre o sin precio) no debe romper todo el catálogo
        name: String(data.nombre || 'Producto'),
        // Virtual delivery flag: 'virtual' products skip shipping and are sent
        // by download link / WhatsApp after payment.
        kind: data.tipo === 'virtual' ? 'virtual' : 'fisico',
        downloadUrl: data.archivoUrl || '',
        // Variant: stored explicitly when Sol fills the new field; falls back
        // to a heuristic extraction from the name for legacy products.
        variant: data.variante || data.variant || extractVariantFromName(data.nombre) || '',
        // Product type: groups products within a category (e.g. Polaroids vs
        // Kodak inside fotos-recuerdos). Falls back to name heuristic.
        productType: data.productType || data.subtipo || extractProductTypeFromName(data.nombre) || '',
        price: Number(data.precio) || 0,
        old_price: Number(data.precio_anterior) || 0,
        category: data.categoria,
        description: data.descripcion,
        images: data.imagenes || [data.imagen].filter(Boolean),
        image1: (data.imagenes && data.imagenes[0]) || data.imagen,
        stock: data.stock,
        featured: data.destacado,
        badges: Array.isArray(data.badges) ? data.badges : [],
        order: data.orden || 999,
        visible: data.visible,
        material: data.material || '',
        medidas: data.medidas || '',
        cuidados: data.cuidados || '',
        // Shipping dims (null = use default package on the backend)
        peso:  data.peso  ?? null,
        largo: data.largo ?? null,
        ancho: data.ancho ?? null,
        alto:  data.alto  ?? null
      });
    });
    
    return products;
    
  } catch (error) {
    console.error('❌ Error cargando productos desde Firebase:', error);
    return false;
  }
}

// ========== CARGAR CONFIGURACIÓN ==========
// Cargar configuración desde Firestore (en lugar de Google Sheets)
async function loadConfig() {
  return true;
}

// ========== CARGAR TODOS LOS PRODUCTOS ==========

async function loadProducts() {
  // Intentar cargar desde Firebase si está habilitado
  if (USE_FIREBASE) {
    const products = await loadProductsFromFirebase();
    
    if (products === false) {
      return false; // Usar productos estáticos del HTML
    }
    
    // Procesar y filtrar productos.
    // BUGFIX: el stock puede venir como string ('ilimitado', 'agotado') desde
    // los productos legacy O como number (1, 2, 99) desde el admin actual.
    // El filter anterior hacía `p.stock.toLowerCase()` y crasheaba con números,
    // rompiendo TODO el catálogo. Ahora normalizamos el stock a string antes.
    allProducts = products
      .filter(p => {
        // Default: mostrar todos (mostrar_agotados=true en el config).
        const showOutOfStock = sheetConfig.mostrar_agotados === 'si'
          || sheetConfig.mostrar_agotados === true;
        if (showOutOfStock) return true;
        const stockStr = String(p.stock ?? '').toLowerCase();
        return stockStr !== 'agotado' && stockStr !== '0' && stockStr !== '';
      })
      .sort((a, b) => (a.order || 999) - (b.order || 999));

    return true;
  }
  
  return false; // Usar productos estáticos del HTML si Firebase no está habilitado
}

// Renderizar página de productos
/**
 * Compare strings as numbers when both start with a number — keeps
 * "14 Polaroids" before "28 Polaroids" before "42 Polaroids".
 */
function _smartSort(a, b) {
  const na = parseInt(a, 10);
  const nb = parseInt(b, 10);
  if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
  return String(a).localeCompare(String(b));
}

/**
 * Two-step filter UI inside a category:
 *   1. If the selected category has more than one productType, render
 *      product-type chips on top (e.g. Mini Polaroids / Polaroids / Kodak).
 *   2. Once a productType is picked (or if there's only one in the category),
 *      render variant chips for that subset.
 * Both filters auto-reset when the category changes.
 */
function renderVariantFilter(category /*, preFilteredProducts */) {
  const typeContainer = document.getElementById('productTypeFilter');
  const varContainer  = document.getElementById('variantFilter');
  if (!typeContainer || !varContainer) return;

  // Reset both filters when the category changes
  if (window._variantFilterCategory !== category) {
    window._productTypeFilter = '';
    window._variantFilter = '';
    window._variantFilterCategory = category;
  }

  // Hide both on "todos"
  if (!category || category === 'todos') {
    typeContainer.style.display = 'none'; typeContainer.innerHTML = '';
    varContainer.style.display  = 'none'; varContainer.innerHTML  = '';
    return;
  }

  const inCategory = (allProducts || []).filter(p => p.category === category);

  // ===== Product-type chips =====
  const productTypes = Array.from(new Set(inCategory.map(p => p.productType).filter(Boolean))).sort(_smartSort);
  if (productTypes.length >= 2) {
    const active = window._productTypeFilter || '';
    typeContainer.style.display = 'flex';
    typeContainer.innerHTML = `
      <span class="variant-filter-label">Tipo:</span>
      <button type="button" class="variant-chip ${active === '' ? 'active' : ''}" data-type="">Todos</button>
      ${productTypes.map(t => `<button type="button" class="variant-chip ${active === t ? 'active' : ''}" data-type="${escapeHtml(t)}">${escapeHtml(t)}</button>`).join('')}
    `;
    typeContainer.querySelectorAll('.variant-chip').forEach(btn => {
      btn.addEventListener('click', () => {
        window._productTypeFilter = btn.dataset.type || '';
        // Variant filter is contextual to the type — reset on type change
        window._variantFilter = '';
        const f = document.querySelector('.filter-btn.active');
        renderProductsPage(1, f?.dataset.filter || 'todos', document.getElementById('searchInput')?.value || '');
      });
    });
  } else {
    typeContainer.style.display = 'none';
    typeContainer.innerHTML = '';
  }

  // ===== Variant chips =====
  // Only show variants for the currently-selected productType (or all in the
  // category when no productType chip is active).
  const variantPool = window._productTypeFilter
    ? inCategory.filter(p => p.productType === window._productTypeFilter)
    : inCategory;
  const variants = Array.from(new Set(variantPool.map(p => p.variant).filter(Boolean))).sort(_smartSort);
  if (variants.length >= 2) {
    const active = window._variantFilter || '';
    varContainer.style.display = 'flex';
    varContainer.innerHTML = `
      <span class="variant-filter-label">Variante:</span>
      <button type="button" class="variant-chip ${active === '' ? 'active' : ''}" data-variant="">Todas</button>
      ${variants.map(v => `<button type="button" class="variant-chip ${active === v ? 'active' : ''}" data-variant="${escapeHtml(v)}">${escapeHtml(v)}</button>`).join('')}
    `;
    varContainer.querySelectorAll('.variant-chip').forEach(btn => {
      btn.addEventListener('click', () => {
        window._variantFilter = btn.dataset.variant || '';
        const f = document.querySelector('.filter-btn.active');
        renderProductsPage(1, f?.dataset.filter || 'todos', document.getElementById('searchInput')?.value || '');
      });
    });
  } else {
    varContainer.style.display = 'none';
    varContainer.innerHTML = '';
  }
}

/**
 * Inject Cloudinary auto-format / auto-quality / width transforms into the URL
 * so the CDN serves an optimized image (WebP/AVIF, ~600px) instead of the
 * original full-resolution upload. Non-Cloudinary URLs are returned untouched.
 */
function optimizeImage(url, width = 600) {
  if (!url || typeof url !== 'string') return url || '';
  // Only touch Cloudinary URLs (res.cloudinary.com/...)
  if (!url.includes('res.cloudinary.com')) return url;
  // Already optimized — skip
  if (/\/(f_auto|q_auto|w_\d+)/.test(url)) return url;
  // Insert transformation segment right after /image/upload/ or /video/upload/
  return url.replace(/\/(image|video)\/upload\//, `/$1/upload/f_auto,q_auto,w_${width}/`);
}

function renderProductsPage(page = 1, category = 'todos', searchTerm = '') {
  const searchLower = searchTerm.toLowerCase();

  // Filtrar por categoría
  let filtered = category === 'todos'
    ? allProducts
    : allProducts.filter(p => p.category === category);

  // Filtrar por búsqueda
  if (searchTerm) {
    filtered = filtered.filter(p =>
      p.name.toLowerCase().includes(searchLower) ||
      (p.description && p.description.toLowerCase().includes(searchLower))
    );
  }

  // Refresh productType + variant filter UI based on what's available in the
  // current category. Then apply whatever is selected.
  renderVariantFilter(category);
  if (window._productTypeFilter) {
    filtered = filtered.filter(p => (p.productType || '') === window._productTypeFilter);
  }
  if (window._variantFilter) {
    filtered = filtered.filter(p => (p.variant || '') === window._variantFilter);
  }

  filteredProducts = filtered;
  currentPage = Math.max(1, page);

  // Calcular paginación
  const start = (currentPage - 1) * productsPerPage;
  const end = start + productsPerPage;
  const pageProducts = filteredProducts.slice(start, end);
  _currentPageProducts = pageProducts;
  const hasMore = end < filteredProducts.length;

  // Renderizar HTML
  const grid = document.getElementById('productGrid');
  if (!grid) return;

  grid.innerHTML = pageProducts.map((p, idx) => {
    // Stock semaphore: red ≤3, yellow 4-10, green >10 (ignore "ilimitado")
    let stockLabel = p.stock;
    let stockClass = '';
    if (p.stock === 'agotado' || p.stock === 0 || p.stock === '0') {
      stockLabel = sheetConfig.texto_agotado || 'Sin stock';
      stockClass = 'stock-out';
    } else if (p.stock === 'ilimitado') {
      stockLabel = '';
      stockClass = '';
    } else {
      const n = Number(p.stock);
      if (Number.isFinite(n)) {
        stockLabel = n <= 3 ? `¡Quedan ${n}!` : (n <= 10 ? `Pocas unidades (${n})` : 'En stock');
        stockClass = n <= 3 ? 'stock-low' : (n <= 10 ? 'stock-mid' : 'stock-ok');
      }
    }
    // Cloudinary: insert /f_auto,q_auto,w_600/ so the CDN serves WebP/AVIF
    // at a sensible width instead of the full-resolution original.
    const optimized = optimizeImage(p.image1, 600);
    return `
    <article class="product" data-id="${escapeHtml(p.id)}" data-product-index="${idx}" data-name="${escapeHtml(p.name)}" data-price="${p.price}" data-category="${escapeHtml(p.category)}" role="article" aria-label="${escapeHtml(p.name)} - $${p.price.toLocaleString('es-AR')}">
      <div class="pimg" onclick="openProductByIndex(${idx})">
        ${p.old_price && p.old_price > p.price ? `<span class="discount-badge">-${Math.round((1 - p.price/p.old_price) * 100)}%</span>` : ''}
        <img src="${escapeHtml(optimized)}" alt="${escapeHtml(p.name)}" loading="lazy" decoding="async" fetchpriority="low" onerror="this.src='assets/img/logo.jpg'">
        <div class="pimg-overlay">
          <span>Ver detalles</span>
        </div>
      </div>
      <div class="pbody">
        <div class="badges">
          ${p.productType ? `<span class="badge badge-type">${escapeHtml(p.productType)}</span>` : ''}
          ${p.variant ? `<span class="badge badge-variant">${escapeHtml(p.variant)}</span>` : ''}
          ${p.badges.map(b => `<span class="badge${b === 'Popular' || b === 'Nuevo' ? ' strong' : ''}">${escapeHtml(b)}</span>`).join('')}
        </div>
        <strong onclick="openProductByIndex(${idx})" style="cursor:pointer;">${escapeHtml(p.name)}</strong>
        <div class="price">
          <div>
            <strong>$${p.price.toLocaleString('es-AR')}</strong>
            ${p.old_price ? `<span style="text-decoration: line-through; font-size: 12px; color: #999;">$${p.old_price.toLocaleString('es-AR')}</span>` : ''}
          </div>
          ${stockLabel ? `<span class="stock-pill ${stockClass}">${escapeHtml(stockLabel)}</span>` : ''}
        </div>
        ${(() => {
          const outOfStock = (p.stock === 'agotado' || p.stock === 0 || p.stock === '0');
          if (outOfStock) {
            return `<button class="btn primary add-to-cart" type="button" disabled>Sin stock</button>`;
          }
          if (esModoWhatsApp() || esModoHibrido()) {
            // WhatsApp/híbrido: botón directo (mini-form → WhatsApp) + carrito como secundario.
            return `
              <button class="btn primary buy-whatsapp" type="button">💬 Comprar por WhatsApp</button>
              <button class="btn btn-outline add-to-cart" type="button">🛒 Agregar al carrito</button>`;
          }
          return `<button class="btn primary add-to-cart" type="button">Agregar al carrito</button>`;
        })()}
      </div>
    </article>`;
  }).join('');

  // Actualizar contador
  const countEl = document.getElementById('productCount');
  if (countEl) {
    const total = filteredProducts.length;
    const showing = Math.min(end, total);
    countEl.textContent = `Mostrando ${showing} de ${total} productos`;
  }

  // Mostrar/ocultar botón de cargar más
  const loadMoreBtn = document.getElementById('loadMoreBtn');
  if (loadMoreBtn) {
    loadMoreBtn.style.display = hasMore ? 'block' : 'none';
    loadMoreBtn.textContent = sheetConfig.texto_cargar_mas || 'Cargar más productos';
  }

  // Re-agregar event listeners a los botones
  document.querySelectorAll('.add-to-cart').forEach(btn => {
    btn.addEventListener('click', function() {
      const product = this.closest('.product');
      const id = product?.dataset?.id;
      const name = product?.dataset?.name;
      const price = Number(product?.dataset?.price);
      if (id && name && price) {
        addToCart(id, name, price);
      }
    });
  });

  // Modo WhatsApp: botón "Comprar por WhatsApp" en cada card abre el mini-form.
  document.querySelectorAll('.buy-whatsapp').forEach(btn => {
    btn.addEventListener('click', function() {
      const article = this.closest('.product');
      const idx = Number(article?.dataset?.productIndex);
      const product = _currentPageProducts[idx];
      if (product) abrirCompraWhatsApp(product);
    });
  });
}

// Cargar más productos
function loadMoreProducts() {
  const activeFilter = document.querySelector('.filter-btn.active');
  const category = activeFilter?.dataset?.filter || 'todos';
  const searchTerm = document.getElementById('searchInput')?.value || '';
  renderProductsPage(currentPage + 1, category, searchTerm);
}


// ========== CARRITO ==========
let cart = (() => { try { return JSON.parse(localStorage.getItem('nycCart')) || []; } catch(e) { return []; } })();

function updateCartUI() {
  const cartItems = document.getElementById('cartItems');
  const cartCount = document.getElementById('cartCount');
  const cartTotal = document.getElementById('cartTotal');

  cartCount.textContent = cart.length || '';

  if (cart.length === 0) {
    cartItems.innerHTML = `<div class="cart-empty"><p>Tu carrito está vacío</p></div>`;
    cartTotal.textContent = '$0';
    return;
  }

  cartItems.innerHTML = cart.map((item, index) => {
    const safeName = escapeHtml(item.name || 'Producto');
    return `
      <div class="cart-item">
        <img src="assets/img/logo.jpg" alt="${safeName}">
        <div class="cart-item-info">
          <h4>${safeName}</h4>
          <span>$${(Number(item.price) || 0).toLocaleString('es-AR')}</span>
        </div>
        <button class="cart-item-remove" onclick="removeFromCart(${index})">×</button>
      </div>
    `;
  }).join('');

  // Calculate total with coupon discount and shipping
  const { subtotal, discount, total } = calculateCartTotal();

  // Update total display
  if (discount > 0 || shippingCost > 0) {
    let html = '';
    if (discount > 0) {
      html += `<span class="original-price">$${subtotal.toLocaleString('es-AR')}</span> `;
    }
    html += `<span class="discounted-price">$${total.toLocaleString('es-AR')}</span>`;
    if (shippingCost > 0) {
      html += `<br><small style="font-weight:400;font-size:12px;color:var(--taupe)">Envío: $${shippingCost.toLocaleString('es-AR')}</small>`;
    }
    cartTotal.innerHTML = html;
  } else {
    cartTotal.textContent = '$' + total.toLocaleString('es-AR');
  }
}

function addToCart(id, name, price) {
  // Validate stock before adding
  const product = allProducts.find(p => p.id === id);
  if (product) {
    const stock = product.stock;
    if (stock === 'agotado' || stock === 0 || stock === '0') {
      showToast('Este producto no tiene stock disponible', 'error');
      return;
    }
    // Check quantity in cart vs available stock
    // El stock llega como número (después de una venta) o como texto ("2", desde el admin)
    const stockNum = stock === 'ilimitado' ? NaN : Number(stock);
    if (Number.isFinite(stockNum) && stockNum > 0) {
      const inCart = cart.filter(item => item.id === id).length;
      if (inCart >= stockNum) {
        showToast(`Solo hay ${stockNum} unidades disponibles`, 'error');
        return;
      }
    }
  }
  cart.push({ id, name, price });
  localStorage.setItem('nycCart', JSON.stringify(cart));
  updateCartUI();
  showToast(`¡${name} agregado!`);
}

function removeFromCart(index) {
  cart.splice(index, 1);
  localStorage.setItem('nycCart', JSON.stringify(cart));
  updateCartUI();
}

function clearCart() {
  cart = [];
  localStorage.setItem('nycCart', JSON.stringify(cart));
  updateCartUI();
}

// ========== COMPRA POR WHATSAPP (modo 'whatsapp') ==========
// Mini-form que captura los datos del cliente y arma un mensaje de WhatsApp
// listo para que Sol cierre la venta. Todo esto queda inactivo cuando
// MODO_VENTA === 'mercadopago'.

let _waBuyProduct = null;
let _waBuyCart = false; // true cuando el mini-form cierra el CARRITO completo

function abrirCompraWhatsApp(product) {
  _waBuyProduct = product;
  const modal = document.getElementById('waBuyModal');
  if (!modal) return;
  const prodEl = document.getElementById('waBuyProduct');
  if (prodEl) prodEl.textContent = `${product.name} — $${Number(product.price).toLocaleString('es-AR')}`;
  const qtyEl = document.getElementById('waBuyQty');
  if (qtyEl) qtyEl.value = 1;
  // Prefill con datos guardados de una compra anterior (comodidad).
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem('nycBuyerInfo') || '{}'); } catch (_) {}
  const nameEl = document.getElementById('waBuyName');
  const zoneEl = document.getElementById('waBuyZone');
  if (nameEl) nameEl.value = saved.name || '';
  if (zoneEl) zoneEl.value = saved.zone || '';
  modal.classList.add('active');
  document.body.style.overflow = 'hidden';
  setTimeout(() => nameEl?.focus(), 50);
}

function cerrarCompraWhatsApp() {
  const modal = document.getElementById('waBuyModal');
  if (modal) modal.classList.remove('active');
  document.body.style.overflow = '';
  _waBuyProduct = null;
  _waBuyCart = false;
  const qtyField = document.getElementById('waBuyQty')?.closest('.wa-buy-field');
  if (qtyField) qtyField.style.display = '';
}

function enviarCompraWhatsApp(e) {
  if (e) e.preventDefault();
  if (_waBuyCart) return enviarCarritoWhatsApp();
  if (!_waBuyProduct) return;
  const qty = Math.max(1, parseInt(document.getElementById('waBuyQty')?.value, 10) || 1);
  const name = (document.getElementById('waBuyName')?.value || '').trim();
  const zone = (document.getElementById('waBuyZone')?.value || '').trim();
  if (!name || !zone) {
    showToast('Completá tu nombre y tu zona para continuar', 'error');
    return;
  }
  // Guardar para la próxima compra.
  try { localStorage.setItem('nycBuyerInfo', JSON.stringify({ name, zone })); } catch (_) {}

  const p = _waBuyProduct;
  const subtotal = Number(p.price) * qty;
  let msg = `¡Hola NYC Designs! 💗 Quiero comprar:\n\n`;
  msg += `🛍️ *${p.name}*\n`;
  msg += `💵 $${Number(p.price).toLocaleString('es-AR')}\n`;
  msg += `🔢 Cantidad: ${qty}\n`;
  if (qty > 1) msg += `💰 Subtotal: $${subtotal.toLocaleString('es-AR')}\n`;
  msg += `\nMis datos:\n`;
  msg += `👤 ${name}\n`;
  msg += `📍 ${zone}\n`;
  msg += `\n(pedido desde la web)`;

  const url = `https://wa.me/${CONFIG.WHATSAPP_NUMBER}?text=${encodeURIComponent(msg)}`;
  window.open(url, '_blank');
  if (typeof trackEvent === 'function') trackEvent('whatsapp_buy', { product: p.name, qty });
  cerrarCompraWhatsApp();
  showToast('¡Listo! Se abrió WhatsApp para cerrar tu compra 💬');
}

// Mensaje de WhatsApp con TODO el carrito (lo usan el modo 'whatsapp' y el
// botón "Finalizar por WhatsApp" del carrito en modo híbrido).
function armarMensajeCarritoWhatsApp({ name, zone, phone }) {
  const shippingType = document.querySelector('input[name="shipping"]:checked')?.value || 'pickup';
  const { total } = calculateCartTotal();

  // Agrupar por producto para no repetir líneas.
  const grouped = {};
  cart.forEach(item => {
    const key = `${item.id}|${item.name}`;
    if (!grouped[key]) grouped[key] = { name: item.name, price: Number(item.price) || 0, qty: 0 };
    grouped[key].qty += 1;
  });

  let msg = `¡Hola NYC Designs! 💗 Quiero comprar estos productos:\n\n`;
  Object.values(grouped).forEach(g => {
    msg += `• ${g.name} — $${g.price.toLocaleString('es-AR')} x${g.qty}\n`;
  });
  if (appliedCoupon?.code) msg += `\n🎟️ Cupón: ${appliedCoupon.code}`;
  msg += `\n💰 Total aprox: $${Number(total).toLocaleString('es-AR')}\n`;
  msg += `\n📦 Entrega: ${shippingType === 'delivery' ? 'Envío a domicilio' : 'Retiro en Acassuso 5268, CABA'}\n`;
  if (shippingType === 'delivery') {
    const street = (document.getElementById('addressStreet')?.value || '').trim();
    const number = (document.getElementById('addressNumber')?.value || '').trim();
    const city = (document.getElementById('addressCity')?.value || '').trim();
    const cp = (document.getElementById('postalCode')?.value || '').trim();
    if (street) msg += `📍 ${street} ${number}, ${city}${cp ? ` (CP ${cp})` : ''}\n`;
  }
  msg += `\nMis datos:\n👤 ${name}\n`;
  if (zone) msg += `📍 ${zone}\n`;
  if (phone) msg += `📱 ${phone}\n`;
  msg += `\n(pedido desde la web)`;
  return { msg, total };
}

function abrirWhatsAppConMensaje(msg) {
  window.open(`https://wa.me/${CONFIG.WHATSAPP_NUMBER}?text=${encodeURIComponent(msg)}`, '_blank');
}

// Finalizar el carrito completo por WhatsApp (reemplaza a MercadoPago en modo 'whatsapp').
function finalizarPorWhatsApp() {
  if (!cart.length) {
    showToast('Tu carrito está vacío', 'error');
    return;
  }
  const name = (document.getElementById('mpName')?.value || '').trim();
  const phone = (document.getElementById('mpPhone')?.value || '').trim();
  if (!name) {
    showToast('Completá tu nombre para continuar', 'error');
    return;
  }
  const { msg, total } = armarMensajeCarritoWhatsApp({ name, phone });
  abrirWhatsAppConMensaje(msg);
  if (typeof trackEvent === 'function') trackEvent('whatsapp_cart_checkout', { total });
  showToast('¡Listo! Se abrió WhatsApp para cerrar tu pedido 💬');
}

// Modo híbrido: el botón del carrito abre el mismo mini-form corto (nombre +
// zona) que el de un solo producto, y manda el carrito completo.
function abrirCarritoWhatsApp() {
  if (!cart.length) {
    showToast('Tu carrito está vacío', 'error');
    return;
  }
  const modal = document.getElementById('waBuyModal');
  if (!modal) return;
  _waBuyProduct = null;
  _waBuyCart = true;
  const { total } = calculateCartTotal();
  const prodEl = document.getElementById('waBuyProduct');
  if (prodEl) prodEl.textContent = `Tu carrito: ${cart.length} ${cart.length === 1 ? 'producto' : 'productos'} — $${Number(total).toLocaleString('es-AR')}`;
  const qtyField = document.getElementById('waBuyQty')?.closest('.wa-buy-field');
  if (qtyField) qtyField.style.display = 'none';
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem('nycBuyerInfo') || '{}'); } catch (_) {}
  const nameEl = document.getElementById('waBuyName');
  const zoneEl = document.getElementById('waBuyZone');
  if (nameEl) nameEl.value = (document.getElementById('mpName')?.value || '').trim() || saved.name || '';
  if (zoneEl) zoneEl.value = saved.zone || '';
  modal.classList.add('active');
  document.body.style.overflow = 'hidden';
  setTimeout(() => nameEl?.focus(), 50);
}

function enviarCarritoWhatsApp() {
  const name = (document.getElementById('waBuyName')?.value || '').trim();
  const zone = (document.getElementById('waBuyZone')?.value || '').trim();
  if (!name || !zone) {
    showToast('Completá tu nombre y tu zona para continuar', 'error');
    return;
  }
  try { localStorage.setItem('nycBuyerInfo', JSON.stringify({ name, zone })); } catch (_) {}
  const phone = (document.getElementById('mpPhone')?.value || '').trim();
  const { msg, total } = armarMensajeCarritoWhatsApp({ name, zone, phone });
  abrirWhatsAppConMensaje(msg);
  if (typeof trackEvent === 'function') trackEvent('whatsapp_cart_checkout', { total });
  cerrarCompraWhatsApp();
  showToast('¡Listo! Se abrió WhatsApp para cerrar tu pedido 💬');
}

// Ajusta la UI del carrito + textos según el modo de venta activo.
function aplicarModoVenta() {
  if (esModoHibrido()) {
    // Híbrido: WhatsApp como botón principal en producto/modal, pero el
    // carrito sigue cobrando con MercadoPago (sirve para saldo MP).
    const modalBuyH = document.getElementById('modalBuyWhatsApp');
    const modalAddH = document.getElementById('modalAddToCart');
    if (modalBuyH) modalBuyH.style.display = '';
    if (modalAddH) { modalAddH.classList.remove('primary'); modalAddH.classList.add('btn-outline'); }

    const cartNoteH = document.querySelector('.cart-note span');
    if (cartNoteH) cartNoteH.textContent = 'Elegí cómo cerrar tu compra: pagás online con MercadoPago o la coordinás con Sol por WhatsApp.';

    // Carrito: dos formas de finalizar. MP (con el formulario de datos) y
    // WhatsApp (con el mismo mini-form corto que un solo producto).
    const mpBtnH = document.getElementById('mpOpenBtn');
    if (mpBtnH) {
      Array.from(mpBtnH.childNodes)
        .filter(n => n.nodeType === 3 && n.textContent.trim())
        .forEach(n => { n.textContent = ' Finalizar compra con MercadoPago '; });
      if (!document.getElementById('cartWaBtn')) {
        const waBtn = document.createElement('button');
        waBtn.type = 'button';
        waBtn.id = 'cartWaBtn';
        waBtn.className = 'btn primary full-width btn-whatsapp';
        waBtn.textContent = '💬 Finalizar por WhatsApp';
        waBtn.style.marginTop = '8px';
        waBtn.addEventListener('click', abrirCarritoWhatsApp);
        mpBtnH.insertAdjacentElement('afterend', waBtn);
      }
    }

    if (typeof botKnowledge === 'object' && botKnowledge) {
      const dual = `🛍️ Tenés dos formas de comprar:\n\n1. 💬 Tocá "Comprar por WhatsApp" en el producto y cerrás con Sol (recomendado)\n2. 🛒 Carrito + MercadoPago (pago online)\n\nCualquier duda: wa.me/${CONFIG.WHATSAPP_NUMBER}`;
      if ('comprar' in botKnowledge) botKnowledge['comprar'] = dual;
      if ('como compro' in botKnowledge) botKnowledge['como compro'] = dual;
    }
    return;
  }

  if (!esModoWhatsApp()) return; // en modo mercadopago la UI queda como está

  // 1) Botón de finalizar: "Enviar pedido por WhatsApp"
  const mpBtn = document.getElementById('mpOpenBtn');
  if (mpBtn) {
    mpBtn.innerHTML = '💬 Enviar pedido por WhatsApp';
    mpBtn.classList.add('btn-whatsapp');
  }

  // 2) Nota del carrito
  const cartNote = document.querySelector('.cart-note span');
  if (cartNote) cartNote.textContent = 'Coordinás y cerrás la compra directo con Sol por WhatsApp 💬';

  // 3) DNI y email no hacen falta para WhatsApp → los ocultamos.
  const dni = document.getElementById('mpDni');
  const email = document.getElementById('mpEmail');
  if (dni) { dni.style.display = 'none'; dni.removeAttribute('required'); }
  if (email) { email.style.display = 'none'; email.removeAttribute('required'); }
  const phone = document.getElementById('mpPhone');
  if (phone) phone.style.flex = '1'; // ocupa la fila ahora que el DNI no está

  // 4) Medios de pago inferiores → mensaje WhatsApp
  const payMethods = document.querySelector('.payment-methods');
  if (payMethods) payMethods.innerHTML = '<span>💬 Coordinás con Sol por WhatsApp</span>';

  // 5) Modal de producto: mostrar "Comprar por WhatsApp" como acción principal
  //    y dejar "Agregar al carrito" como secundaria.
  const modalBuy = document.getElementById('modalBuyWhatsApp');
  const modalAdd = document.getElementById('modalAddToCart');
  if (modalBuy) modalBuy.style.display = '';
  if (modalAdd) { modalAdd.classList.remove('primary'); modalAdd.classList.add('btn-outline'); }

  // 6) Chatbot: las respuestas sobre pagos ahora apuntan a WhatsApp.
  if (typeof botKnowledge === 'object' && botKnowledge) {
    const waPago = `💬 Por ahora coordinamos y cerramos la compra directo por WhatsApp con Sol. Elegí tu producto, tocá "Comprar por WhatsApp" y completá tus datos. También podés escribirnos: wa.me/${CONFIG.WHATSAPP_NUMBER}`;
    ['pago', 'pagos', 'transferencia', 'mercadopago', 'medios de pago', 'como pago'].forEach(k => {
      if (k in botKnowledge) botKnowledge[k] = waPago;
    });
    const waComprar = '🛒 Para comprar:\n\n1. Elegí tu producto\n2. Tocá "💬 Comprar por WhatsApp"\n3. Completá tu nombre y tu zona\n4. ¡Coordinás con Sol y listo!';
    if ('comprar' in botKnowledge) botKnowledge['comprar'] = waComprar;
    if ('como compro' in botKnowledge) botKnowledge['como compro'] = waComprar;
  }
}

// ========== PRODUCT MODAL ==========
let currentModalProduct = null;
let _currentPageProducts = [];

function openProductByIndex(idx) {
  if (_currentPageProducts[idx]) {
    openProductModal(_currentPageProducts[idx]);
  }
}

function openProductModal(productData) {
  currentModalProduct = productData;
  const modal = document.getElementById('productModal');
  
  // Populate modal with product data
  const images = productData.images || [productData.image1].filter(Boolean);
  const mainImg = document.getElementById('modalProductImage');
  mainImg.src = images[0] || 'assets/img/logo.jpg';

  // Build thumbnail gallery if multiple images
  const thumbsContainer = document.getElementById('modalProductThumbs');
  if (thumbsContainer) {
    if (images.length > 1) {
      thumbsContainer.innerHTML = images.map((img, i) =>
        `<img src="${escapeHtml(img)}" alt="Foto ${i + 1}" class="modal-thumb${i === 0 ? ' active' : ''}" onclick="document.getElementById('modalProductImage').src=this.src; document.querySelectorAll('.modal-thumb').forEach(t=>t.classList.remove('active')); this.classList.add('active');">`
      ).join('');
      thumbsContainer.style.display = 'flex';
    } else {
      thumbsContainer.innerHTML = '';
      thumbsContainer.style.display = 'none';
    }
  }

  document.getElementById('modalProductName').textContent = productData.name;
  // Show variant as a subtitle right under the name if there's a slot for it
  // (we look up an existing element first so it's safe to ship without HTML changes).
  let variantSlot = document.getElementById('modalProductVariant');
  if (productData.variant) {
    if (!variantSlot) {
      variantSlot = document.createElement('div');
      variantSlot.id = 'modalProductVariant';
      variantSlot.className = 'modal-product-variant';
      const nameEl = document.getElementById('modalProductName');
      nameEl?.parentNode?.insertBefore(variantSlot, nameEl.nextSibling);
    }
    variantSlot.textContent = productData.variant;
    variantSlot.style.display = '';
  } else if (variantSlot) {
    variantSlot.style.display = 'none';
  }
  document.getElementById('modalProductPrice').textContent = '$' + productData.price.toLocaleString('es-AR');
  
  // Old price
  const oldPriceEl = document.getElementById('modalProductOldPrice');
  if (productData.old_price && productData.old_price > 0) {
    oldPriceEl.textContent = '$' + productData.old_price.toLocaleString('es-AR');
    oldPriceEl.style.display = 'inline';
  } else {
    oldPriceEl.style.display = 'none';
  }
  
  // Description
  document.getElementById('modalProductDescription').textContent = productData.description || 'Producto de calidad NYC Designs.';
  
  // Badges
  const badgesContainer = document.getElementById('modalProductBadges');
  if (productData.badges && productData.badges.length > 0) {
    badgesContainer.innerHTML = productData.badges.map(b =>
      `<span class="badge${b === 'Popular' || b === 'Nuevo' ? ' strong' : ''}">${escapeHtml(b)}</span>`
    ).join('');
  } else {
    badgesContainer.innerHTML = '';
  }
  
  // Material
  const materialEl = document.getElementById('detailMaterial');
  const materialValue = document.getElementById('modalProductMaterial');
  if (productData.material) {
    materialValue.textContent = productData.material;
    materialEl.style.display = 'flex';
  } else {
    materialEl.style.display = 'none';
  }
  
  // Medidas
  const medidasEl = document.getElementById('detailMedidas');
  const medidasValue = document.getElementById('modalProductMedidas');
  if (productData.medidas) {
    medidasValue.textContent = productData.medidas;
    medidasEl.style.display = 'flex';
  } else {
    medidasEl.style.display = 'none';
  }
  
  // Cuidados
  const cuidadosEl = document.getElementById('detailCuidados');
  const cuidadosValue = document.getElementById('modalProductCuidados');
  if (productData.cuidados) {
    cuidadosValue.textContent = productData.cuidados;
    cuidadosEl.style.display = 'flex';
  } else {
    cuidadosEl.style.display = 'none';
  }
  
  // Stock
  document.getElementById('modalProductStock').textContent = productData.stock || 'Disponible';
  
  // Update WhatsApp link with product name
  const whatsappBtn = document.querySelector('.product-modal-whatsapp');
  if (whatsappBtn) {
    const msg = `Hola! Quiero consultar sobre: ${productData.name}`;
    whatsappBtn.href = `https://wa.me/${CONFIG.WHATSAPP_NUMBER}?text=${encodeURIComponent(msg)}`;
  }
  
  // Show modal
  modal.classList.add('active');
  document.body.style.overflow = 'hidden';
  modal._releaseFocus = trapFocus(modal);
}

let _releaseFocusTrap = null;
function closeProductModal() {
  const modal = document.getElementById('productModal');
  if (modal) {
    modal.classList.remove('active');
    if (modal._releaseFocus) { modal._releaseFocus(); modal._releaseFocus = null; }
  }
  document.body.style.overflow = '';
  currentModalProduct = null;
}

// ========== LOAD TESTIMONIALS FROM FIREBASE ==========
async function loadTestimonials() {
  const container = document.querySelector('.testimonials-grid');
  const section = document.getElementById('testimonios');
  if (!container) return;

  try {
    if (!firebaseDb) {
      initializeFirebase();
    }

    const { testimonialsRef: ref } = getFirebaseCollections();
    if (!ref) return;

    const snapshot = await ref
      .where('visible', '==', true)
      .orderBy('createdAt', 'desc')
      .limit(6)
      .get();

    if (snapshot.empty) {
      if (section) section.style.display = 'none';
      return;
    }

    const testimonials = [];
    snapshot.forEach(doc => {
      testimonials.push(doc.data());
    });

    container.innerHTML = testimonials.map(t => {
      const stars = '★'.repeat(Math.min(5, Math.max(1, t.rating || 5)));
      return `
        <div class="testimonial-card">
          <div class="testimonial-stars">${stars}</div>
          <p class="testimonial-text">"${escapeHtml(t.text)}"</p>
          <div class="testimonial-author">
            <span class="author-name">${escapeHtml(t.name)}</span>
            <span class="author-location">${escapeHtml(t.location)}</span>
          </div>
        </div>
      `;
    }).join('');
    if (section) section.style.display = '';
  } catch (error) {
    if (section) section.style.display = 'none';
  }
}

// ========== LOAD ALL CONFIG FROM FIREBASE ==========
async function loadBannerConfig() {
  try {
    if (!firebaseDb) {
      initializeFirebase();
    }
    
    const { configRef: ref } = getFirebaseCollections();
    if (!ref) return;
    
    const doc = await ref.doc('general').get();
    if (!doc.exists) {
      return;
    }

    const data = doc.data();
    
    // ===== UPDATE BANNER TEXT =====
    const announceEl = document.querySelector('.announce');
    if (data.bannerText && String(data.bannerText).trim()) {
      const bannerSpan = document.querySelector('.announce .inner > span:not(.pill)');
      if (bannerSpan) {
        bannerSpan.textContent = data.bannerText;
      }
      if (announceEl) announceEl.style.display = '';
    } else if (announceEl) {
      announceEl.style.display = 'none';
    }
    
    // ===== UPDATE PRODUCTION TIME EVERYWHERE =====
    // Only honor the Firestore value when it looks like a real "X-Y días" string.
    // Strings like "de 3 a 30" or empty are ignored so the UI doesn't show
    // confusing copy to customers.
    const rawProductionTime = (data.shipping?.productionTime || '').trim();
    const productionTimeLooksReal = /\d+\s*[-–a]\s*\d+\s*d[ií]as/i.test(rawProductionTime)
      || /\d+\s*d[ií]as/i.test(rawProductionTime);
    const productionTime = productionTimeLooksReal ? rawProductionTime : '';

    if (productionTime) {
      // Banner pill
      const pill = document.querySelector('.announce .pill');
      if (pill) {
        pill.innerHTML = `<span class="dot"></span> Personalizados: ${escapeHtml(productionTime)}`;
      }

      // Hero mini-info
      const heroMini = document.querySelector('.mini-info .mini:nth-child(3) .v');
      if (heroMini) {
        heroMini.textContent = `Producción ${productionTime}`;
      }

      // FAQ - first question about production time
      document.querySelectorAll('.faq-answer p').forEach(p => {
        if (p.textContent.includes('días hábiles')) {
          p.innerHTML = p.innerHTML.replace(/\d+[-–]\d+\s*días\s*hábiles/gi, escapeHtml(productionTime));
        }
      });

      // Product cards with "X-X días" text
      document.querySelectorAll('.product .price span').forEach(span => {
        if (span.textContent.match(/\d+-\d+\s*días/i)) {
          span.textContent = productionTime;
        }
      });
    } else {
      // Hide the "Producción" mini-info chip when there's no valid value
      const heroMini = document.querySelector('.mini-info .mini:nth-child(3)');
      if (heroMini) heroMini.style.display = 'none';
    }
    
    // ===== UPDATE SHIPPING METHODS =====
    if (data.shipping?.methods) {
      const heroShipping = document.querySelector('.mini-info .mini:nth-child(2) .v');
      if (heroShipping) {
        heroShipping.textContent = data.shipping.methods;
      }
    }

    // ===== INSTALLMENTS (cuotas) — only if Sol enables them in admin =====
    window._installmentsConfig = data.installments || null;
    if (data.installments?.enabled) {
      // run after products render
      setTimeout(() => addInstallments(data.installments), 1200);
    }
    
    // ===== UPDATE HOURS IN FOOTER AND CHATBOT =====
    if (data.hours) {
      // Update footer hours if exists
      const footerHours = document.querySelector('.footer-hours');
      if (footerHours) {
        footerHours.innerHTML = `
          <p><b>Lunes a Viernes:</b> ${escapeHtml(data.hours.weekday || '10:00 - 19:00')}</p>
          <p><b>Sábados:</b> ${escapeHtml(data.hours.saturday || '10:00 - 14:00')}</p>
          <p><b>Domingos:</b> ${escapeHtml(data.hours.sunday || 'Cerrado')}</p>
        `;
      }
      
      // Update chatbot knowledge
      if (typeof botKnowledge !== 'undefined') {
        const hoursText = `⏰ Atención:\n\nLunes a Viernes: ${data.hours.weekday || '10:00 - 19:00'}\nSábados: ${data.hours.saturday || '10:00 - 14:00'}\nDomingos: ${data.hours.sunday || 'Cerrado'}`;
        botKnowledge['horario'] = hoursText;
        botKnowledge['atienden'] = `⏰ Lun-Vie ${data.hours.weekday}, Sáb ${data.hours.saturday}`;
      }
    }
    
  } catch (error) {
    // silently fall back to default config
  }
}

// ========== COUPON STATE AND FUNCTIONS ==========
let appliedCoupon = null;
let shippingCost = 0;

async function applyCoupon() {
  const input = document.getElementById('couponInput');
  const message = document.getElementById('couponMessage');
  const code = input.value.trim().toUpperCase();
  
  if (!code) {
    message.textContent = 'Ingresá un código';
    message.className = 'coupon-message error';
    return;
  }
  
  try {
    if (!firebaseDb) {
      initializeFirebase();
    }
    
    const { couponsRef: ref } = getFirebaseCollections();
    if (!ref) {
      message.textContent = 'Error al conectar con el servidor';
      message.className = 'coupon-message error';
      return;
    }
    
    const snapshot = await ref
      .where('code', '==', code)
      .where('active', '==', true)
      .limit(1)
      .get();
    
    if (snapshot.empty) {
      message.textContent = 'Código inválido o expirado';
      message.className = 'coupon-message error';
      return;
    }
    
    const couponDoc = snapshot.docs[0];
    const coupon = couponDoc.data();
    
    // Check expiry
    if (coupon.expiry) {
      // Firestore devuelve un Timestamp (tiene toDate). Con new Date(Timestamp)
      // la fecha quedaba inválida y el cupón no vencía nunca.
      const expiryDate = typeof coupon.expiry.toDate === 'function'
        ? coupon.expiry.toDate()
        : new Date(coupon.expiry);
      if (!Number.isNaN(expiryDate.getTime()) && expiryDate < new Date()) {
        message.textContent = 'Este cupón ha expirado';
        message.className = 'coupon-message error';
        return;
      }
    }
    
    // Check max uses
    if (coupon.maxUses && coupon.uses >= coupon.maxUses) {
      message.textContent = 'Este cupón ya no está disponible';
      message.className = 'coupon-message error';
      return;
    }
    
    // Apply coupon
    appliedCoupon = {
      id: couponDoc.id,
      code: coupon.code,
      type: coupon.type,
      value: coupon.value
    };
    
    // Update UI
    message.textContent = '';
    message.className = 'coupon-message';
    input.value = '';
    
    const appliedDiv = document.getElementById('couponApplied');
    const appliedText = document.getElementById('couponAppliedText');
    const discount = coupon.type === 'percentage' ? `${coupon.value}%` : `$${coupon.value}`;
    appliedText.textContent = `${coupon.code} (-${discount})`;
    appliedDiv.style.display = 'flex';
    
    // Hide input group
    document.querySelector('.coupon-input-group').style.display = 'none';
    
    // Recalculate cart
    updateCartUI();
    showToast('¡Cupón aplicado!');
    
  } catch (error) {
    console.error('Error applying coupon:', error);
    message.textContent = 'Error al verificar cupón';
    message.className = 'coupon-message error';
  }
}

function removeCoupon() {
  appliedCoupon = null;
  
  document.getElementById('couponApplied').style.display = 'none';
  document.querySelector('.coupon-input-group').style.display = 'flex';
  document.getElementById('couponMessage').textContent = '';
  
  updateCartUI();
  showToast('Cupón removido');
}

function calculateCartTotal() {
  let subtotal = cart.reduce((sum, item) => sum + item.price, 0);
  let discount = 0;

  if (appliedCoupon) {
    if (appliedCoupon.type === 'percentage') {
      discount = Math.round(subtotal * (appliedCoupon.value / 100));
    } else {
      discount = appliedCoupon.value;
    }
    discount = Math.min(Math.max(0, Number(discount) || 0), subtotal);
  }

  return {
    subtotal,
    discount,
    total: Math.max(0, subtotal - discount + shippingCost)
  };
}

// ========== SHIPPING CALCULATOR ==========
const SHIPPING_ZONES = {
  // CABA (1000-1029)
  '1000':2500,'1001':2500,'1002':2500,'1003':2500,'1004':2500,'1005':2500,'1006':2500,'1007':2500,'1008':2500,'1009':2500,
  '1010':2500,'1011':2500,'1012':2500,'1013':2500,'1014':2500,'1015':2500,'1016':2500,'1017':2500,'1018':2500,'1019':2500,
  '1020':2500,'1021':2500,'1022':2500,'1023':2500,'1024':2500,'1025':2500,'1026':2500,'1027':2500,'1028':2500,'1029':2500,
  // GBA Norte
  '1602':3000,'1603':3000,'1605':3000,'1606':3000,'1607':3000,'1609':3000,'1610':3000,'1611':3000,'1612':3000,'1613':3000,
  '1614':3000,'1615':3000,'1616':3000,'1617':3000,'1618':3000,'1619':3000,'1620':3000,'1621':3000,'1623':3000,'1625':3000,
  '1629':3000,'1630':3000,'1631':3000,'1632':3000,'1633':3000,'1634':3000,'1636':3000,'1638':3000,'1640':3000,'1641':3000,
  '1642':3000,'1643':3000,'1644':3000,'1645':3000,'1646':3000,'1648':3000,'1650':3000,'1651':3000,'1653':3000,'1655':3000,
  '1657':3000,'1659':3000,'1661':3000,'1663':3000,'1665':3000,
  // GBA Oeste
  '1702':3200,'1704':3200,'1706':3200,'1708':3200,'1712':3200,'1714':3200,'1716':3200,'1718':3200,'1744':3200,'1746':3200,
  '1748':3200,'1752':3200,'1754':3200,'1755':3200,'1757':3200,'1759':3200,'1763':3200,'1765':3200,'1766':3200,'1768':3200,
  // GBA Sur
  '1802':3200,'1804':3200,'1806':3200,'1822':3200,'1824':3200,'1826':3200,'1828':3200,'1832':3200,'1834':3200,'1836':3200,
  '1838':3200,'1842':3200,'1846':3200,'1852':3200,'1854':3200,'1856':3200,'1870':3200,'1871':3200,'1872':3200,'1873':3200,
  '1874':3200,'1875':3200,'1876':3200,'1878':3200,'1879':3200,'1880':3200,'1881':3200,'1882':3200,'1884':3200,'1886':3200,
  '1888':3200,'1889':3200,
  // La Plata
  '1900':3500,'1901':3500,'1902':3500,'1903':3500,'1904':3500
};

function calculateShippingCostLocal(postalCode) {
  let cost = SHIPPING_ZONES[postalCode];
  if (!cost) {
    const prefix = postalCode.substring(0, 2);
    const baPrefixes = ['10','11','12','13','14','15','16','17','18','19'];
    cost = baPrefixes.includes(prefix) ? 4000 : 5500;
  }
  return cost;
}

/**
 * Build the Packages array E-Pick expects from the current cart.
 * Each cart item becomes one package using its own dims (or the safe
 * defaults if Sol hasn't filled them yet for that product).
 */
function buildCartPackages() {
  const DEFAULTS = { sizeWidth: 15, sizeHeight: 10, sizeDepth: 5, weight: 0.25 };
  if (!Array.isArray(cart) || !cart.length) return [DEFAULTS];
  return cart.map(line => {
    const p = (allProducts || []).find(x => x.id === line.id) || {};
    return {
      sizeWidth:  Number(p.ancho) > 0 ? Number(p.ancho) : DEFAULTS.sizeWidth,
      sizeHeight: Number(p.alto)  > 0 ? Number(p.alto)  : DEFAULTS.sizeHeight,
      sizeDepth:  Number(p.largo) > 0 ? Number(p.largo) : DEFAULTS.sizeDepth,
      weight:     Number(p.peso)  > 0 ? Number(p.peso)  : DEFAULTS.weight
    };
  });
}

/**
 * Server-side quote via /api/epick-cotizar. Returns null on any failure so
 * the caller can fall back to the local table.
 */
async function fetchEpickQuote(postalCode) {
  try {
    const resp = await fetch('/api/epick-cotizar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        postal_code_destination: postalCode,
        packages: buildCartPackages()
      })
    });
    if (!resp.ok) return null;
    const data = await resp.json();
    if (!data.success) return null;
    return data;
  } catch (_) {
    return null;
  }
}

/**
 * Pre-checkout coverage check. Asks /api/epick-cobertura whether E-Pick
 * actually delivers to this CP. Returns true / false / null on error.
 * Defaults to "covered" if the endpoint blows up so we don't lock the cart
 * out of every order on a transient API issue.
 */
async function checkEpickCoverage(postalCode, addressFields) {
  try {
    const resp = await fetch('/api/epick-cobertura', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        postal_code: postalCode,
        street: addressFields?.street || '',
        number: addressFields?.number || '',
        city: addressFields?.city || '',
        province: addressFields?.province || ''
      })
    });
    if (!resp.ok) return null;
    const data = await resp.json();
    if (!data.success) return null;
    return !!data.covered;
  } catch (_) {
    return null;
  }
}

async function calculateShippingCost() {
  const postalCode = document.getElementById('postalCode').value.trim();
  const resultDiv = document.getElementById('shippingResult');
  const addressSection = document.getElementById('shippingAddress');
  const priceSpan = document.getElementById('shippingPrice');

  if (!postalCode || !/^\d{4}$/.test(postalCode)) {
    resultDiv.innerHTML = '<span style="color:#e74c3c">Ingresá un código postal válido (4 dígitos numéricos)</span>';
    return;
  }

  resultDiv.innerHTML = '<span>Calculando...</span>';

  // Try server quote first (sandbox today, real E-Pick once credentials land),
  // and fall back to the local table so the UX never breaks.
  let cost;
  const quote = await fetchEpickQuote(postalCode);
  if (quote && typeof quote.price === 'number') {
    cost = quote.price;
  } else {
    cost = calculateShippingCostLocal(postalCode);
  }

  // Coverage check in parallel — if E-Pick explicitly returns "no coverage"
  // we still show the price but warn the customer and disable the pay button
  // so they don't pay for something that can't be shipped.
  const covered = await checkEpickCoverage(postalCode);
  shippingCost = cost;

  if (covered === false) {
    resultDiv.innerHTML = '<span style="color:#e74c3c">⚠️ E-Pick no llega a esta zona. Elegí <strong>retiro en local</strong> o escribinos por WhatsApp para coordinar.</span>';
    priceSpan.textContent = 'Sin cobertura';
    addressSection.style.display = 'flex';
    const payBtn = document.getElementById('mpOpenBtn');
    if (payBtn) {
      payBtn.disabled = true;
      payBtn.dataset.blockedReason = 'no-coverage';
      payBtn.title = 'Esta dirección no tiene cobertura. Elegí retiro o cambialo.';
    }
  } else {
    resultDiv.innerHTML = covered === true
      ? '<span style="color:#27ae60">✓ Cobertura confirmada — envío disponible</span>'
      : '<span style="color:#27ae60">✓ Envío disponible</span>';
    priceSpan.textContent = `$${cost.toLocaleString('es-AR')}`;
    addressSection.style.display = 'flex';
    const payBtn = document.getElementById('mpOpenBtn');
    if (payBtn && payBtn.dataset.blockedReason === 'no-coverage') {
      payBtn.disabled = false;
      delete payBtn.dataset.blockedReason;
      payBtn.removeAttribute('title');
    }
  }
  updateCartUI();
}

function initShipping() {
  const pickupRadio = document.querySelector('input[value="pickup"]');
  const deliveryRadio = document.querySelector('input[value="delivery"]');
  const calculator = document.getElementById('shippingCalculator');
  const addressSection = document.getElementById('shippingAddress');
  const calculateBtn = document.getElementById('calculateShipping');
  const postalInput = document.getElementById('postalCode');

  if (!pickupRadio || !deliveryRadio) return;

  pickupRadio.addEventListener('change', () => {
    calculator.style.display = 'none';
    addressSection.style.display = 'none';
    shippingCost = 0;
    document.getElementById('shippingPrice').textContent = 'Calcular';
    // Pickup never needs E-Pick coverage — re-enable the pay button if it was
    // blocked by a previous "no coverage" delivery attempt.
    const payBtn = document.getElementById('mpOpenBtn');
    if (payBtn && payBtn.dataset.blockedReason === 'no-coverage') {
      payBtn.disabled = false;
      delete payBtn.dataset.blockedReason;
      payBtn.removeAttribute('title');
    }
    updateCartUI();
  });

  deliveryRadio.addEventListener('change', () => {
    calculator.style.display = 'flex';
  });

  calculateBtn.addEventListener('click', calculateShippingCost);
  postalInput.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') calculateShippingCost();
  });

}

// Event listeners para botones de agregar al carrito
document.addEventListener('DOMContentLoaded', async () => {
  // Cargar configuración
  await loadConfig();
  
  // Load testimonials and banner from Firebase
  await loadTestimonials();
  await loadBannerConfig();
  
  // Coupon event listeners
  document.getElementById('applyCouponBtn')?.addEventListener('click', applyCoupon);
  document.getElementById('removeCouponBtn')?.addEventListener('click', removeCoupon);
  document.getElementById('couponInput')?.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      applyCoupon();
    }
  });
  
  // Cargar productos desde Firebase (si está configurado) o fallback a HTML
  const productsLoaded = await loadProducts();

  if (productsLoaded) {
    // Productos cargados dinámicamente desde Firebase
    // Renderizar productos dinámicos
    renderProductsPage(1, 'todos', '');
    
    // Agregar event listeners a los botones dinámicos
    document.querySelectorAll('.add-to-cart').forEach(btn => {
      btn.addEventListener('click', function() {
        const product = this.closest('.product');
        const id = product?.dataset?.id;
        const name = product?.dataset?.name;
        const price = Number(product?.dataset?.price);
        if (id && name && price) {
          addToCart(id, name, price);
        }
      });
    });
  } else {
    // Usar productos estáticos del HTML
    document.querySelectorAll('.add-to-cart').forEach(btn => {
      btn.addEventListener('click', function() {
        const product = this.closest('.product') || this.closest('.pinfo');
        const id = product?.dataset?.id || this.dataset.id;
        const name = product?.dataset?.name || this.dataset.name;
        const price = Number(product?.dataset?.price || this.dataset.price);
        if (id && name && price) {
          addToCart(id, name, price);
        }
      });
    });
  }

  // Inicializar carrito
  updateCartUI();

  // generar categorías/filtros dinámicamente
  generateCategories();
  filterProducts('todos');

  // Agregar listener al selector de productos por página
  const perPageSelect = document.getElementById('productsPerPage');
  if (perPageSelect) {
    perPageSelect.addEventListener('change', (e) => {
      const newPerPage = e.target.value;
      if (newPerPage === 'all') {
        productsPerPage = filteredProducts.length || 100;
      } else {
        productsPerPage = parseInt(newPerPage);
      }
      currentPage = 1;
      const activeFilter = document.querySelector('.filter-btn.active');
      const category = activeFilter?.dataset?.filter || 'todos';
      const searchTerm = document.getElementById('searchInput')?.value || '';
      renderProductsPage(1, category, searchTerm);
    });
  }

  // Agregar listener al botón de cargar más
  const loadMoreBtn = document.getElementById('loadMoreBtn');
  if (loadMoreBtn) {
    loadMoreBtn.addEventListener('click', loadMoreProducts);
  }

  // Personalization checkbox listener
  // Personalization Modal Handlers
  const personalizationModal = document.getElementById('personalizationModal');
  const openFormBtn = document.getElementById('openPersonalizationForm');
  const closeFormBtn = document.getElementById('closePersonalizationModal');

  if (openFormBtn) {
    openFormBtn.addEventListener('click', () => {
      personalizationModal.classList.add('active');
      document.body.style.overflow = 'hidden';
    });
  }

  if (closeFormBtn) {
    closeFormBtn.addEventListener('click', () => {
      personalizationModal.classList.remove('active');
      document.body.style.overflow = '';
    });
  }

  // Close on overlay click
  personalizationModal?.querySelector('.modal-overlay')?.addEventListener('click', () => {
    personalizationModal.classList.remove('active');
    document.body.style.overflow = '';
  });

  // File upload counter
  const fileInput = document.getElementById('personalizationImages');
  const fileCount = document.getElementById('fileCount');

  if (fileInput) {
    fileInput.addEventListener('change', () => {
      const count = fileInput.files.length;
      fileCount.textContent = count === 0 ? 'Ningún archivo seleccionado' : 
                             count === 1 ? '1 archivo seleccionado' : 
                             `${count} archivos seleccionados`;
    });
  }

  // Form submission - sends to WhatsApp with details
  const personalizationForm = document.getElementById('personalizationForm');

  if (personalizationForm) {
    personalizationForm.addEventListener('submit', (e) => {
      e.preventDefault();
      
      const formData = new FormData(personalizationForm);
      const nombre = formData.get('nombre');
      const telefono = formData.get('telefono');
      const producto = formData.get('producto');
      const detalles = formData.get('detalles');
      const notas = formData.get('notas');
      
      let message = `¡Hola! Ya pagué y quiero enviar los detalles de personalización:\n\n`;
      message += `👤 *Nombre:* ${nombre}\n`;
      message += `📱 *WhatsApp:* ${telefono}\n`;
      message += `📦 *Producto:* ${producto}\n\n`;
      message += `✨ *Personalización:*\n${detalles}\n`;
      if (notas) {
        message += `\n📝 *Notas:* ${notas}\n`;
      }
      message += `\n_Adjunto las imágenes por separado si las tengo._`;
      
      const whatsappUrl = `https://wa.me/${CONFIG.WHATSAPP_NUMBER}?text=${encodeURIComponent(message)}`;
      window.open(whatsappUrl, '_blank');
      
      // Close modal and reset form
      personalizationModal.classList.remove('active');
      document.body.style.overflow = '';
      personalizationForm.reset();
      fileCount.textContent = 'Ningún archivo seleccionado';
      
      showToast('¡Listo! Se abrió WhatsApp para enviar los detalles.');
    });
  }

  // inicializar calculadora de precios (only if exists)
  if (document.getElementById('calcProduct')) {
    updateCalc();
    ['calcProduct','calcPersonalizado','calcCaja','calcEnvio','calcCantidad'].forEach(id=>{
      document.getElementById(id)?.addEventListener('input', updateCalc);
    });
    document.getElementById('calcWhatsappBtn')?.addEventListener('click', () => {
      const qty = document.getElementById('calcCantidad').value;
      const prod = document.getElementById('calcProduct').value;
      let details = `Producto: ${prod}\nCantidad: ${qty}`;
      if(document.getElementById('calcPersonalizado').checked) details += '\n+ Personalización';
      if(document.getElementById('calcCaja').checked) details += '\n+ Caja';
      if(document.getElementById('calcEnvio').checked) details += '\n+ Envío';
      details += `\nSubtotal: $${document.getElementById('calcSubtotal').textContent}`;
      window.open(`https://wa.me/${CONFIG.WHATSAPP_NUMBER}?text=Hola!%20Quiero%20consultar%20este%20pedido:%0A%0A${encodeURIComponent(details)}`, '_blank');
    });
  }

  // MercadoPago button (cart). The legacy #mpModal is gone — name/DNI/email
  // /phone now live inside the cart sidebar so processPayment() reads them
  // straight from there.
  const mpBtn = document.getElementById('mpOpenBtn');
  if (mpBtn) {
    mpBtn.addEventListener('click', (e) => {
      e.preventDefault();
      if (esModoWhatsApp()) {
        finalizarPorWhatsApp();
      } else {
        processPayment();
      }
    });
  }

  // Ajustar textos/campos del carrito según el modo de venta activo.
  aplicarModoVenta();

  // Mini-form de compra por WhatsApp (modal)
  document.getElementById('waBuyForm')?.addEventListener('submit', enviarCompraWhatsApp);
  document.getElementById('waBuyClose')?.addEventListener('click', cerrarCompraWhatsApp);
  document.getElementById('waBuyOverlay')?.addEventListener('click', cerrarCompraWhatsApp);

  // Botón "Comprar por WhatsApp" dentro del modal de producto
  document.getElementById('modalBuyWhatsApp')?.addEventListener('click', function(e) {
    e.preventDefault();
    if (currentModalProduct) {
      closeProductModal();
      abrirCompraWhatsApp(currentModalProduct);
    }
  });

  // ========== PRODUCT MODAL EVENT LISTENERS ==========
  const closeModalBtn = document.getElementById('closeProductModal');
  if (closeModalBtn) {
    closeModalBtn.addEventListener('click', function(e) {
      e.preventDefault();
      e.stopPropagation();
      closeProductModal();
    });
  }

  const modalOverlay = document.querySelector('.product-modal-overlay');
  if (modalOverlay) {
    modalOverlay.addEventListener('click', function(e) {
      e.preventDefault();
      closeProductModal();
    });
  }

  const modalAddBtn = document.getElementById('modalAddToCart');
  if (modalAddBtn) {
    modalAddBtn.addEventListener('click', function(e) {
      e.preventDefault();
      if (currentModalProduct) {
        addToCart(currentModalProduct.id, currentModalProduct.name, currentModalProduct.price);
        closeProductModal();
        showToast('¡Agregado al carrito!');
      }
    });
  }

  document.addEventListener('keydown', function(e) {
    if (e.key === 'Escape') {
      const pModal = document.getElementById('productModal');
      if (pModal && pModal.classList.contains('active')) {
        closeProductModal();
      }
    }
  });
});

// Cart sidebar
const cartBtn = document.getElementById('cartBtn');
const cartSidebar = document.getElementById('cartSidebar');
const cartOverlay = document.getElementById('cartOverlay');
const cartClose = document.getElementById('cartClose');

let _releaseCartFocus = null;
function openCart() {
  cartSidebar.classList.add('active');
  cartOverlay.classList.add('active');
  document.body.style.overflow = 'hidden';
  _releaseCartFocus = trapFocus(cartSidebar);
}

function closeCart() {
  cartSidebar.classList.remove('active');
  cartOverlay.classList.remove('active');
  document.body.style.overflow = '';
  if (_releaseCartFocus) { _releaseCartFocus(); _releaseCartFocus = null; }
}

cartBtn?.addEventListener('click', openCart);
cartOverlay?.addEventListener('click', closeCart);
cartClose?.addEventListener('click', closeCart);

// ========== MENÚ MÓVIL ==========
const hamburger = document.querySelector('.hamburger');
const mobileMenu = document.getElementById('mobileMenu');

hamburger?.addEventListener('click', () => {
  hamburger.classList.toggle('active');
  mobileMenu.classList.toggle('active');
  document.body.style.overflow = mobileMenu.classList.contains('active') ? 'hidden' : '';
});

mobileMenu?.querySelectorAll('a').forEach(link => {
  link.addEventListener('click', () => {
    hamburger.classList.remove('active');
    mobileMenu.classList.remove('active');
    document.body.style.overflow = '';
  });
});

// ========== BUSCADOR Y FILTROS ==========
const searchInput = document.getElementById('searchInput');
let filterBtns = []; // se rellenará después de generar los botones dinámicos
const products = document.querySelectorAll('.product');
const noResults = document.getElementById('noResults');

// Genera dinámicamente etiquetas, tarjetas y botones a partir del array CATEGORIES
function generateCategories() {
  const heroTagsContainer = document.getElementById('heroTags');
  const catGrid = document.getElementById('categoryGrid');
  const filterBtnContainer = document.getElementById('filterButtons');

  if (heroTagsContainer) {
    heroTagsContainer.innerHTML = CATEGORIES.map(cat =>
      `<span class="tag" data-filter="${cat.id}">${cat.label}</span>`
    ).join('');
  }

  if (catGrid) {
    catGrid.innerHTML = CATEGORIES.map(cat =>
      `<article class="cat" onclick="filterProducts('${cat.id}')">
          <div class="emoji">${cat.emoji}</div>
          <strong>${cat.label}</strong>
          <span>${cat.description}</span>
        </article>`
    ).join('');
  }

  if (filterBtnContainer) {
    let html = `<button class="filter-btn active" data-filter="todos">Todos</button>`;
    html += CATEGORIES.map(cat =>
      `<button class="filter-btn" data-filter="${cat.id}">${cat.emoji} ${cat.label}</button>`
    ).join('');
    filterBtnContainer.innerHTML = html;
  }

  // refrescar la colección de botones y agregar listeners
  filterBtns = document.querySelectorAll('.filter-btn');
  filterBtns.forEach(btn => {
    btn.addEventListener('click', () => filterProducts(btn.dataset.filter));
  });

  // tags del hero
  document.querySelectorAll('#heroTags .tag').forEach(tag => {
    tag.addEventListener('click', () => {
      const filter = tag.dataset.filter;
      filterProducts(filter);
      document.getElementById('productos')?.scrollIntoView({ behavior: 'smooth' });
    });
  });
}


function filterProducts(category) {
  // Si estamos usando productos dinámicos de Google Sheets
  if (allProducts.length > 0) {
    const searchTerm = searchInput?.value || '';
    renderProductsPage(1, category, searchTerm);
    return;
  }

  // Fallback a filtrado estático de HTML
  let visibleCount = 0;
  const searchTerm = searchInput?.value.toLowerCase() || '';
  const products = document.querySelectorAll('.product');

  products.forEach(product => {
    const productCategory = product.dataset.category;
    const productName = product.dataset.name.toLowerCase();
    const matchesCategory = category === 'todos' || productCategory === category;
    const matchesSearch = productName.includes(searchTerm);

    if (matchesCategory && matchesSearch) {
      product.classList.remove('hidden');
      visibleCount++;
    } else {
      product.classList.add('hidden');
    }
  });

  const noResults = document.getElementById('noResults');
  if (noResults) {
    noResults.style.display = visibleCount === 0 ? 'block' : 'none';
  }

  // Update active filter button
  const filterBtns = document.querySelectorAll('.filter-btn');
  filterBtns.forEach(btn => {
    btn.classList.toggle('active', btn.dataset.filter === category);
  });
}

filterBtns.forEach(btn => {
  btn.addEventListener('click', () => filterProducts(btn.dataset.filter));
});

searchInput?.addEventListener('input', debounce(() => {
  const activeFilter = document.querySelector('.filter-btn.active');
  filterProducts(activeFilter?.dataset.filter || 'todos');
}, 300));

// Price filter removed — Sol prefers the cleaner layout without it.

// ========== LIGHTBOX ==========
const lightbox = document.getElementById('lightbox');
const lightboxImg = document.getElementById('lightboxImg');

function openLightbox(src) {
  if (lightboxImg) lightboxImg.src = src;
  lightbox?.classList.add('active');
  document.body.style.overflow = 'hidden';
}

function closeLightbox() {
  lightbox?.classList.remove('active');
  document.body.style.overflow = '';
}

lightbox?.addEventListener('click', (e) => { 
  if (e.target === lightbox) closeLightbox(); 
});

// ========== GALERÍA DE PRODUCTO ==========
function changeMainImg(thumb) {
  const mainImg = document.getElementById('mainImg');
  if (mainImg) {
    mainImg.src = thumb.src.replace('100', '400').replace('70', '340');
  }
  document.querySelectorAll('.thumbs img').forEach(t => t.classList.remove('active'));
  thumb.classList.add('active');
}

// ========== FAQ ACORDEÓN ==========
document.querySelectorAll('.faq-question').forEach(question => {
  question.addEventListener('click', () => {
    const item = question.parentElement;
    const isActive = item.classList.contains('active');
    document.querySelectorAll('.faq-item').forEach(i => i.classList.remove('active'));
    if (!isActive) item.classList.add('active');
  });
});

// ========== TOAST MEJORADO ==========
function showToast(message, type = 'success') {
  const toast = document.getElementById('toast');
  const toastText = document.getElementById('toastText');

  if (toast && toastText) {
    toast.className = 'toast ' + type;
    toastText.textContent = message;
    toast.classList.add('show');

    setTimeout(() => {
      toast.classList.remove('show');
    }, 3000);
  }
}

// ========== CALCULADORA DE PRECIO ==========
function updateCalc() {
  // Check if calculator elements exist
  const calcProduct = document.getElementById('calcProduct');
  if (!calcProduct) return; // Calculator not present, skip
  
  const prod = calcProduct.value;
  let subtotal = PRICES[prod] || 0;
  if (document.getElementById('calcPersonalizado').checked) subtotal += PRICES.personalizacion;
  if (document.getElementById('calcCaja').checked) subtotal += PRICES.caja;
  if (document.getElementById('calcEnvio').checked) subtotal += PRICES.envio;
  const qty = parseInt(document.getElementById('calcCantidad').value) || 1;
  subtotal *= qty;
  document.getElementById('calcSubtotal').textContent = subtotal.toLocaleString('es-AR');
}

// ========== ANIMACIONES DE SCROLL ==========
const observer = new IntersectionObserver((entries) => {
  entries.forEach(entry => {
    if (entry.isIntersecting) entry.target.classList.add('visible');
  });
}, { threshold: 0.1 });

document.querySelectorAll('.fade-in').forEach(el => observer.observe(el));

// ========== BOTÓN VOLVER ARRIBA ==========
const backToTop = document.getElementById('backToTop');

window.addEventListener('scroll', () => {
  backToTop?.classList.toggle('visible', window.scrollY > 500);
});

backToTop?.addEventListener('click', () => {
  window.scrollTo({ top: 0, behavior: 'smooth' });
});

// ========== FORMULARIO DE CONTACTO ==========
// Mark when the contact form is rendered so we can reject instant-bot submits.
document.addEventListener('DOMContentLoaded', () => {
  const cf = document.getElementById('contactForm');
  if (cf) cf.dataset.loadedAt = String(Date.now());
});

async function handleContactForm(e) {
  e.preventDefault();
  const form = e.target;
  const fd = new FormData(form);
  const nombre  = String(fd.get('nombre') || '').trim();
  const email   = String(fd.get('email') || '').trim();
  const subject = String(fd.get('subject') || '').trim();
  const message = String(fd.get('message') || '').trim();
  const honeypot = String(fd.get('website') || '').trim();

  // --- Anti-spam guards (silent: a real bot wouldn't see the toast anyway) ---
  // 1) Honeypot: if filled, it's a bot
  if (honeypot) {
    showToast('¡Mensaje enviado!');
    form.reset();
    return;
  }
  // 2) Min dwell time: humans take more than 2 seconds to read+fill the form
  const loadedAt = Number(form.dataset.loadedAt || 0);
  if (loadedAt > 0 && Date.now() - loadedAt < 2000) {
    showToast('¡Mensaje enviado!');
    form.reset();
    return;
  }
  // 3) Per-session rate limit (max 3 submissions per session)
  const submits = Number(sessionStorage.getItem('contactSubmits') || 0);
  if (submits >= 3) {
    showToast('Ya enviaste varios mensajes. Probá por WhatsApp si necesitás respuesta rápida.', 'error');
    return;
  }

  // --- Field validation ---
  if (nombre.length < 2) {
    showToast('Ingresá tu nombre', 'error'); return;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    showToast('Por favor ingresá un email válido', 'error'); return;
  }
  if (message.length < 10) {
    showToast('El mensaje es muy corto (mínimo 10 caracteres)', 'error'); return;
  }

  try {
    if (!firebaseDb) initializeFirebase();
    await firebaseDb.collection('mensajes').add({
      nombre,
      email,
      subject: subject || '(sin asunto)',
      message,
      visto: false,
      respondido: false,
      createdAt: firebase.firestore.FieldValue.serverTimestamp(),
      userAgent: (navigator.userAgent || '').substring(0, 200)
    });
    sessionStorage.setItem('contactSubmits', String(submits + 1));
    showToast('¡Mensaje enviado! Te responderemos pronto.');
    trackContactSubmit?.();
    form.reset();
    form.dataset.loadedAt = String(Date.now()); // reset dwell-time anchor
  } catch (err) {
    console.error('Contact form error:', err.message);
    showToast('No se pudo enviar. Probá por WhatsApp.', 'error');
  }
}

// ========== TECLADO ==========
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closeLightbox();
    closeCart();
    closeChatbot();
    hamburger?.classList.remove('active');
    mobileMenu?.classList.remove('active');
    document.body.style.overflow = '';
  }
});

// ========== SHORTS PLAY/PAUSE ==========
document.querySelectorAll('.short-card').forEach(card => {
  const video = card.querySelector('video');
  const btn = card.querySelector('.short-play-btn');
  if (!video || !btn) return;
  function toggle() {
    if (video.paused) {
      video.play();
      btn.classList.add('hidden');
    } else {
      video.pause();
      btn.classList.remove('hidden');
    }
  }
  card.addEventListener('click', toggle);
  video.addEventListener('ended', () => btn.classList.remove('hidden'));
});

// ========== LOADER ==========
window.addEventListener('load', () => {
  const loader = document.getElementById('loader');
  if (loader) {
    setTimeout(() => loader.classList.add('fade-out'), 1600);
  }
});

// ========== CHATBOT ==========
const chatbotBtn = document.getElementById('chatbotBtn');
const chatbotWindow = document.getElementById('chatbotWindow');
const chatbotClose = document.getElementById('chatbotClose');
const chatMessages = document.getElementById('chatMessages');
const chatInput = document.getElementById('chatInput');
const chatSend = document.getElementById('chatSend');

// Base de conocimiento del bot
const botKnowledge = {
  // Saludos
  'hola': '¡Hola! 👋 Soy el asistente de NYC Designs. ¿En qué puedo ayudarte?',
  'buenas': '¡Hola! 👋 ¿Cómo puedo ayudarte hoy?',
  'buen dia': '¡Buen día! 👋 ¿Qué necesitás saber?',
  'buenas tardes': '¡Buenas tardes! 👋 ¿En qué te puedo ayudar?',
  
  // Precios
  'precio': 'Los precios varían según el producto:\n\n☕ Tazas: desde $4.500\n🎁 Packs regalo: desde $8.900\n📅 Calendarios: desde $6.200\n\n¿Te interesa alguno en particular?',
  'cuanto sale': 'Los precios varían según el producto:\n\n☕ Tazas: desde $4.500\n🎁 Packs regalo: desde $8.900\n📅 Calendarios: desde $6.200',
  'cuanto cuesta': 'Los precios arrancan desde $4.500 para tazas. ¿Querés ver el catálogo completo?',
  
  // Envíos
  'envio': '📦 Tenemos dos opciones:\n\n1. **Retiro** en nuestro punto (gratis)\n2. **E-Pick** a domicilio (costo según zona)\n\nAl despachar te mandamos el código de seguimiento.',
  'envios': '📦 Enviamos a todo el país por E-Pick, o podés retirar gratis.',
  'retiro': '📍 Coordinamos el retiro por WhatsApp. Te pasamos dirección y horarios disponibles.',
  'domicilio': '🚚 Sí, enviamos a domicilio por E-Pick a todo el país.',
  
  // Pagos
  'pago': '💳 Aceptamos todos los medios de pago a través de MercadoPago: tarjetas de crédito, débito y transferencia bancaria. ¡Pagás 100% seguro!',
  'pagos': '💳 Pagás fácil con MercadoPago. Aceptamos tarjetas de crédito, débito y transferencia. ¡100% seguro!',
  'transferencia': '🏦 Sí, aceptamos transferencia bancaria a través de MercadoPago. ¡Fácil y seguro!',
  'mercadopago': '¡Sí! Usamos MercadoPago para todos los pagos. Podés usar tarjeta de crédito, débito o transferencia bancaria. ¡Pagás 100% seguro!',
  'medios de pago': 'Aceptamos todos los medios de pago a través de MercadoPago: tarjetas de crédito, débito y transferencia bancaria. ¡Pagás 100% seguro!',
  'como pago': 'Pagás fácil con MercadoPago. Aceptamos tarjetas de crédito, débito y transferencia. Al finalizar tu compra, te redirige automáticamente.',
  
  // Tiempo / Producción
  // NOTE: 'horario' and 'atienden' responses are updated dynamically 
  // by loadBannerConfig() when Firebase config is loaded
  'tiempo': '⏱️ Productos en stock: 1-2 días.\nPersonalizados: 3-7 días hábiles.',
  'tarda': '⏱️ Los personalizados tardan 3-7 días hábiles. Productos en stock salen más rápido.',
  'demora': '⏱️ Personalizados: 3-7 días hábiles + envío.',
  'cuando llega': '📅 Depende si es personalizado (3-7 días) + tiempo de envío según tu zona.',
  
  // Personalizados
  'personalizado': '✨ ¡Sí hacemos personalizados!\n\nPodés mandarnos:\n• Tu foto\n• Un diseño\n• Una idea\n\nY lo armamos juntos. Escribinos por WhatsApp para coordinar.',
  'personalizar': '✨ Mandanos tu idea por WhatsApp y lo armamos juntos. Podés enviar fotos, textos o diseños.',
  'foto': '📷 ¡Sí! Podés mandarnos tu foto y la sublimamos en la taza. Queda hermoso para regalar.',
  
  // Productos
  'taza': '☕ Tenemos tazas sublimadas de cerámica. Vienen con diseños NYC o las personalizamos con tu foto/texto.',
  'tazas': '☕ Nuestras tazas son de cerámica sublimada. Están en la categoría Tazas & Vasos. Desde $4.500.',
  'vasos': '🥤 También tenemos vasos personalizados. Buscalos en Tazas & Vasos.',
  'regalo': '🎁 Tenemos kits para fiestas y eventos armados con taza + caja presentación. Ideales para cumpleaños o fechas especiales.',
  'calendario': '📅 Hacemos calendarios personalizados con tus fotos. Encontralos en Imprimibles & Plantillas.',
  'stickers': '✨ Tenemos stickers para celular, notebook y más. Todos personalizables.',
  'polaroid': '📸 Los polaroids están en la sección Fotos & Recuerdos. Personalizados con tus fotos.',
  'cuadro': '🖼️ Los cuadros están en Decoración. Personalizados para tu hogar.',
  'totebag': '👜 Las totebags están en Accesorios. Personalizadas con tu diseño.',
  'cumpleanos': '🎉 Para cumpleaños tenemos la sección Fiestas & Eventos con kits completos.',
  'imprimible': '📄 Los imprimibles y plantillas digitales los encontrás en Imprimibles & Plantillas.',
  
  // Contacto
  'whatsapp': `📱 Escribinos directo: wa.me/${CONFIG.WHATSAPP_NUMBER}`,
  'instagram': `📸 Seguinos en @${CONFIG.INSTAGRAM_USER}`,
  'contacto': `📬 Podés escribirnos por:\n\n• WhatsApp: wa.me/${CONFIG.WHATSAPP_NUMBER}\n• Instagram: @${CONFIG.INSTAGRAM_USER}`,
  'telefono': `📱 Atendemos por WhatsApp: wa.me/${CONFIG.WHATSAPP_NUMBER}`,
  
  // Horarios
  'horario': '⏰ Atención:\n\nLunes a Viernes: 10:00 - 19:00\nSábados: 10:00 - 14:00',
  'atienden': '⏰ Lunes a Viernes 10-19hs, Sábados 10-14hs.',
  
  // Local
  'local': '📍 No tenemos local físico, pero sí punto de retiro. Coordinamos por WhatsApp.',
  'direccion': '📍 Te pasamos la dirección del punto de retiro cuando confirmes tu pedido.',
  'donde estan': '📍 Trabajamos con punto de retiro. Te mandamos la ubicación por WhatsApp.',
  
  // Garantía
  'garantia': '✅ Si hay algún problema con tu producto, lo resolvemos. Escribinos por WhatsApp.',
  'cambio': '🔄 Si hay algún defecto, hacemos cambio sin problema. Avisanos dentro de las 48hs de recibirlo.',
  'devolucion': '🔄 Aceptamos devoluciones por defectos de fabricación. Escribinos y lo solucionamos.',
  
  // Despedida
  'gracias': '¡De nada! 😊 Cualquier otra duda, escribime.',
  'chau': '¡Chau! 👋 Que tengas un excelente día.',
  'adios': '¡Hasta luego! 👋 Gracias por tu consulta.',
  
  // Comprar
  'comprar': '🛒 Para comprar:\n\n1. Elegí tus productos\n2. Agregalos al carrito\n3. Finalizá el pago con MercadoPago\n\n¡Es súper fácil!',
  'como compro': '🛒 Agregá productos al carrito y pagá con MercadoPago de forma segura. Si es personalizado, te contactamos después.',
  'pedir': '🛒 Podés armar tu pedido desde la tienda o escribirnos directo por WhatsApp si tenés algo específico en mente.',
  
  // Humano
  'humano': `👤 Si preferís hablar con una persona, escribinos por WhatsApp: wa.me/${CONFIG.WHATSAPP_NUMBER}`,
  'persona': `👤 Claro, te atendemos por WhatsApp: wa.me/${CONFIG.WHATSAPP_NUMBER}`,
  'operador': `👤 Te paso con atención humana: wa.me/${CONFIG.WHATSAPP_NUMBER}`
};

const defaultResponses = [
  'No estoy seguro de entender. ¿Podrías reformular tu pregunta?',
  'Mmm, no tengo esa info. ¿Querés que te pase con atención por WhatsApp?',
  'No encontré una respuesta para eso. Probá preguntando sobre precios, envíos, o productos.'
];

const quickReplies = [
  '💰 Precios',
  '🚚 Envíos', 
  '⏱️ Tiempos',
  '✨ Personalizar',
  '👤 Hablar con humano'
];

function sanitizeHTML(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML.replace(/\n/g, '<br>');
}

function addMessage(text, isBot = false, showQuickReplies = false) {
  const messageDiv = document.createElement('div');
  messageDiv.className = `chat-message ${isBot ? 'bot' : 'user'}`;
  messageDiv.innerHTML = sanitizeHTML(text);
  chatMessages?.appendChild(messageDiv);

  if (showQuickReplies && isBot) {
    const quickDiv = document.createElement('div');
    quickDiv.className = 'quick-replies';
    quickReplies.forEach(reply => {
      const btn = document.createElement('button');
      btn.className = 'quick-reply';
      btn.textContent = reply;
      btn.onclick = () => sendMessage(reply);
      quickDiv.appendChild(btn);
    });
    chatMessages?.appendChild(quickDiv);
  }

  if (chatMessages) chatMessages.scrollTop = chatMessages.scrollHeight;
}

function showTyping() {
  const typingDiv = document.createElement('div');
  typingDiv.className = 'chat-message bot typing';
  typingDiv.id = 'typing';
  typingDiv.innerHTML = '<span></span><span></span><span></span>';
  chatMessages?.appendChild(typingDiv);
  if (chatMessages) chatMessages.scrollTop = chatMessages.scrollHeight;
}

function hideTyping() {
  const typing = document.getElementById('typing');
  if (typing) typing.remove();
}

function getBotResponse(message) {
  const msg = message.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  
  for (const [key, response] of Object.entries(botKnowledge)) {
    if (msg.includes(key)) {
      return response;
    }
  }
  
  return defaultResponses[Math.floor(Math.random() * defaultResponses.length)];
}

function sendMessage(text = null) {
  const message = text || chatInput?.value.trim();
  if (!message) return;

  addMessage(message, false);
  if (chatInput) chatInput.value = '';

  showTyping();

  setTimeout(() => {
    hideTyping();
    const response = getBotResponse(message);
    addMessage(response, true, message.toLowerCase().includes('hola') || message.toLowerCase().includes('buenas'));
  }, 800 + Math.random() * 700);
}

function openChatbot() {
  chatbotWindow?.classList.add('active');
  chatbotBtn?.classList.remove('has-notification');
  
  const quickRepliesEl = document.getElementById('quickReplies');
  if (quickRepliesEl) {
    quickRepliesEl.classList.add('active');
  }
  
  if (chatMessages && chatMessages.children.length === 0) {
    setTimeout(() => {
      addMessage('¡Hola! Soy NYC Designs. ¿En qué puedo ayudarte?', true, false);
    }, 500);
  }
}

function closeChatbot() {
  chatbotWindow?.classList.remove('active');
}

chatbotBtn?.addEventListener('click', () => {
  if (chatbotWindow?.classList.contains('active')) {
    closeChatbot();
  } else {
    openChatbot();
  }
});

chatbotClose?.addEventListener('click', closeChatbot);

// Quick replies listeners
const quickReplyBtns = document.querySelectorAll('.quick-reply:not(.whatsapp-btn)');
quickReplyBtns.forEach(btn => {
  btn.addEventListener('click', (e) => {
    e.preventDefault();
    const msg = btn.dataset.msg;
    if (msg) {
      if (!chatbotWindow?.classList.contains('active')) {
        openChatbot();
      }
      sendMessage(msg);
    }
  });
});
chatSend?.addEventListener('click', () => sendMessage());
chatInput?.addEventListener('keypress', (e) => {
  if (e.key === 'Enter') sendMessage();
});

// Exit popup removed (BIENVENIDO10 coupon retired by the client)
function showExitPopup() { /* no-op kept for legacy onclick handlers */ }
function closeExitPopup() { /* no-op kept for legacy onclick handlers */ }

// ========== CONTADOR ANIMADO ==========
function animateCounters() {
  const counters = document.querySelectorAll('.proof-number[data-target]');

  if (counters.length === 0) {
    console.warn('No counters found');
    return;
  }

  counters.forEach(counter => {
    const target = parseInt(counter.getAttribute('data-target'));
    if (!target || isNaN(target)) return;

    let hasAnimated = false;

    const runAnimation = () => {
      if (hasAnimated) return;
      hasAnimated = true;

      let current = 0;
      const increment = target / 100;

      const timer = setInterval(() => {
        current += increment;
        if (current >= target) {
          counter.textContent = target;
          clearInterval(timer);
        } else {
          counter.textContent = Math.floor(current);
        }
      }, 20);
    };

    const observer = new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting) {
        runAnimation();
        observer.disconnect();
      }
    }, { threshold: 0.1 });

    observer.observe(counter);
  });

}

// ========== STOCK WARNINGS (real data only) ==========
function updateStockWarnings() {
  document.querySelectorAll('.product').forEach(product => {
    const id = product.dataset.id;
    const p = allProducts.find(prod => prod.id === id);
    if (!p) return;
    const stock = parseInt(p.stock, 10);
    if (!isNaN(stock) && stock > 0 && stock <= 5) {
      const stockEl = product.querySelector('.price span:last-child');
      if (stockEl) {
        const warning = document.createElement('span');
        warning.className = 'stock-warning';
        warning.textContent = `¡Solo ${stock} disponibles!`;
        stockEl.parentNode.insertBefore(warning, stockEl);
        stockEl.style.display = 'none';
      }
    }
  });
}

// Cuotas: shown only when Firestore configuracion.installments.enabled is true.
// Sol can flip the switch from admin → Configuración.
function addInstallments(config) {
  const enabled = !!(config && config.enabled);
  const installments = Number(config?.count) || 3;
  if (!enabled) return;
  document.querySelectorAll('.product .price strong').forEach(priceEl => {
    const price = parseInt(priceEl.textContent.replace(/\D/g, ''));
    if (price >= 3000) {
      const installment = Math.floor(price / installments);
      const installmentEl = document.createElement('div');
      installmentEl.className = 'installments';
      installmentEl.innerHTML = `o <strong>${installments} cuotas de $${installment.toLocaleString('es-AR')}</strong>`;
      priceEl.parentNode.appendChild(installmentEl);
    }
  });
}

// ========== SKELETON LOADING ==========
function showProductSkeletons() {
  const grid = document.getElementById('productGrid');
  if (!grid) return;

  grid.innerHTML = Array(8).fill('').map(() => `
    <article class="product skeleton-product">
      <div class="skeleton" style="height: 200px;"></div>
      <div style="padding: 16px;">
        <div class="skeleton skeleton-text"></div>
        <div class="skeleton skeleton-text short"></div>
        <div class="skeleton" style="height: 40px; margin-top: 12px;"></div>
      </div>
    </article>
  `).join('');
}

// ========== INICIALIZAR MEJORAS ==========
document.addEventListener('DOMContentLoaded', () => {
  initShipping();
  setTimeout(animateCounters, 300);

  setTimeout(() => {
    updateStockWarnings();
    // Cuotas are off by default — loadBannerConfig pulls installments config
    // from Firestore and re-invokes addInstallments() when products render.
  }, 1500);
});

// ========== PAYMENT SUCCESS HANDLER ==========
function showPersonalizationSection() {
  const section = document.getElementById('personalizados');
  if (section) {
    section.style.display = 'block';
    section.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

/**
 * Render the "Tu producto digital está listo" section by polling our public
 * order-lookup endpoint until the MP webhook has had time to write the order
 * to Firestore. Adds buttons to receive the download by WhatsApp (deep-link
 * to the customer's own WhatsApp number or to NYC Designs).
 */
async function showDigitalDeliveryIfAny(paymentId) {
  if (!paymentId) return;
  const section = document.getElementById('entregaDigital');
  const itemsEl = document.getElementById('entregaDigitalItems');
  const actionsEl = document.getElementById('entregaDigitalActions');
  if (!section || !itemsEl || !actionsEl) return;

  // Webhook may need a few seconds to land — retry briefly.
  let data = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const resp = await fetch(`/api/order-lookup?payment_id=${encodeURIComponent(paymentId)}`);
      if (resp.ok) {
        data = await resp.json();
        if (data?.success) break;
      }
    } catch (_) { /* swallow, retry */ }
    await new Promise(r => setTimeout(r, 1500));
  }
  if (!data?.success || !data.is_digital) return;

  const virtualItems = (data.items || []).filter(i => i.kind === 'virtual' && i.download_url);
  if (virtualItems.length === 0) return;

  itemsEl.innerHTML = virtualItems.map(i => `
    <div style="padding:14px 0;border-bottom:1px solid rgba(138,111,106,.15);">
      <div style="font-weight:700;margin-bottom:8px;">${escapeHtml(i.title)}</div>
      <a href="${escapeHtml(i.download_url)}" target="_blank" rel="noopener noreferrer"
         class="btn primary"
         style="display:inline-flex;align-items:center;gap:6px;">
        ⬇ Abrir / Descargar
      </a>
    </div>
  `).join('');

  // WhatsApp deep-link with the links pre-filled — works on every device.
  // The customer is the one who hits "send" in their own WhatsApp.
  const allLinks = virtualItems.map(i => `• ${i.title}\n${i.download_url}`).join('\n\n');
  const waMessage = encodeURIComponent(`Hola NYC Designs! Acabo de comprar y este es mi pedido digital:\n\n${allLinks}`);
  actionsEl.innerHTML = `
    <a href="https://wa.me/5491160490630?text=${waMessage}" target="_blank" rel="noopener noreferrer"
       class="btn primary" style="background:#25D366;border-color:#25D366;">
      💬 Recibir por WhatsApp
    </a>
    <button type="button" class="btn" onclick="(async () => {
      try { await navigator.clipboard.writeText(${JSON.stringify(virtualItems.map(i => i.download_url).join('\n'))});
        showToast('Link copiado', 'success'); } catch (_) {}
    })()">📋 Copiar link</button>
  `;

  section.style.display = 'block';
  section.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function checkPaymentReturn() {
  const urlParams = new URLSearchParams(window.location.search);
  const status = urlParams.get('collection_status') || urlParams.get('status');

  if (status === 'approved') {
    const ref = urlParams.get('external_reference');
    const paymentId = urlParams.get('payment_id') || urlParams.get('collection_id');

    // Resiliencia: avisamos al backend con los datos del redirect para que
    // arme el pedido + mande los comprobantes AUNQUE MercadoPago nos bloquee
    // la lectura del pago. Es idempotente: si el webhook ya lo creó, no
    // duplica. Fire-and-forget: no bloquea la UI.
    if (ref && paymentId) {
      fetch('/api/confirm-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ external_reference: ref, payment_id: paymentId, status: 'approved' })
      }).catch(() => {});
    }

    // Show the digital-delivery section if the order qualifies. If not, the
    // legacy personalización section is shown so the customer can send fotos.
    if (paymentId) {
      showDigitalDeliveryIfAny(paymentId).then(() => {
        const digital = document.getElementById('entregaDigital');
        if (!digital || digital.style.display === 'none') {
          showPersonalizationSection();
        }
      });
    } else {
      showPersonalizationSection();
    }

    showToast('¡Pago exitoso! Te llegará un mail con el detalle.', 'success');

    // Clear cart after successful payment
    cart = [];
    localStorage.setItem('nycCart', JSON.stringify(cart));
    updateCartUI();

    // Track purchase
    if (ref || paymentId) {
      trackPurchase(ref || paymentId, 0);
    }

    // Clean URL
    window.history.replaceState({}, document.title, window.location.pathname);

  } else if (status === 'failure' || status === 'rejected') {
    showToast('El pago no se completó. Intentá de nuevo.', 'error');
  } else if (status === 'pending') {
    showToast('Tu pago está pendiente de confirmación.', 'warning');
  }
}

document.addEventListener('DOMContentLoaded', checkPaymentReturn);

// ========== ANALYTICS TRACKING ==========

function trackEvent(eventName, params = {}) {
  // Google Analytics 4
  if (typeof gtag !== 'undefined') {
    gtag('event', eventName, params);
  }

}

// Track add to cart
const originalAddToCart = addToCart;
addToCart = function(id, name, price) {
  trackEvent('add_to_cart', {
    currency: 'ARS',
    value: price,
    items: [{ item_id: id, item_name: name, price: price }]
  });
  return originalAddToCart.apply(this, arguments);
};

// Track begin checkout
function trackBeginCheckout() {
  const total = cart.reduce((sum, item) => sum + item.price, 0);
  trackEvent('begin_checkout', {
    currency: 'ARS',
    value: total,
    items: cart.map(item => ({
      item_id: item.id,
      item_name: item.name,
      price: item.price,
      quantity: 1
    }))
  });
}

// Track purchase (call after successful payment)
function trackPurchase(orderId, total) {
  trackEvent('purchase', {
    transaction_id: orderId,
    currency: 'ARS',
    value: total,
    items: cart.map(item => ({
      item_id: item.id,
      item_name: item.name,
      price: item.price,
      quantity: 1
    }))
  });
}

// Track product view (in modal)
const originalOpenProductModal = openProductModal;
openProductModal = function(productData) {
  trackEvent('view_item', {
    currency: 'ARS',
    value: productData.price,
    items: [{
      item_id: productData.id,
      item_name: productData.name,
      price: productData.price,
      item_category: productData.category
    }]
  });
  return originalOpenProductModal.apply(this, arguments);
};

// Track search
function trackSearch(searchTerm) {
  if (searchTerm && searchTerm.length > 2) {
    trackEvent('search', { search_term: searchTerm });
  }
}

// Track contact form
function trackContactSubmit() {
  trackEvent('generate_lead', { lead_type: 'contact_form' });
}

// ========== MERCADOPAGO CHECKOUT MEJORADO ==========

async function processPayment() {
  if (cart.length === 0) {
    showToast('El carrito está vacío', 'error');
    return;
  }

  const payBtn = document.getElementById('mpOpenBtn');
  if (payBtn) {
    payBtn.disabled = true;
    payBtn.classList.add('loading');
  }

  try {
    trackBeginCheckout();

    const name = document.getElementById('mpName')?.value?.trim() || '';
    const email = document.getElementById('mpEmail')?.value?.trim() || '';
    const phone = document.getElementById('mpPhone')?.value?.trim() || '';
    const dni = document.getElementById('mpDni')?.value?.trim() || '';

    // Quick sanity on the new in-cart contact form so we don't ship empty
    // payer data to MercadoPago.
    if (!name || !email || !phone || !dni) {
      showToast('Completá nombre, DNI, email y teléfono para continuar', 'error');
      if (payBtn) { payBtn.disabled = false; payBtn.classList.remove('loading'); }
      return;
    }
    if (!/^[0-9]{7,9}$/.test(dni)) {
      showToast('Revisá el DNI (solo números, 7-9 dígitos)', 'error');
      if (payBtn) { payBtn.disabled = false; payBtn.classList.remove('loading'); }
      return;
    }

    // Build items - include shipping as line item if delivery
    const items = cart.map(item => ({
      id: String(item.id || '1'),
      title: item.name || 'Producto',
      quantity: parseInt(item.quantity) || 1,
      unit_price: parseFloat(item.price) || 0
    }));

    if (items.some(i => i.unit_price === 0)) {
      showToast('Error: algún producto no tiene precio. Revisá el carrito.', 'error');
      throw new Error('unit_price is 0 for one or more items');
    }

    if (shippingCost > 0) {
      items.push({
        id: 'shipping',
        title: 'Envío a domicilio',
        quantity: 1,
        unit_price: shippingCost
      });
    }

    const { total } = calculateCartTotal();
    const shippingType = document.querySelector('input[name="shipping"]:checked')?.value || 'pickup';

    // Envío a domicilio de productos físicos: sin costo calculado no se paga
    // (antes se podía pagar con envío elegido y $0 de envío).
    const hayFisicos = cart.some(line => {
      const p = (allProducts || []).find(x => x.id === line.id);
      return !p || p.kind !== 'virtual';
    });
    if (shippingType === 'delivery' && hayFisicos && !(shippingCost > 0)) {
      showToast('Calculá el costo de envío con tu código postal antes de pagar', 'error');
      if (payBtn) { payBtn.disabled = false; payBtn.classList.remove('loading'); }
      return;
    }

    // Datos del checkout que el webhook necesita después del pago.
    // Van como objeto en `checkout_data` → el backend los manda en el campo
    // `metadata` de la preferencia. NO se meten en external_reference porque
    // ese campo tiene un tope de 256 caracteres en MercadoPago y al pasarlo
    // el checkout fallaba con CPT01 al momento de pagar.
    const checkout_data = {
      timestamp: Date.now(),
      shipping_type: shippingType,
      postal_code: document.getElementById('postalCode')?.value || '',
      customer: { name, email, phone, dni },
      address: shippingType === 'delivery' ? {
        street: document.getElementById('addressStreet')?.value || '',
        number: document.getElementById('addressNumber')?.value || '',
        extra:  document.getElementById('addressExtra')?.value || '',
        city:   document.getElementById('addressCity')?.value || '',
        province: document.getElementById('addressProvince')?.value || '',
        notes:  document.getElementById('addressNotes')?.value || ''
      } : null,
      // Real package list — webhook reuses it when calling get_etiquetas
      packages: buildCartPackages()
    };

    const response = await fetch('/api/create-preference', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items,
        payer: { name: name || 'Cliente', email, phone },
        checkout_data,
        // El servidor valida el cupón y aplica el descuento en MercadoPago.
        coupon_code: appliedCoupon?.code || ''
      })
    });

    // 400 / 409: el servidor explica qué corregir (stock, envío, cupón).
    // Se le muestra ese mensaje al cliente en vez de un error genérico.
    if (response.status === 400 || response.status === 409) {
      const problema = await response.json().catch(() => ({}));
      showToast(problema.error || 'Revisá tu carrito e intentá de nuevo.', 'error');
      if (payBtn) { payBtn.disabled = false; payBtn.classList.remove('loading'); }
      return;
    }

    if (!response.ok) {
      throw new Error(`Error del servidor: ${response.status}`);
    }

    const data = await response.json();

    if (data.error) {
      throw new Error(data.details || data.error);
    }

    if (data.init_point) {
      // Validate URL points to MercadoPago
      const payUrl = new URL(data.init_point);
      if (!payUrl.hostname.endsWith('mercadopago.com') && !payUrl.hostname.endsWith('mercadopago.com.ar')) {
        throw new Error('URL de pago no válida');
      }
      // Order is saved by the webhook after payment confirmation (not here)
      window.location.href = data.init_point;
    } else {
      throw new Error('No se recibió URL de pago');
    }

  } catch (error) {
    console.error('Payment error:', error);
    showToast('Error al procesar el pago. Intentá de nuevo.', 'error');
    if (payBtn) {
      payBtn.disabled = false;
      payBtn.classList.remove('loading');
    }
  }
}

async function saveOrderToFirebase(orderData) {
  if (!firebaseDb) return;

  try {
    await firebaseDb.collection('pedidos').add({
      ...orderData,
      status: 'pendiente',
      createdAt: firebase.firestore.FieldValue.serverTimestamp()
    });
  } catch (error) {
    console.error('Error saving order:', error);
  }
}

// ========== EXPONER FUNCIONES GLOBALES ==========
window.openLightbox = openLightbox;
window.closeLightbox = closeLightbox;
window.changeMainImg = changeMainImg;
window.removeFromCart = removeFromCart;
window.filterProducts = filterProducts;
window.handleContactForm = handleContactForm;
window.applyCoupon = applyCoupon;
window.removeCoupon = removeCoupon;
window.openProductModal = openProductModal;
window.openProductByIndex = openProductByIndex;
window.closeProductModal = closeProductModal;
window.showPersonalizationSection = showPersonalizationSection;
window.showExitPopup = showExitPopup;
window.closeExitPopup = closeExitPopup;
window.showToast = showToast;
window.showProductSkeletons = showProductSkeletons;
window.trackBeginCheckout = trackBeginCheckout;
window.trackPurchase = trackPurchase;
window.trackSearch = trackSearch;
window.trackContactSubmit = trackContactSubmit;
window.processPayment = processPayment;
window.calculateShippingCost = calculateShippingCost;
