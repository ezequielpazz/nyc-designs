/* ============================================
   FIREBASE CONFIGURATION
   ============================================ */

const firebaseConfig = {
    apiKey: "AIzaSyDTZdpmpGLxOQVVw0Q3k4g2yKzZZ8K8XIw",
    authDomain: "nyc-designs.firebaseapp.com",
    projectId: "nyc-designs",
    storageBucket: "nyc-designs.firebasestorage.app",
    messagingSenderId: "377493242036",
    appId: "1:377493242036:web:c1ded401db8fbdc08017e1",
    measurementId: "G-6NZTMSC6XR"
};

const CLOUDINARY_CONFIG = {
    cloudName: 'dgbdzcgkg',
    uploadPreset: 'nyc_designs'
};

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

// Authorized admin emails
const AUTHORIZED_EMAILS = [
    "newyorkcitydesigns4@gmail.com",
    "javierituarte20@gmail.com",
    "javierituarte2000@gmail.com"
];

function checkAuthorization(email) {
    return AUTHORIZED_EMAILS.includes(email.toLowerCase());
}

// Inicializar Firebase COMPAT
firebase.initializeApp(firebaseConfig);

// App Check (anti-bot). Se activa solo con la clave real de reCAPTCHA v3;
// con el placeholder queda inactivo y no rompe el panel.
const RECAPTCHA_V3_SITE_KEY = 'TU_RECAPTCHA_V3_SITE_KEY';
try {
    if (RECAPTCHA_V3_SITE_KEY.indexOf('TU_') !== 0 && firebase.appCheck) {
        firebase.appCheck().activate(RECAPTCHA_V3_SITE_KEY, true);
    }
} catch (e) {
    console.warn('App Check no activado:', e.message);
}

const auth = firebase.auth();
const db = firebase.firestore();

// Google provider
const googleProvider = new firebase.auth.GoogleAuthProvider();
googleProvider.setCustomParameters({
    prompt: 'select_account'
});

/* ============================================
   VARIABLES GLOBALES Y ESTADO
   ============================================ */

let currentUser = null;
let allProducts = [];
let currentEditingProductId = null;
let currentWizardStep = 1;
let productFormData = {
    nombre: '',
    tipo: 'fisico',       // 'fisico' | 'virtual' — virtual products skip E-Pick and are delivered via download link
    archivoUrl: '',       // only used when tipo === 'virtual'
    productType: '',
    variante: '',
    descripcion: '',
    precio: 0,
    precio_anterior: null,
    categoria: '',
    stock: 'ilimitado',
    orden: 0,
    visible: true,
    destacado: false,
    badges: [],
    imagenes: [null, null, null, null, null],
    material: '',
    medidas: '',
    cuidados: '',
    // Shipping dimensions (consumed by /api/epick-cotizar and api/webhook.js
    // when calling get_etiquetas). Empty values fall back to EPICK_CONFIG.DEFAULT_PACKAGE.
    peso: null,
    largo: null,
    ancho: null,
    alto: null
};

/**
 * Auto-extract a variant when Sol leaves the field empty. Mirrors the
 * same heuristic the storefront uses.
 */
function extractVariantFromName(name) {
    if (!name) return '';
    const n = String(name).trim();
    const paren = n.match(/\(([^)]+)\)/);
    if (paren) return paren[1].trim();
    const qty = n.match(/^(\d+\s+[A-Za-zÁÉÍÓÚáéíóúñÑ]+(?:\s+[A-Za-zÁÉÍÓÚáéíóúñÑ]+)?)/);
    if (qty) return qty[1].trim();
    const dim = n.match(/(\d+\s*x\s*\d+)/i);
    if (dim) return dim[1].replace(/\s+/g, '').toLowerCase();
    const setColor = n.match(/Set\s+\w+/i);
    if (setColor) return setColor[0];
    return '';
}

/**
 * Sub-grouping within a category (productType). Same heuristic used on the
 * storefront so they stay in sync.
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
 * Migration helper: based on the product name + current category, guess the
 * NEW (consolidated) category id. Returns the suggested category id (or the
 * existing one if there's no better fit).
 */
function suggestNewCategory(product) {
    const name = (product.nombre || '').toLowerCase();
    const cat = (product.categoria || '').toLowerCase();
    if (/escena\s*3d/.test(name)) return 'stickers-escena-3d';
    if (/tote ?bag/.test(name)) return 'totebag-personalizada';
    if (/sticker.*celular|stickers? para celular/.test(name)) return 'stickers-celular';
    if (/cuadro/.test(name)) return 'cuadros';
    if (/polaroid|kodak|enmarcad|mini\s*polaroid/.test(name)) return 'fotos-recuerdos';
    if (/^taza|tazas? |^vaso|vasos? /.test(name)) return 'tazas-vasos';
    if (/canva|imprimible|plantilla/.test(name)) return 'imprimibles-plantillas';
    if (/cumple|fiesta|evento|kit\s/.test(name)) return 'fiestas-eventos';

    // Map legacy buckets to the new equivalents
    if (cat === 'accesorios') return 'totebag-personalizada';
    if (cat === 'decoracion') return 'cuadros';
    if (cat === 'stickers')   return 'stickers-escena-3d';
    if (cat === 'fotos-mini-polaroids' || cat === 'fotos-enmarcadas') return 'fotos-recuerdos';
    if (cat === 'taza-personalizada' || cat === 'vasos') return 'tazas-vasos';
    if (cat === 'sticker-celular') return 'stickers-celular';

    return cat; // keep whatever was there if nothing matches
}

/**
 * Bulk migration: writes back variant + productType + suggested new category
 * for every product. Triggered from the admin Configuración section.
 * Idempotent — re-running it without changes is a no-op.
 */
async function runProductMigration({ dryRun = true } = {}) {
    const summary = { scanned: 0, updated: 0, skipped: 0, changes: [] };
    for (const p of allProducts) {
        summary.scanned++;
        const variantNow = (p.variante || p.variant || '').trim();
        const variantNext = variantNow || extractVariantFromName(p.nombre);
        const typeNow = (p.productType || p.tipo || '').trim();
        const typeNext = typeNow || extractProductTypeFromName(p.nombre);
        const categoryNow = (p.categoria || '').trim();
        const categoryNext = suggestNewCategory(p);

        const needsUpdate = (
          (variantNext && variantNext !== variantNow) ||
          (typeNext && typeNext !== typeNow) ||
          (categoryNext && categoryNext !== categoryNow)
        );
        if (!needsUpdate) { summary.skipped++; continue; }

        const change = {
            id: p.id,
            nombre: p.nombre,
            category_before: categoryNow, category_after: categoryNext,
            type_before: typeNow,         type_after: typeNext,
            variant_before: variantNow,   variant_after: variantNext
        };
        summary.changes.push(change);

        if (!dryRun) {
            try {
                await db.collection('productos').doc(p.id).update({
                    variante: variantNext,
                    productType: typeNext,
                    categoria: categoryNext,
                    updatedAt: new Date()
                });
                summary.updated++;
            } catch (err) {
                console.error('migration failed for', p.id, err.message);
            }
        }
    }
    return summary;
}
window.runProductMigration = runProductMigration;

/* ============================================
   FUNCIONES CORE - FIREBASE
   ============================================ */

async function initFirebase() {
    try {
        // Verificar si el usuario ya está autenticado
        auth.onAuthStateChanged(async (user) => {
            if (user && checkAuthorization(user.email)) {
                currentUser = user;
                showAdminPanel();
                await loadProducts();
            } else {
                if (user) {
                    // User is logged in but not authorized
                    await auth.signOut();
                }
                showLoginScreen();
            }
        });
    } catch (error) {
        console.error('Error inicializando Firebase:', error);
    }
}

async function signInWithGoogle() {
    try {
        showLoading(true);
        const result = await auth.signInWithPopup(googleProvider);
        const userEmail = result.user.email;
        
        // Check authorization
        if (!checkAuthorization(userEmail)) {
            await auth.signOut();
            showToast('❌ No autorizado. Solo admins pueden acceder.', 'error');
            showLoginScreen();
            return;
        }
        
        currentUser = result.user;
        showAdminPanel();
        updateUserInfo();
        await loadProducts();
    } catch (error) {
        console.error('❌ Error en login:', error);
        showToast('Error en autenticación: ' + error.message, 'error');
    } finally {
        showLoading(false);
    }
}

async function handleLogout() {
    try {
        await auth.signOut();
        currentUser = null;
        currentEditingProductId = null;
        allProducts = [];
        showLoginScreen();
        showToast('✅ Sesión cerrada', 'success');
    } catch (error) {
        console.error('Error en logout:', error);
        showToast('Error al cerrar sesión', 'error');
    }
}

/* ============================================
   UI - MOSTRAR/OCULTAR ELEMENTOS
   ============================================ */

function showLoginScreen() {
    document.getElementById('loginScreen').style.display = 'flex';
    document.getElementById('adminPanel').style.display = 'none';
}

function showAdminPanel() {
    document.getElementById('loginScreen').style.display = 'none';
    document.getElementById('adminPanel').style.display = 'flex';
    updateUserInfo();
}

function updateUserInfo() {
    if (currentUser) {
        const matches = currentUser.email.match(/^(.)/);
        const initial = matches ? matches[1].toUpperCase() : 'A';
        
        const userAvatars = document.querySelectorAll('.user-avatar');
        userAvatars.forEach(avatar => {
            avatar.textContent = initial;
        });
        
        const userEmails = document.querySelectorAll('.user-email');
        userEmails.forEach(email => {
            email.textContent = currentUser.email;
        });
    }
}

function showLoading(show) {
    let overlay = document.getElementById('loadingOverlay');
    if (!overlay) {
        overlay = document.createElement('div');
        overlay.id = 'loadingOverlay';
        overlay.className = 'loading-overlay';
        overlay.innerHTML = '<div class="loading-spinner"></div>';
        document.body.appendChild(overlay);
    }
    overlay.style.display = show ? 'flex' : 'none';
}

function showToast(message, type = 'info') {
    const container = document.getElementById('toastContainer');
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    
    let icon = '';
    if (type === 'success') {
        icon = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline></svg>';
    } else if (type === 'error') {
        icon = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg>';
    } else {
        icon = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>';
    }
    
    toast.innerHTML = `
        <div class="toast-icon">${icon}</div>
        <div class="toast-content">${message}</div>
        <button class="toast-close">×</button>
    `;
    
    container.appendChild(toast);
    
    const closeBtn = toast.querySelector('.toast-close');
    closeBtn.addEventListener('click', () => toast.remove());
    
    // Auto-dismiss después de 3 segundos
    setTimeout(() => {
        if (toast.parentElement) {
            toast.remove();
        }
    }, 3000);
}

/* ============================================
   PRODUCTOS - CARGAR Y RENDERIZAR
   ============================================ */

async function loadProducts() {
    try {
        showLoading(true);
        document.getElementById('productsLoading').style.display = 'grid';
        document.getElementById('productsGrid').innerHTML = '';
        
        const snapshot = await db.collection('productos').orderBy('orden', 'asc').get();
        allProducts = [];
        
        snapshot.forEach(doc => {
            allProducts.push({
                id: doc.id,
                ...doc.data()
            });
        });
        
        updateDashboard();
        renderProductsGrid();
        updateFilterTabs();
        updateHeavyPhotosBanner();
        
    } catch (error) {
        console.error('❌ Error cargando productos:', error);
        showToast('Error al cargar productos', 'error');
    } finally {
        showLoading(false);
        document.getElementById('productsLoading').style.display = 'none';
    }
}

function renderProductsGrid() {
    const grid = document.getElementById('productsGrid');
    const emptyState = document.getElementById('emptyState');
    
    if (allProducts.length === 0) {
        emptyState.style.display = 'flex';
        grid.innerHTML = '';
        return;
    }
    
    emptyState.style.display = 'none';
    grid.innerHTML = '';
    
    allProducts.forEach(product => {
        const card = document.createElement('div');
        card.className = 'product-card';
        
        // Stock semaphore: red ≤3, yellow 4-10, green >10 (or ilimitado)
        let stockStatus = 'stock-ok';
        let stockText = product.stock === 'ilimitado' ? 'Ilimitado' : product.stock;
        if (product.stock === 0 || product.stock === '0') {
            stockStatus = 'stock-out';
            stockText = 'Sin stock';
        } else if (product.stock !== 'ilimitado') {
            const n = parseInt(product.stock, 10);
            if (Number.isFinite(n)) {
                if (n <= 3) { stockStatus = 'stock-low'; stockText = `🔴 ${n} restantes`; }
                else if (n <= 10) { stockStatus = 'stock-mid'; stockText = `🟡 ${n} restantes`; }
                else { stockStatus = 'stock-ok'; stockText = `🟢 ${n} en stock`; }
            }
        } else {
            stockText = '🟢 Ilimitado';
        }
        
        // Descuento
        const hasDiscount = product.precio_anterior && product.precio_anterior > product.precio;
        
        // Badges
        const badgesHTML = (product.badges || []).map(badge => `
            <span class="product-badge badge-${escapeHtml(badge.toLowerCase())}">${escapeHtml(badge)}</span>
        `).join('');
        
        card.innerHTML = `
            <div class="product-image">
                ${product.imagen ? `<img src="${product.imagen}" alt="${product.nombre}">` : '<div style="color: #ccc; font-size: 14px;">Sin imagen</div>'}
                <div class="product-badges">
                    ${product.destacado ? '<span class="product-badge" style="background: #9b59b6; color: white;">★ Destacado</span>' : ''}
                    ${badgesHTML}
                </div>
            </div>
            <div class="product-info">
                <h3 class="product-name">${escapeHtml(product.nombre)}</h3>
                <div class="product-tags">
                    ${product.productType ? `<span class="product-type">${escapeHtml(product.productType)}</span>` : ''}
                    ${product.variante ? `<span class="product-variant">${escapeHtml(product.variante)}</span>` : ''}
                </div>
                ${product.descripcion ? `<p class="product-description">${escapeHtml(product.descripcion)}</p>` : ''}
                <div class="product-meta">
                    <div class="product-price">
                        <span class="price-current">$${product.precio.toLocaleString('es-AR')}</span>
                        ${hasDiscount ? `<span class="price-old">$${product.precio_anterior.toLocaleString('es-AR')}</span>` : ''}
                    </div>
                    <span class="product-category">${escapeHtml(product.categoria)}</span>
                </div>
                <span class="product-stock ${stockStatus}">${escapeHtml(stockText)}</span>
                <div class="product-actions">
                    <button class="action-btn" onclick="openEditModal('${product.id}')">
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
                            <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
                        </svg>
                        Editar
                    </button>
                    <button class="action-btn" onclick="openDeleteModal('${product.id}')">
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <polyline points="3 6 5 6 21 6"></polyline>
                            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                        </svg>
                    </button>
                </div>
            </div>
        `;
        
        grid.appendChild(card);
    });
}

function updateDashboard() {
    // Total
    const total = allProducts.length;
    document.getElementById('statTotal').textContent = total;

    // Visible
    const visible = allProducts.filter(p => p.visible !== false).length;
    document.getElementById('statVisible').textContent = visible;

    // Sin stock
    const outOfStock = allProducts.filter(p =>
        p.stock === 0 || p.stock === '0' || (typeof p.stock === 'string' && p.stock.toLowerCase() === 'agotado')
    ).length;
    document.getElementById('statOutOfStock').textContent = outOfStock;

    // Destacados
    const featured = allProducts.filter(p => p.destacado).length;
    document.getElementById('statFeatured').textContent = featured;

    // Actualizar nav badge
    document.getElementById('navProductBadge').textContent = total;

    // Low stock alerts (stock <= 5 and not unlimited)
    const lowStock = allProducts.filter(p => {
        const s = parseInt(p.stock, 10);
        return !isNaN(s) && s > 0 && s <= 5;
    });
    const lowStockSection = document.getElementById('lowStockSection');
    const lowStockList = document.getElementById('lowStockList');
    if (lowStockSection && lowStockList) {
        if (lowStock.length > 0) {
            lowStockSection.style.display = 'block';
            lowStockList.innerHTML = lowStock.map(p => `
                <div class="low-stock-item">
                    <span class="low-stock-name">${escapeHtml(p.nombre)}</span>
                    <span class="low-stock-count">${p.stock} restantes</span>
                </div>
            `).join('');
        } else {
            lowStockSection.style.display = 'none';
        }
    }

    // Load recent orders for dashboard
    loadRecentOrders();
}

async function loadRecentOrders() {
    try {
        const snapshot = await db.collection('pedidos')
            .orderBy('created_at', 'desc')
            .limit(5)
            .get();

        const section = document.getElementById('recentOrdersSection');
        const list = document.getElementById('recentOrdersList');
        if (!section || !list) return;

        if (snapshot.empty) {
            section.style.display = 'none';
            return;
        }

        section.style.display = 'block';
        const orders = [];
        snapshot.forEach(doc => orders.push({ id: doc.id, ...doc.data() }));

        list.innerHTML = orders.map(order => {
            const date = order.created_at?.toDate ? order.created_at.toDate().toLocaleDateString('es-AR') : '';
            const name = order.customer?.name || order.payer?.name || 'Sin nombre';
            return `
                <div class="recent-order-item">
                    <div class="recent-order-info">
                        <span class="recent-order-id">#${escapeHtml(String(order.payment_id || order.id || '').replace(/^order_/, ''))}</span>
                        <span class="recent-order-name">${escapeHtml(name)}</span>
                    </div>
                    <div class="recent-order-meta">
                        <span class="order-status status-${order.status || 'pendiente'}">${order.status || 'pendiente'}</span>
                        <span class="recent-order-total">$${(order.total || 0).toLocaleString('es-AR')}</span>
                    </div>
                </div>
            `;
        }).join('');

        // Update pending orders count on stat card
        const pendingCount = orders.filter(o => o.status === 'pendiente' || o.status === 'approved').length;
        const badge = document.getElementById('navOrdersBadge');
        if (badge) {
            badge.textContent = pendingCount;
            badge.style.display = pendingCount > 0 ? 'flex' : 'none';
        }
    } catch (error) {
        console.error('Error loading recent orders:', error);
    }
}

function updateFilterTabs() {
    const categories = ['fotos-recuerdos', 'decoracion', 'tazas-vasos', 'accesorios', 'stickers', 'imprimibles-plantillas', 'fiestas-eventos'];

    document.getElementById('tabTodos').textContent = allProducts.length;

    categories.forEach(cat => {
        const count = allProducts.filter(p => p.categoria === cat).length;
        const element = document.getElementById(`tab${cat.charAt(0).toUpperCase()}${cat.slice(1)}`);
        if (element) element.textContent = count;
    });
}

function navigateTo(section) {
    const navItem = document.querySelector(`.nav-item[data-section="${section}"]`);
    if (navItem) navItem.click();
}

/* ============================================
   CRUD PRODUCTS
   ============================================ */

async function saveProduct() {
    try {
        // Quietly bail out if any required field is missing — no toast.
        if (!productFormData.nombre || !productFormData.descripcion || !productFormData.precio || !productFormData.categoria) {
            return false;
        }
        
        if (pendingImageUploads > 0) {
            showToast('Esperá a que terminen de subir las fotos', 'info');
            return false;
        }

        showLoading(true);
        
        // Filter out nulls but keep order
        const cleanImages = (productFormData.imagenes || []).filter(img => img != null);

        // Fotos viejas guardadas como base64: se pasan a Cloudinary al guardar.
        // Si la subida falla, se deja la foto como estaba (no se pierde).
        for (let i = 0; i < cleanImages.length; i++) {
            if (esFotoPesada(cleanImages[i])) {
                const url = await uploadImage(cleanImages[i]);
                if (url) cleanImages[i] = url;
            }
        }

        const data = {
            nombre: productFormData.nombre,
            // Product kind: 'virtual' = digital delivery (no shipping). 'fisico' = needs E-Pick.
            tipo: productFormData.tipo === 'virtual' ? 'virtual' : 'fisico',
            archivoUrl: productFormData.tipo === 'virtual' ? (productFormData.archivoUrl || '').trim() : '',
            // Variant + productType: take what Sol typed, fall back to name heuristics.
            variante: productFormData.variante || extractVariantFromName(productFormData.nombre) || '',
            productType: productFormData.productType || extractProductTypeFromName(productFormData.nombre) || '',
            descripcion: productFormData.descripcion,
            precio: parseInt(productFormData.precio),
            precio_anterior: productFormData.precio_anterior ? parseInt(productFormData.precio_anterior) : null,
            categoria: productFormData.categoria,
            stock: productFormData.stock,
            orden: parseInt(document.getElementById('productOrden')?.value || 0) || 0,
            visible: productFormData.visible,
            destacado: productFormData.destacado,
            badges: productFormData.badges,
            imagen: cleanImages[0] || null,
            imagenes: cleanImages,
            material: productFormData.material || '',
            medidas: productFormData.medidas || '',
            cuidados: productFormData.cuidados || '',
            // Shipping dimensions — null means "use the default package"
            peso:  productFormData.peso  != null && productFormData.peso  !== '' ? Number(productFormData.peso)  : null,
            largo: productFormData.largo != null && productFormData.largo !== '' ? Number(productFormData.largo) : null,
            ancho: productFormData.ancho != null && productFormData.ancho !== '' ? Number(productFormData.ancho) : null,
            alto:  productFormData.alto  != null && productFormData.alto  !== '' ? Number(productFormData.alto)  : null,
            updatedAt: new Date()
        };

        if (currentEditingProductId) {
            // Actualizar
            const product = allProducts.find(p => p.id === currentEditingProductId);
            if (product?.imagen && cleanImages.length === 0) {
                data.imagen = product.imagen;
                data.imagenes = product.imagenes || [product.imagen];
            }
            
            await db.collection('productos').doc(currentEditingProductId).update(data);
            showToast('✅ Producto actualizado', 'success');
        } else {
            // Crear nuevo
            data.createdAt = new Date();
            await db.collection('productos').add(data);
            showToast('✅ Producto creado', 'success');
        }
        
        closeWizardModal();
        await loadProducts();
        return true;
        
    } catch (error) {
        console.error('❌ Error guardando producto:', error);
        showToast('Error guardando producto: ' + error.message, 'error');
        return false;
    } finally {
        showLoading(false);
    }
}

async function deleteProduct(productId) {
    try {
        showLoading(true);
        await db.collection('productos').doc(productId).delete();
        showToast('✅ Producto eliminado', 'success');
        closeDeleteModal();
        await loadProducts();
    } catch (error) {
        console.error('❌ Error eliminando:', error);
        showToast('Error eliminando producto', 'error');
    } finally {
        showLoading(false);
    }
}

async function uploadImage(file) {
    if (!file) {
        console.warn('⚠️ No file provided for upload');
        return null;
    }
    
    try {
        
        // Comprimir si es necesario
        const MAX_SIZE = 2 * 1024 * 1024;
        let fileToUpload = file;
        
        if (typeof file !== 'string' && file.size > MAX_SIZE) {
            fileToUpload = await compressImage(file);
        }
        
        const formData = new FormData();
        formData.append('file', fileToUpload);
        formData.append('upload_preset', CLOUDINARY_CONFIG.uploadPreset);
        
        const response = await fetch(
            `https://api.cloudinary.com/v1_1/${CLOUDINARY_CONFIG.cloudName}/image/upload`,
            {
                method: 'POST',
                body: formData
            }
        );
        
        if (!response.ok) {
            const errorData = await response.json();
            throw new Error(`Cloudinary error: ${errorData.error?.message || 'Unknown error'}`);
        }
        
        const data = await response.json();
        return data.secure_url;
        
    } catch (error) {
        console.error('❌ Error subiendo imagen:', error);
        showToast('Error al subir imagen: ' + error.message, 'error');
        return null;
    }
}

async function compressImage(file) {
    return new Promise((resolve) => {
        const reader = new FileReader();
        reader.readAsDataURL(file);
        
        reader.onload = (event) => {
            const img = new Image();
            img.src = event.target.result;
            
            img.onload = () => {
                const canvas = document.createElement('canvas');
                let width = img.width;
                let height = img.height;
                
                if (width > 1200) {
                    height = Math.round((height * 1200) / width);
                    width = 1200;
                }
                
                canvas.width = width;
                canvas.height = height;
                
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0, width, height);
                
                canvas.toBlob(
                    (blob) => {
                        const compressedFile = new File([blob], file.name, {
                            type: 'image/jpeg',
                            lastModified: new Date().getTime()
                        });
                        resolve(compressedFile);
                    },
                    'image/jpeg',
                    0.85
                );
            };
        };
    });
}

/* ============================================
   WIZARD MODAL FUNCTIONS
   ============================================ */

function openWizardModal() {
    currentEditingProductId = null;
    currentWizardStep = 1;
    productFormData = {
        nombre: '',
        descripcion: '',
        precio: 0,
        precio_anterior: null,
        categoria: '',
        stock: 'ilimitado',
        orden: 0,
        visible: true,
        destacado: false,
        badges: [],
        imagenes: [null, null, null, null, null]
    };
    
    resetWizardForm();
    showWizardStep(1);
    const modal = document.getElementById('productModal');
    modal.classList.add('active');
    document.body.style.overflow = 'hidden';
}

function openEditModal(productId) {
    const product = allProducts.find(p => p.id === productId);
    if (!product) {
        console.warn('⚠️ Product not found:', productId);
        return;
    }
    
    
    currentEditingProductId = productId;
    currentWizardStep = 1;
    
    productFormData = {
        nombre: product.nombre,
        tipo: product.tipo === 'virtual' ? 'virtual' : 'fisico',
        archivoUrl: product.archivoUrl || '',
        productType: product.productType || product.subtipo || '',
        variante: product.variante || product.variant || '',
        descripcion: product.descripcion,
        precio: product.precio,
        precio_anterior: product.precio_anterior,
        categoria: product.categoria,
        stock: product.stock,
        orden: product.orden || 0,
        visible: product.visible !== false,
        destacado: product.destacado || false,
        badges: product.badges || [],
        // Copia: quitar una foto y cancelar no debe tocar el producto en memoria
        imagenes: (Array.isArray(product.imagenes) && product.imagenes.length)
            ? [...product.imagenes]
            : [product.imagen || null, null, null, null, null],
        // Sin estos tres, al editar se guardaban vacíos y se perdían
        material: product.material || '',
        medidas: product.medidas || '',
        cuidados: product.cuidados || '',
        peso:  product.peso  ?? null,
        largo: product.largo ?? null,
        ancho: product.ancho ?? null,
        alto:  product.alto  ?? null
    };
    
    // Limpia lo que quedó del producto abierto antes (fotos, etiquetas, etc.)
    resetWizardForm();
    populateWizardForm();
    showWizardStep(1);
    
    const modal = document.getElementById('productModal');
    if (modal) {
        modal.classList.add('active');
        document.body.style.overflow = 'hidden';
    } else {
        console.error('❌ Product modal not found');
    }
}

function closeWizardModal() {
    const modal = document.getElementById('productModal');
    modal.classList.remove('active');
    document.body.style.overflow = 'auto';
    currentEditingProductId = null;
    currentWizardStep = 1;
}

function resetWizardForm() {
    document.getElementById('productNombre').value = '';
    const digitalChk = document.getElementById('productEsDigital');
    if (digitalChk) digitalChk.checked = false;
    const digitalUrl = document.getElementById('productArchivoUrl');
    if (digitalUrl) digitalUrl.value = '';
    const digitalGroup = document.getElementById('productDigitalUrlGroup');
    if (digitalGroup) digitalGroup.style.display = 'none';
    const tipoInput = document.getElementById('productTipo');
    if (tipoInput) tipoInput.value = '';
    const variantInput = document.getElementById('productVariante');
    if (variantInput) variantInput.value = '';
    document.getElementById('productDescripcion').value = '';
    document.getElementById('productPrecio').value = '';
    document.getElementById('productPrecioAnterior').value = '';
    document.getElementById('productStock').value = '';
    // Campos que antes no se limpiaban y pasaban de un producto al siguiente
    ['productMaterial', 'productMedidas', 'productCuidados',
     'productPeso', 'productLargo', 'productAncho', 'productAlto'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = '';
    });
    // Reset all image slots
    document.querySelectorAll('.image-slot-input').forEach(input => input.value = '');
    document.querySelectorAll('.image-slot-preview').forEach(preview => preview.style.display = 'none');
    document.querySelectorAll('.image-slot-dropzone').forEach(dz => dz.style.display = 'flex');

    document.querySelectorAll('input[name="categoria"]').forEach(r => r.checked = false);
    document.querySelectorAll('input[name="stockType"]').forEach(r => r.checked = (r.value === 'ilimitado'));
    document.querySelectorAll('.badge-checkbox').forEach(cb => cb.checked = false);
    
    document.getElementById('productVisible').checked = true;
    document.getElementById('productDestacado').checked = false;
    
    updateCharCount();
    updatePreview();
}

function populateWizardForm() {
    document.getElementById('productNombre').value = productFormData.nombre;
    const digitalChk = document.getElementById('productEsDigital');
    const digitalGroup = document.getElementById('productDigitalUrlGroup');
    const digitalUrl = document.getElementById('productArchivoUrl');
    if (digitalChk) digitalChk.checked = productFormData.tipo === 'virtual';
    if (digitalUrl) digitalUrl.value = productFormData.archivoUrl || '';
    if (digitalGroup) digitalGroup.style.display = productFormData.tipo === 'virtual' ? '' : 'none';
    const tipoEl = document.getElementById('productTipo');
    if (tipoEl) tipoEl.value = productFormData.productType || '';
    const variantEl = document.getElementById('productVariante');
    if (variantEl) variantEl.value = productFormData.variante || '';
    document.getElementById('productDescripcion').value = productFormData.descripcion;
    document.getElementById('productMaterial').value = productFormData.material || '';
    document.getElementById('productMedidas').value = productFormData.medidas || '';
    document.getElementById('productCuidados').value = productFormData.cuidados || '';
    document.getElementById('productPrecio').value = productFormData.precio;
    document.getElementById('productPrecioAnterior').value = productFormData.precio_anterior || '';
    document.getElementById('productStock').value = productFormData.stock === 'ilimitado' ? '' : productFormData.stock;
    // Shipping dimensions (blank = use default package)
    const fillDim = (id, v) => { const el = document.getElementById(id); if (el) el.value = (v == null ? '' : v); };
    fillDim('productPeso',  productFormData.peso);
    fillDim('productLargo', productFormData.largo);
    fillDim('productAncho', productFormData.ancho);
    fillDim('productAlto',  productFormData.alto);
    
    // Categoría
    const categoryRadio = document.querySelector(`input[name="categoria"][value="${productFormData.categoria}"]`);
    if (categoryRadio) categoryRadio.checked = true;
    
    // Stock type
    const stockType = productFormData.stock === 'ilimitado' ? 'ilimitado' : 'limitado';
    document.querySelector(`input[name="stockType"][value="${stockType}"]`).checked = true;
    toggleStockInput();
    
    // Badges
    productFormData.badges.forEach(badge => {
        const checkbox = document.querySelector(`.badge-checkbox[value="${badge}"]`);
        if (checkbox) checkbox.checked = true;
    });
    
    document.getElementById('productVisible').checked = productFormData.visible;
    document.getElementById('productDestacado').checked = productFormData.destacado;
    
    // Populate image slots
    (productFormData.imagenes || []).forEach((imgUrl, index) => {
        if (imgUrl) {
            const slot = document.querySelector(`.image-slot[data-index="${index}"]`);
            if (slot) {
                const preview = slot.querySelector('.image-slot-preview');
                const dropzone = slot.querySelector('.image-slot-dropzone');
                preview.querySelector('img').src = imgUrl;
                preview.style.display = 'block';
                dropzone.style.display = 'none';
            }
        }
    });

    updateCharCount();
    updatePreview();
}

function showWizardStep(stepNumber) {
    currentWizardStep = stepNumber;
    
    // Ocultar todos los steps
    document.querySelectorAll('.wizard-step').forEach(step => {
        step.classList.remove('active');
    });
    
    // Mostrar el actual
    const activeStep = document.querySelector(`.wizard-step[data-step="${stepNumber}"]`);
    if (activeStep) {
        activeStep.classList.add('active');
    } else {
        console.warn(`⚠️ Wizard step not found for step ${stepNumber}`);
    }
    
    // Actualizar progress
    const percentage = (stepNumber / 6) * 100;
    const progressBar = document.getElementById('progressBar');
    if (progressBar) {
        progressBar.style.width = percentage + '%';
    }
    
    // Actualizar progress steps
    document.querySelectorAll('.progress-step').forEach((step, index) => {
        if (index + 1 <= stepNumber) {
            step.classList.add('active');
        } else {
            step.classList.remove('active');
        }
    });
    
    // Actualizar botones
    const prevBtn = document.getElementById('prevBtn');
    const nextBtn = document.getElementById('nextBtn');
    
    if (stepNumber === 1) {
        prevBtn.style.display = 'none';
        nextBtn.textContent = 'Siguiente';
    } else if (stepNumber === 6) {
        prevBtn.style.display = 'flex';
        nextBtn.innerHTML = `
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path>
                <polyline points="22 4 12 14.01 9 11.01"></polyline>
            </svg>
            Publicar
        `;
    } else {
        prevBtn.style.display = 'flex';
        nextBtn.innerHTML = `
            Siguiente
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <line x1="5" y1="12" x2="19" y2="12"></line>
                <polyline points="12 5 19 12 12 19"></polyline>
            </svg>
        `;
    }
    
    document.getElementById('stepIndicator').textContent = `${stepNumber} de 6`;
    
    // Actualizar preview
    updatePreview();
}

async function nextWizardStep() {
    // Validar paso actual
    if (!validateWizardStep(currentWizardStep)) {
        return;
    }
    
    // Guardar datos del paso actual
    saveWizardStepData(currentWizardStep);
    
    if (currentWizardStep < 6) {
        showWizardStep(currentWizardStep + 1);
    } else {
        // Último paso - guardar producto
        await saveProduct();
    }
}

function prevWizardStep() {
    if (currentWizardStep > 1) {
        saveWizardStepData(currentWizardStep);
        showWizardStep(currentWizardStep - 1);
    }
}

function validateWizardStep(step) {
    // Validation just blocks the wizard from advancing; no toast / alert so
    // the admin doesn't get noisy "completa X" messages on empty saves.
    switch(step) {
        case 1: {
            const nombre = document.getElementById('productNombre').value.trim();
            const desc = document.getElementById('productDescripcion').value.trim();
            return !!(nombre && desc);
        }
        case 2: {
            const precio = parseFloat(document.getElementById('productPrecio').value);
            return !isNaN(precio) && precio > 0;
        }
        case 3: {
            const categoria = document.querySelector('input[name="categoria"]:checked');
            const stockType = document.querySelector('input[name="stockType"]:checked')?.value;
            if (stockType === 'limitado') {
                const raw = document.getElementById('productStock').value.trim();
                if (!/^\d+$/.test(raw)) {
                    showToast('Poné cuántas unidades hay en stock (un número, 0 si no hay)', 'error');
                    return false;
                }
            }
            return !!categoria;
        }
        default:
            return true;
    }
}

function saveWizardStepData(step) {
    switch(step) {
        case 1:
            productFormData.nombre = document.getElementById('productNombre').value.trim();
            productFormData.tipo = document.getElementById('productEsDigital')?.checked ? 'virtual' : 'fisico';
            productFormData.archivoUrl = (document.getElementById('productArchivoUrl')?.value || '').trim();
            productFormData.productType = (document.getElementById('productTipo')?.value || '').trim();
            productFormData.variante = (document.getElementById('productVariante')?.value || '').trim();
            productFormData.descripcion = document.getElementById('productDescripcion').value.trim();
            break;
        case 2: {
            productFormData.material = document.getElementById('productMaterial')?.value || '';
            productFormData.medidas = document.getElementById('productMedidas')?.value || '';
            productFormData.cuidados = document.getElementById('productCuidados')?.value || '';
            productFormData.precio = document.getElementById('productPrecio').value;
            productFormData.precio_anterior = document.getElementById('productPrecioAnterior').value || null;
            // Capture shipping dimensions (live in the same wizard step)
            const readDim = id => {
                const v = document.getElementById(id)?.value;
                return v === '' || v == null ? null : Number(v);
            };
            productFormData.peso  = readDim('productPeso');
            productFormData.largo = readDim('productLargo');
            productFormData.ancho = readDim('productAncho');
            productFormData.alto  = readDim('productAlto');
            break;
        }
        case 3:
            const stockType = document.querySelector('input[name="stockType"]:checked').value;
            productFormData.stock = stockType === 'ilimitado' ? 'ilimitado' : document.getElementById('productStock').value.trim();
            const categoria = document.querySelector('input[name="categoria"]:checked');
            if (categoria) productFormData.categoria = categoria.value;
            break;
        case 5:
            productFormData.visible = document.getElementById('productVisible').checked;
            productFormData.destacado = document.getElementById('productDestacado').checked;
            productFormData.badges = Array.from(document.querySelectorAll('.badge-checkbox:checked')).map(cb => cb.value);
            break;
    }
}

function updatePreview() {
    // Actualizar preview según el paso actual
    saveWizardStepData(currentWizardStep);
    
    document.getElementById('previewProductName').textContent = productFormData.nombre || 'Nombre del producto';
    document.getElementById('previewProductDesc').textContent = productFormData.descripcion || 'Descripción del producto';
    document.getElementById('previewPrice').textContent = productFormData.precio || '0';
    
    if (productFormData.precio_anterior && productFormData.precio_anterior > productFormData.precio) {
        const oldPrice = document.getElementById('previewOldPrice');
        oldPrice.textContent = `$${productFormData.precio_anterior}`;
        oldPrice.style.display = 'inline';
    } else {
        document.getElementById('previewOldPrice').style.display = 'none';
    }
    
    document.getElementById('previewCategory').textContent = productFormData.categoria || 'Categoría';
    document.getElementById('previewStock').textContent = productFormData.stock === 'ilimitado' ? 'Ilimitado' : productFormData.stock;
    
    const firstImage = (productFormData.imagenes || []).find(img => img != null);
    if (firstImage && typeof firstImage === 'string') {
        const preview = document.getElementById('previewProductImage');
        preview.innerHTML = `<img src="${firstImage}" style="width: 100%; height: 100%; object-fit: cover;">`;
    }
}

function updateCharCount() {
    const count = document.getElementById('productDescripcion').value.length;
    document.getElementById('charCount').textContent = count;
}

function handleSlotImageSelect(index, file) {
    if (!file || !file.type.startsWith('image/')) return;

    const reader = new FileReader();
    reader.onload = (e) => {
        const slot = document.querySelector(`.image-slot[data-index="${index}"]`);
        if (!slot) return;
        const preview = slot.querySelector('.image-slot-preview');
        const dropzone = slot.querySelector('.image-slot-dropzone');
        preview.querySelector('img').src = e.target.result;
        preview.style.display = 'block';
        dropzone.style.display = 'none';
        // Solo vista previa. Lo que se guarda en el producto es el enlace de
        // Cloudinary (lo pone subirFotoASlot cuando la subida termina bien).
        // Guardar acá el base64 dejaba la foto DENTRO de Firestore.
    };
    reader.readAsDataURL(file);
}

// Sube la foto de una casilla y deja el enlace en el producto. Si la subida
// falla, la casilla se vacía: nunca queda una foto "a medias".
let pendingImageUploads = 0;
async function subirFotoASlot(idx, file) {
    const anterior = productFormData.imagenes[idx] || null;
    handleSlotImageSelect(idx, file);
    pendingImageUploads++;
    try {
        const url = await uploadImage(file);
        if (url) {
            productFormData.imagenes[idx] = url;
            updatePreview();
            showToast('Imagen subida', 'success');
        } else if (anterior) {
            // Falló la subida: vuelve a mostrarse la foto que ya tenía
            const img = document.querySelector(`.image-slot[data-index="${idx}"] .image-slot-preview img`);
            if (img) img.src = anterior;
        } else {
            removeSlotImage(idx);
        }
    } finally {
        pendingImageUploads--;
    }
}

// ¿Es una foto guardada como texto (base64) en vez de un enlace?
function esFotoPesada(img) {
    return typeof img === 'string' && img.startsWith('data:');
}

function productosConFotosPesadas() {
    return allProducts.filter(p =>
        esFotoPesada(p.imagen) || (Array.isArray(p.imagenes) && p.imagenes.some(esFotoPesada)));
}

function updateHeavyPhotosBanner() {
    const banner = document.getElementById('heavyPhotosBanner');
    if (!banner) return;
    const n = productosConFotosPesadas().length;
    banner.style.display = n > 0 ? 'flex' : 'none';
    const txt = document.getElementById('heavyPhotosText');
    if (txt) txt.textContent = `Hay ${n} producto${n === 1 ? '' : 's'} con fotos guardadas en formato pesado. Hacen lenta la tienda y pueden impedir guardar cambios.`;
}

// Pasa a Cloudinary las fotos que quedaron guardadas como base64 dentro de
// Firestore. Solo cambia los campos imagen / imagenes de cada producto.
// Si una foto no se puede subir, ese producto queda como estaba.
async function optimizarFotosGuardadas() {
    const pendientes = productosConFotosPesadas();
    if (!pendientes.length) { showToast('No hay fotos para optimizar', 'info'); return; }
    if (!confirm(`Se van a subir a Cloudinary las fotos de ${pendientes.length} producto(s). Puede tardar unos minutos. ¿Continuar?`)) return;

    const btn = document.getElementById('heavyPhotosBtn');
    if (btn) btn.disabled = true;
    const subidas = new Map(); // misma foto repetida = una sola subida
    let ok = 0, fallas = 0;
    try {
        for (let i = 0; i < pendientes.length; i++) {
            const p = pendientes[i];
            if (btn) btn.textContent = `Optimizando ${i + 1} de ${pendientes.length}…`;
            try {
                const lista = Array.isArray(p.imagenes) && p.imagenes.length ? p.imagenes : [p.imagen];
                const nuevas = [];
                for (const img of lista) {
                    if (!esFotoPesada(img)) { if (img) nuevas.push(img); continue; }
                    if (!subidas.has(img)) subidas.set(img, await uploadImage(img));
                    const url = subidas.get(img);
                    if (!url) throw new Error('no se pudo subir una foto');
                    nuevas.push(url);
                }
                if (!nuevas.length) throw new Error('producto sin fotos');
                await db.collection('productos').doc(p.id).update({
                    imagen: nuevas[0],
                    imagenes: nuevas,
                    updatedAt: new Date()
                });
                ok++;
            } catch (e) {
                console.error('❌ No se pudo optimizar', p.nombre, e);
                fallas++;
            }
        }
    } finally {
        if (btn) { btn.disabled = false; btn.textContent = 'Optimizar fotos'; }
    }
    showToast(`Fotos optimizadas: ${ok} producto(s)${fallas ? `. Con error: ${fallas}` : ''}`, fallas ? 'error' : 'success');
    await loadProducts();
}

function removeSlotImage(index) {
    const slot = document.querySelector(`.image-slot[data-index="${index}"]`);
    if (!slot) return;
    const preview = slot.querySelector('.image-slot-preview');
    const dropzone = slot.querySelector('.image-slot-dropzone');
    const input = slot.querySelector('.image-slot-input');
    preview.style.display = 'none';
    dropzone.style.display = 'flex';
    if (input) input.value = '';
    productFormData.imagenes[index] = null;
    updatePreview();
}

function toggleStockInput() {
    const stockTypeRadio = document.querySelector('input[name="stockType"]:checked');
    if (!stockTypeRadio) {
        console.warn('⚠️ Stock type radio not found');
        return;
    }
    
    const stockType = stockTypeRadio.value;
    const productStock = document.getElementById('productStock');
    if (productStock) {
        productStock.style.display = stockType === 'limitado' ? 'block' : 'none';
    } else {
        console.warn('⚠️ productStock element not found');
    }
}

/* ============================================
   DELETE MODAL
   ============================================ */

let deleteProductId = null;

function openDeleteModal(productId) {
    deleteProductId = productId;
    document.getElementById('confirmDeleteModal').classList.add('active');
}

function closeDeleteModal() {
    document.getElementById('confirmDeleteModal').classList.remove('active');
    deleteProductId = null;
}

function confirmDelete() {
    if (deleteProductId) {
        deleteProduct(deleteProductId);
    }
}

/* ============================================
   SECTION NAVIGATION
   ============================================ */

function switchSection(section) {
    
    // Actualizar navegación
    document.querySelectorAll('.nav-item').forEach(item => {
        item.classList.remove('active');
    });
    
    const navItem = document.querySelector(`[data-section="${section}"]`);
    if (navItem) {
        navItem.classList.add('active');
    } else {
        console.warn(`⚠️ Navigation item not found for section: ${section}`);
    }
    
    // Actualizar página title
    const titles = {
        'dashboard': 'Inicio',
        'products': 'Productos',
        'orders': 'Pedidos',
        'earnings': 'Ganancias',
        'testimonials': 'Testimonios',
        'coupons': 'Cupones',
        'messages': 'Mensajes',
        'settings': 'Configuración'
    };
    const pageTitle = document.getElementById('pageTitle');
    if (pageTitle) {
        pageTitle.textContent = titles[section] || section;
    } else {
        console.warn('⚠️ Page title element not found');
    }
    
    // Mostrar/ocultar secciones
    document.querySelectorAll('.section').forEach(sec => {
        sec.classList.remove('active');
    });
    
    switch(section) {
        case 'dashboard': {
            const dashboardSection = document.getElementById('dashboardSection');
            if (dashboardSection) dashboardSection.classList.add('active');
            break;
        }
        case 'products': {
            const productsSection = document.getElementById('productsSection');
            if (productsSection) productsSection.classList.add('active');
            break;
        }
        case 'orders': {
            const ordersSection = document.getElementById('ordersSection');
            if (ordersSection) ordersSection.classList.add('active');
            loadOrders('todos');
            break;
        }
        case 'earnings': {
            const earningsSection = document.getElementById('earningsSection');
            if (earningsSection) earningsSection.classList.add('active');
            loadEarnings();
            break;
        }
        case 'testimonials': {
            const testimonialsSection = document.getElementById('testimonialsSection');
            if (testimonialsSection) testimonialsSection.classList.add('active');
            loadTestimonials();
            break;
        }
        case 'coupons': {
            const couponsSection = document.getElementById('couponsSection');
            if (couponsSection) couponsSection.classList.add('active');
            loadCoupons();
            break;
        }
        case 'messages': {
            const messagesSection = document.getElementById('messagesSection');
            if (messagesSection) messagesSection.classList.add('active');
            loadMessages();
            break;
        }
        case 'settings': {
            const settingsSection = document.getElementById('settingsSection');
            if (settingsSection) settingsSection.classList.add('active');
            loadSettings();
            break;
        }
    }
}

/* ============================================
   ÓRDENES / PEDIDOS
   ============================================ */

/* ============================================
   VENTA MANUAL (WhatsApp / transferencia / en persona)
   ============================================ */

const MV_OTHER = '__otro__';

function openManualSaleModal() {
    const modal = document.getElementById('manualSaleModal');
    if (!modal) return;
    document.getElementById('manualSaleForm').reset();
    document.getElementById('mvItems').innerHTML = '';
    addManualSaleRow();
    updateManualSaleTotal();
    modal.style.display = 'flex';
}

function closeManualSaleModal() {
    const modal = document.getElementById('manualSaleModal');
    if (modal) modal.style.display = 'none';
}

function addManualSaleRow() {
    const wrap = document.getElementById('mvItems');
    if (!wrap) return;
    const options = allProducts
        .slice()
        .sort((a, b) => String(a.nombre || '').localeCompare(String(b.nombre || '')))
        .map(p => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.nombre || 'Sin nombre')} — $${Number(p.precio || 0).toLocaleString('es-AR')}</option>`)
        .join('');
    const row = document.createElement('div');
    row.className = 'mv-row';
    row.innerHTML = `
        <select class="mv-product">
            <option value="">Elegí un producto…</option>
            ${options}
            <option value="${MV_OTHER}">Otro (escribir a mano)</option>
        </select>
        <input type="text" class="mv-custom" placeholder="Nombre del producto" style="display:none;">
        <input type="number" class="mv-qty" min="1" step="1" value="1" aria-label="Cantidad">
        <input type="number" class="mv-price" min="0" step="1" placeholder="Precio" aria-label="Precio unitario">
        <button type="button" class="mv-remove" aria-label="Quitar producto">&times;</button>`;
    wrap.appendChild(row);

    const select = row.querySelector('.mv-product');
    const custom = row.querySelector('.mv-custom');
    const price = row.querySelector('.mv-price');
    select.addEventListener('change', () => {
        const isOther = select.value === MV_OTHER;
        custom.style.display = isOther ? '' : 'none';
        if (!isOther) {
            const p = allProducts.find(x => x.id === select.value);
            price.value = p ? Number(p.precio || 0) : '';
        }
        updateManualSaleTotal();
    });
    row.querySelectorAll('input').forEach(i => i.addEventListener('input', updateManualSaleTotal));
    row.querySelector('.mv-remove').addEventListener('click', () => {
        if (wrap.children.length > 1) { row.remove(); updateManualSaleTotal(); }
    });
}

function readManualSaleItems() {
    const items = [];
    document.querySelectorAll('#mvItems .mv-row').forEach(row => {
        const sel = row.querySelector('.mv-product').value;
        const qty = Math.max(1, parseInt(row.querySelector('.mv-qty').value, 10) || 1);
        const price = Number(row.querySelector('.mv-price').value) || 0;
        if (!sel) return;
        if (sel === MV_OTHER) {
            const title = row.querySelector('.mv-custom').value.trim();
            if (!title) return;
            items.push({ title, quantity: qty, unit_price: price, product_id: '', kind: 'fisico', download_url: '' });
        } else {
            const p = allProducts.find(x => x.id === sel);
            if (!p) return;
            items.push({
                title: p.nombre || 'Producto',
                quantity: qty,
                unit_price: price,
                product_id: p.id,
                kind: p.tipo === 'virtual' ? 'virtual' : 'fisico',
                download_url: p.tipo === 'virtual' ? (p.archivoUrl || '') : ''
            });
        }
    });
    return items;
}

function updateManualSaleTotal() {
    const items = readManualSaleItems();
    const ship = Number(document.getElementById('mvShipCost')?.value) || 0;
    const total = items.reduce((s, i) => s + i.unit_price * i.quantity, 0) + ship;
    const el = document.getElementById('mvTotal');
    if (el) el.textContent = fmtMoney(total);
}

async function saveManualSale(e) {
    e.preventDefault();
    const items = readManualSaleItems();
    if (items.length === 0) {
        showToast('Agregá al menos un producto', 'error');
        return;
    }
    if (items.some(i => i.unit_price <= 0)) {
        showToast('Completá el precio de cada producto', 'error');
        return;
    }

    const saveBtn = document.getElementById('mvSaveBtn');
    saveBtn.disabled = true;

    const ship = Number(document.getElementById('mvShipCost').value) || 0;
    const total = items.reduce((s, i) => s + i.unit_price * i.quantity, 0) + ship;
    const method = document.getElementById('mvPayMethod').value;
    const delivery = document.getElementById('mvDelivery').value;
    const stamp = Date.now();
    const DELIVERY_LABELS = {
        pickup: 'Retiro en Acassuso 5268, CABA',
        delivery: 'Envío a domicilio',
        digital: 'Producto digital — entrega por link / WhatsApp'
    };

    const order = {
        id: `manual_${stamp}`,
        payment_id: `manual-${stamp}`,
        status: 'approved',
        source: 'manual',
        payment_method: method,
        total,
        currency: 'ARS',
        payer: {
            name: document.getElementById('mvName').value.trim(),
            phone: document.getElementById('mvPhone').value.trim(),
            email: document.getElementById('mvEmail').value.trim(),
            dni: ''
        },
        items: ship > 0
            ? [...items, { title: 'Envío', quantity: 1, unit_price: ship, product_id: '', kind: 'fisico', download_url: '' }]
            : items,
        shipping_type: delivery,
        shipping_label: DELIVERY_LABELS[delivery] || '',
        notes: document.getElementById('mvNotes').value.trim(),
        created_at: firebase.firestore.FieldValue.serverTimestamp(),
        createdAt: firebase.firestore.FieldValue.serverTimestamp()
    };
    // Sin comisión de MP salvo que el cobro haya sido por MercadoPago
    // (ahí Ganancias la estima). Efectivo / transferencia = comisión 0.
    if (method !== 'mercadopago') {
        order.mp_fee = 0;
        order.mp_net_amount = total;
    }

    try {
        await db.collection('pedidos').add(order);

        if (document.getElementById('mvDiscountStock').checked) {
            for (const item of items) {
                if (!item.product_id) continue;
                const ref = db.collection('productos').doc(item.product_id);
                await db.runTransaction(async (tx) => {
                    const snap = await tx.get(ref);
                    if (!snap.exists) return;
                    const stock = snap.data().stock;
                    const n = parseInt(stock, 10);
                    if (stock === 'ilimitado' || Number.isNaN(n)) return;
                    tx.update(ref, { stock: Math.max(0, n - item.quantity) });
                });
            }
        }

        closeManualSaleModal();
        showToast('Venta cargada', 'success');
        await loadProducts();
        loadOrders(document.querySelector('.filter-tab.active')?.dataset.filter || 'todos');
    } catch (error) {
        console.error('❌ Error guardando venta manual:', error);
        showToast('No se pudo guardar la venta. Probá de nuevo.', 'error');
    } finally {
        saveBtn.disabled = false;
    }
}

/* ============================================
   GANANCIAS
   ============================================ */

function fmtMoney(n) {
    return '$' + Math.round(Number(n) || 0).toLocaleString('es-AR');
}

/** Fecha del pedido, tolerando Timestamp de Firestore, string ISO o Date. */
function orderDate(order) {
    const raw = order.createdAt || order.created_at;
    if (!raw) return null;
    if (raw.toDate) return raw.toDate();
    const d = new Date(raw);
    return isNaN(d.getTime()) ? null : d;
}

/** Barra simple para las listas de ganancias (sin librerías). */
function earnBar(label, amount, extra, maxAmount) {
    const pct = maxAmount > 0 ? Math.max(3, Math.round((amount / maxAmount) * 100)) : 0;
    return `
    <div class="earn-row">
        <div class="earn-row-head">
            <span class="earn-row-label">${escapeHtml(label)}</span>
            <span class="earn-row-amount">${fmtMoney(amount)}</span>
        </div>
        <div class="earn-bar"><div class="earn-bar-fill" style="width:${pct}%"></div></div>
        ${extra ? `<div class="earn-row-extra">${escapeHtml(extra)}</div>` : ''}
    </div>`;
}

async function loadEarnings() {
    const elTotal = document.getElementById('earnTotal');
    const elCount = document.getElementById('earnCount');
    const elAvg = document.getElementById('earnAvg');
    const elMonth = document.getElementById('earnMonth');
    const elByMonth = document.getElementById('earnByMonth');
    const elTop = document.getElementById('earnTopProducts');
    const elDelivery = document.getElementById('earnByDelivery');

    if (elByMonth) elByMonth.innerHTML = '<div class="earn-empty">Cargando…</div>';

    try {
        const snapshot = await db.collection('pedidos').get();

        const orders = [];
        snapshot.forEach(doc => orders.push({ id: doc.id, ...doc.data() }));

        // Solo ventas efectivamente cobradas.
        const paid = orders.filter(o => {
            const s = String(o.status || '').toLowerCase();
            return s === 'approved' || s === 'aprobado' || s === 'pagado';
        });

        const total = paid.reduce((sum, o) => sum + (Number(o.total) || 0), 0);
        const count = paid.length;
        const avg = count ? total / count : 0;

        // Mes en curso
        const now = new Date();
        const thisMonthTotal = paid.reduce((sum, o) => {
            const d = orderDate(o);
            if (d && d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear()) {
                return sum + (Number(o.total) || 0);
            }
            return sum;
        }, 0);

        if (elTotal) elTotal.textContent = fmtMoney(total);
        if (elCount) elCount.textContent = String(count);
        if (elAvg) elAvg.textContent = fmtMoney(avg);
        if (elMonth) elMonth.textContent = fmtMoney(thisMonthTotal);

        // ---- Balance: comisiones MP + neto + dólares ----
        // Usa la comisión REAL guardada por el webhook (mp_fee). Para pedidos
        // viejos sin ese dato, estima al 4,1% (lo que MP cobró en la práctica).
        const EST_FEE_RATE = 0.041;
        let totalFee = 0;
        let feeIsEstimated = false;
        paid.forEach(o => {
            if (o.mp_fee != null && !isNaN(Number(o.mp_fee))) {
                totalFee += Number(o.mp_fee);
            } else {
                totalFee += (Number(o.total) || 0) * EST_FEE_RATE;
                feeIsEstimated = true;
            }
        });
        const net = total - totalFee;
        const feePct = total > 0 ? (totalFee / total * 100) : 0;

        const setTxt = (id, txt) => { const e = document.getElementById(id); if (e) e.textContent = txt; };
        setTxt('balGross', fmtMoney(total));
        setTxt('balFee', '-' + fmtMoney(totalFee));
        setTxt('balFeePct', `(${feePct.toFixed(1)}%${feeIsEstimated ? ' aprox.' : ''})`);
        setTxt('balNet', fmtMoney(net));

        // Cotización del dólar (blue) para convertir. Si falla, ocultamos USD.
        try {
            const resp = await fetch('https://dolarapi.com/v1/dolares/blue');
            if (resp.ok) {
                const dolar = await resp.json();
                const rate = Number(dolar.venta) || Number(dolar.compra) || 0;
                if (rate > 0) {
                    const usd = n => 'US$' + (n / rate).toLocaleString('es-AR', { maximumFractionDigits: 0 });
                    setTxt('balUsdGross', usd(total));
                    setTxt('balUsdNet', usd(net));
                    setTxt('balRate', `Cotización: dólar blue $${rate.toLocaleString('es-AR')} · ${new Date().toLocaleDateString('es-AR')}`);
                }
            }
        } catch (e) {
            setTxt('balRate', 'No se pudo obtener la cotización del dólar');
        }

        // ---- Ventas por mes ----
        const byMonth = {};
        paid.forEach(o => {
            const d = orderDate(o);
            const key = d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` : 'sin-fecha';
            if (!byMonth[key]) byMonth[key] = { total: 0, count: 0 };
            byMonth[key].total += Number(o.total) || 0;
            byMonth[key].count += 1;
        });
        const monthKeys = Object.keys(byMonth).sort().reverse();
        const maxMonth = Math.max(0, ...monthKeys.map(k => byMonth[k].total));
        const MESES = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];
        if (elByMonth) {
            elByMonth.innerHTML = monthKeys.length
                ? monthKeys.map(k => {
                    let label = k;
                    if (k !== 'sin-fecha') {
                        const [y, m] = k.split('-');
                        label = `${MESES[Number(m) - 1]} ${y}`;
                    }
                    const info = byMonth[k];
                    return earnBar(label, info.total, `${info.count} ${info.count === 1 ? 'pedido' : 'pedidos'}`, maxMonth);
                }).join('')
                : '<div class="earn-empty">Todavía no hay ventas registradas.</div>';
        }

        // ---- Productos más vendidos ----
        const byProduct = {};
        paid.forEach(o => {
            (o.items || []).forEach(it => {
                const name = it.title || 'Producto';
                if (name.toLowerCase().includes('envío') || name.toLowerCase().includes('envio')) return;
                const qty = Number(it.quantity) || 1;
                const amount = (Number(it.unit_price) || 0) * qty;
                if (!byProduct[name]) byProduct[name] = { total: 0, qty: 0 };
                byProduct[name].total += amount;
                byProduct[name].qty += qty;
            });
        });
        const prodKeys = Object.keys(byProduct).sort((a, b) => byProduct[b].total - byProduct[a].total).slice(0, 8);
        const maxProd = Math.max(0, ...prodKeys.map(k => byProduct[k].total));
        if (elTop) {
            elTop.innerHTML = prodKeys.length
                ? prodKeys.map(k => earnBar(k, byProduct[k].total, `${byProduct[k].qty} ${byProduct[k].qty === 1 ? 'unidad' : 'unidades'}`, maxProd)).join('')
                : '<div class="earn-empty">Sin productos vendidos todavía.</div>';
        }

        // ---- Modalidad de entrega ----
        const LABELS = { delivery: 'Envío a domicilio', pickup: 'Retiro en el punto', digital: 'Producto digital' };
        const byDelivery = {};
        paid.forEach(o => {
            const k = o.shipping_type || 'pickup';
            if (!byDelivery[k]) byDelivery[k] = { total: 0, count: 0 };
            byDelivery[k].total += Number(o.total) || 0;
            byDelivery[k].count += 1;
        });
        const delKeys = Object.keys(byDelivery).sort((a, b) => byDelivery[b].total - byDelivery[a].total);
        const maxDel = Math.max(0, ...delKeys.map(k => byDelivery[k].total));
        if (elDelivery) {
            elDelivery.innerHTML = delKeys.length
                ? delKeys.map(k => earnBar(LABELS[k] || k, byDelivery[k].total, `${byDelivery[k].count} ${byDelivery[k].count === 1 ? 'pedido' : 'pedidos'}`, maxDel)).join('')
                : '<div class="earn-empty">Sin datos de entrega.</div>';
        }

    } catch (error) {
        console.error('Error cargando ganancias:', error);
        if (elByMonth) elByMonth.innerHTML = '<div class="earn-empty">No se pudieron cargar las ganancias. Recargá la página.</div>';
        showToast('Error al cargar las ganancias', 'error');
    }
}

async function loadOrders(filter = 'todos') {
    try {
        const ordersRef = db.collection('pedidos');
        let query = ordersRef;
        
        if (filter !== 'todos') {
            query = ordersRef.where('status', '==', filter);
        }
        
        // Some legacy orders stored only `created_at`. Try the camelCase field first,
        // then fall back to snake_case so nothing gets hidden.
        let snapshot;
        try {
            snapshot = await query.orderBy('createdAt', 'desc').get();
        } catch (_) {
            snapshot = await query.get();
        }
        if (snapshot.empty && filter === 'todos') {
            try {
                snapshot = await db.collection('pedidos').orderBy('created_at', 'desc').get();
            } catch (_) { /* keep empty */ }
        }
        const ordersGrid = document.getElementById('ordersGrid');
        const ordersEmpty = document.getElementById('ordersEmpty');
        
        if (snapshot.empty) {
            if (ordersGrid) ordersGrid.innerHTML = '';
            if (ordersEmpty) ordersEmpty.style.display = 'flex';
            return;
        }
        
        if (ordersEmpty) ordersEmpty.style.display = 'none';
        
        const orders = [];
        snapshot.forEach(doc => {
            // docId = id real del documento en Firestore. Va DESPUÉS del spread
            // porque los pedidos guardados por el webhook traen su propio campo
            // `id` ("order_<paymentId>") que si no pisaría al de Firestore y
            // rompería los updates de estado / seguimiento.
            orders.push({ ...doc.data(), docId: doc.id });
        });
        
        if (ordersGrid) {
            ordersGrid.innerHTML = orders.map(order => {
                const customer = order.customer || order.payer || {};
                const customerName = escapeHtml(customer.name || 'Sin nombre');
                const customerEmail = escapeHtml(customer.email || '');
                const customerPhone = escapeHtml(customer.phone || '');
                const dateRaw = order.createdAt || order.created_at;
                const date = dateRaw?.toDate
                    ? dateRaw.toDate().toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
                    : (typeof dateRaw === 'string' ? new Date(dateRaw).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
                const items = order.items || [];
                const itemsHtml = items.map(item =>
                    `<div class="order-item-line">${escapeHtml(item.title || 'Producto')} x${item.quantity || 1} — $${(item.unit_price || 0).toLocaleString('es-AR')}</div>`
                ).join('');
                // Mismo número que figura en los comprobantes por email:
                // el payment_id de MercadoPago (order.id viene como "order_<paymentId>").
                const orderNumber = `#${String(order.payment_id || order.id || '').replace(/^order_/, '')}`;
                const whatsappMsg = encodeURIComponent(`Hola ${customer.name || ''}, tu pedido ${orderNumber} de NYC Designs está siendo procesado. ¿Tenés alguna consulta?`);
                const trackingCode = order.tracking_code || '';
                const customerDni = escapeHtml(customer.dni || '');

                // Shipping / delivery block
                const shippingType = order.shipping_type || 'pickup';
                const shippingLabel = order.shipping_label ||
                    (shippingType === 'delivery' ? 'Envío a domicilio (E-Pick)' : 'Retiro en Acassuso 5268, CABA');
                const addr = order.shipping_address || {};
                const streetLine = [addr.street, addr.number].filter(Boolean).join(' ');
                const fullStreet = addr.extra ? `${streetLine} (${addr.extra})` : streetLine;
                const addrLine = shippingType === 'delivery'
                    ? [fullStreet, addr.city, addr.province].filter(Boolean).map(escapeHtml).join(', ')
                    : '';
                const notesLine = shippingType === 'delivery' && addr.notes ? escapeHtml(addr.notes) : '';
                const postal = order.postal_code ? ` · CP ${escapeHtml(order.postal_code)}` : '';
                const whatsappPhone = customer.phone ? `<a href="https://wa.me/${String(customer.phone).replace(/\D/g, '')}" target="_blank">${customerPhone}</a>` : '';

                return `
                <div class="order-card order-card-expanded">
                    <div class="order-header">
                        <div class="order-id">Pedido ${orderNumber}</div>
                        <span class="order-date">${date}</span>
                        <span class="order-status status-${order.status || 'pendiente'}">${order.status || 'pendiente'}</span>
                    </div>
                    <div class="order-body">
                        <div class="order-customer">
                            <div class="order-customer-name"><strong>${customerName}</strong></div>
                            ${customerDni ? `<div class="order-customer-dni">DNI: ${customerDni}</div>` : ''}
                            <div class="order-customer-email">${customerEmail}</div>
                            ${whatsappPhone ? `<div class="order-customer-phone">Tel: ${whatsappPhone}</div>` : ''}
                        </div>
                        <div class="order-items">${itemsHtml || '<div class="order-item-line">Sin detalle de items</div>'}</div>
                        <div class="order-total-row">
                            <span>Total:</span>
                            <strong>$${(order.total || 0).toLocaleString('es-AR')}</strong>
                        </div>
                        <div class="order-shipping"><strong>Entrega:</strong> ${escapeHtml(shippingLabel)}${postal}</div>
                        ${addrLine ? `<div class="order-shipping-address">📍 ${addrLine}</div>` : ''}
                        ${notesLine ? `<div class="order-shipping-notes">📝 ${notesLine}</div>` : ''}
                        ${trackingCode ? `<div class="order-tracking">Seguimiento: <strong>${escapeHtml(trackingCode)}</strong></div>` : ''}
                    </div>
                    <div class="order-footer">
                        <select onchange="updateOrderStatus('${order.docId}', this.value)" class="order-status-select">
                            <option value="pendiente" ${order.status === 'pendiente' ? 'selected' : ''}>Pendiente</option>
                            <option value="approved" ${order.status === 'approved' ? 'selected' : ''}>Aprobado</option>
                            <option value="pagado" ${order.status === 'pagado' ? 'selected' : ''}>Pagado</option>
                            <option value="enviado" ${order.status === 'enviado' ? 'selected' : ''}>Enviado</option>
                            <option value="entregado" ${order.status === 'entregado' ? 'selected' : ''}>Entregado</option>
                        </select>
                        <input type="text" placeholder="Código de seguimiento" value="${escapeHtml(trackingCode)}"
                            onchange="updateOrderTracking('${order.docId}', this.value)" class="tracking-input">
                        ${shippingType === 'delivery' && !trackingCode ? `<button class="btn btn-secondary" onclick="createEpickShipment('${order.docId}')" title="Crear envío E-Pick">
                            📦 Crear envío
                        </button>` : ''}
                        ${trackingCode ? `<a href="https://www.e-pick.com.ar/tracking?code=${encodeURIComponent(trackingCode)}" target="_blank" rel="noopener" class="btn btn-secondary" title="Ver seguimiento E-Pick">
                            🔎 Ver seguimiento
                        </a>` : ''}
                        ${customerEmail ? `<a href="https://wa.me/?text=${whatsappMsg}" target="_blank" class="btn btn-whatsapp" title="Contactar por WhatsApp">
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347z"/><path d="M12 0C5.373 0 0 5.373 0 12c0 2.625.846 5.059 2.284 7.034L.789 23.492a.5.5 0 00.612.638l4.702-1.232A11.944 11.944 0 0012 24c6.627 0 12-5.373 12-12S18.627 0 12 0zm0 22c-2.239 0-4.308-.724-5.993-1.953l-.42-.312-2.791.732.744-2.72-.343-.544A9.936 9.936 0 012 12C2 6.486 6.486 2 12 2s10 4.486 10 10-4.486 10-10 10z"/></svg>
                            WhatsApp
                        </a>` : ''}
                    </div>
                </div>
                `;
            }).join('');
        }
        
        // Update orders badge
        const pendingOrders = orders.filter(o => o.status === 'pendiente').length;
        const badge = document.getElementById('navOrdersBadge');
        if (badge) {
            badge.textContent = pendingOrders;
            badge.style.display = pendingOrders > 0 ? 'flex' : 'none';
        }
    } catch (error) {
        console.error('❌ Error loading orders:', error);
        alert('Error al cargar pedidos: ' + error.message);
    }
}

async function updateOrderStatus(orderId, status) {
    try {
        await db.collection('pedidos').doc(orderId).update({
            status: status,
            updatedAt: new Date()
        });
        showToast('Estado del pedido actualizado', 'success');
        loadOrders(document.querySelector('.filter-tab.active')?.dataset.filter || 'todos');
    } catch (error) {
        console.error('❌ Error updating order:', error);
        showToast('Error al actualizar pedido', 'error');
    }
}

async function updateOrderTracking(orderId, trackingCode) {
    try {
        await db.collection('pedidos').doc(orderId).update({
            tracking_code: trackingCode,
            updatedAt: new Date()
        });
        showToast('Código de seguimiento guardado', 'success');
    } catch (error) {
        console.error('❌ Error updating tracking:', error);
        showToast('Error al guardar seguimiento', 'error');
    }
}

/**
 * Manual trigger for the E-Pick shipment from the admin.
 * Hits /api/epick-crear-envio which is in sandbox mode until Sol gives us
 * credentials — at that point the same call goes live with no UI changes.
 */
async function createEpickShipment(orderId) {
    try {
        const doc = await db.collection('pedidos').doc(orderId).get();
        if (!doc.exists) {
            showToast('Pedido no encontrado', 'error');
            return;
        }
        const order = doc.data();
        const resp = await fetch('/api/epick-crear-envio', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                order_id: orderId,
                recipient: {
                    name: order.customer?.name || '',
                    address: order.shipping_address?.street || '',
                    city: order.shipping_address?.city || '',
                    postal_code: order.postal_code || '',
                    phone: order.customer?.phone || ''
                },
                package: { weight_kg: 0.5, length: 20, width: 15, height: 5 }
            })
        });
        const data = await resp.json();
        if (!resp.ok || !data.success) {
            throw new Error(data.error || `HTTP ${resp.status}`);
        }
        await db.collection('pedidos').doc(orderId).update({
            tracking_code: data.tracking_code,
            label_url: data.label_url || null,
            updatedAt: new Date()
        });
        showToast(`Envío creado: ${data.tracking_code}${data.sandbox ? ' (sandbox)' : ''}`, 'success');
        loadOrders(document.querySelector('.filter-tab.active')?.dataset.filter || 'todos');
    } catch (error) {
        console.error('❌ Error creating E-Pick shipment:', error);
        showToast('Error creando envío: ' + error.message, 'error');
    }
}
window.createEpickShipment = createEpickShipment;

/* ============================================
   TESTIMONIOS
   ============================================ */

async function loadTestimonials() {
    try {
        const snapshot = await db.collection('testimonios').orderBy('createdAt', 'desc').get();
        const testimonialsGrid = document.getElementById('testimonialsGrid');
        
        if (snapshot.empty) {
            if (testimonialsGrid) {
                testimonialsGrid.innerHTML = `
                    <div class="empty-state" style="grid-column: 1 / -1;">
                        <svg width="64" height="64" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
                        </svg>
                        <h2>No hay testimonios</h2>
                        <p>Agrega tu primer testimonio de cliente</p>
                    </div>
                `;
            }
            return;
        }
        
        const testimonials = [];
        snapshot.forEach(doc => {
            testimonials.push({ id: doc.id, ...doc.data() });
        });
        
        if (testimonialsGrid) {
            testimonialsGrid.innerHTML = testimonials.map(t => `
                <div class="testimonial-admin-card">
                    <div class="testimonial-header">
                        <div class="testimonial-info">
                            <div class="testimonial-author">${escapeHtml(t.name || 'Anónimo')}</div>
                            <div class="testimonial-location">${escapeHtml(t.location || 'Ubicación no especificada')}</div>
                            <div class="testimonial-rating">${'⭐'.repeat(t.rating || 5)}</div>
                        </div>
                        ${t.visible ? '<span class="testimonial-visible-badge">Visible</span>' : ''}
                    </div>
                    <div class="testimonial-text">"${escapeHtml(t.text || '')}"</div>
                    <div class="testimonial-actions">
                        <button class="btn btn-secondary" onclick="deleteTestimonial('${t.id}')">Eliminar</button>
                    </div>
                </div>
            `).join('');
        }
    } catch (error) {
        console.error('❌ Error loading testimonials:', error);
    }
}

function openTestimonialModal() {
    const modal = document.getElementById('testimonialModal');
    if (modal) {
        modal.style.display = 'flex';
        document.getElementById('testimonialForm').reset();
    }
}

function closeTestimonialModal() {
    const modal = document.getElementById('testimonialModal');
    if (modal) {
        modal.style.display = 'none';
    }
}

async function saveTestimonial(e) {
    e.preventDefault();
    try {
        const name = document.getElementById('testimonialName').value;
        const location = document.getElementById('testimonialLocation').value;
        const rating = parseInt(document.getElementById('testimonialRating').value);
        const text = document.getElementById('testimonialText').value;
        const visible = document.getElementById('testimonialVisible').checked;
        
        await db.collection('testimonios').add({
            name,
            location,
            rating,
            text,
            visible,
            createdAt: new Date()
        });
        
        closeTestimonialModal();
        loadTestimonials();
    } catch (error) {
        console.error('❌ Error saving testimonial:', error);
        alert('Error al guardar testimonio');
    }
}

async function deleteTestimonial(id) {
    if (!confirm('¿Eliminar este testimonio?')) return;
    
    try {
        await db.collection('testimonios').doc(id).delete();
        loadTestimonials();
    } catch (error) {
        console.error('❌ Error deleting testimonial:', error);
        alert('Error al eliminar testimonio');
    }
}

/* ============================================
   CUPONES
   ============================================ */

async function loadCoupons() {
    try {
        const snapshot = await db.collection('cupones').orderBy('createdAt', 'desc').get();
        const couponsGrid = document.getElementById('couponsGrid');
        const couponsEmpty = document.getElementById('couponsEmpty');
        
        if (snapshot.empty) {
            if (couponsGrid) couponsGrid.innerHTML = '';
            if (couponsEmpty) couponsEmpty.style.display = 'flex';
            return;
        }
        
        if (couponsEmpty) couponsEmpty.style.display = 'none';
        
        const coupons = [];
        snapshot.forEach(doc => {
            coupons.push({ id: doc.id, ...doc.data() });
        });
        
        if (couponsGrid) {
            couponsGrid.innerHTML = coupons.map(coupon => `
                <div class="coupon-card">
                    <div class="coupon-code">${escapeHtml(coupon.code)}</div>
                    <div class="coupon-discount-badge">
                        ${coupon.type === 'percentage' ? escapeHtml(String(coupon.value)) + '%' : '$' + escapeHtml(String(coupon.value))}
                    </div>
                    <div class="coupon-details">
                        <div class="coupon-detail-item">
                            <div class="coupon-detail-label">Tipo</div>
                            <div class="coupon-detail-value">${coupon.type === 'percentage' ? 'Porcentaje' : 'Monto fijo'}</div>
                        </div>
                        <div class="coupon-detail-item">
                            <div class="coupon-detail-label">Usado</div>
                            <div class="coupon-detail-value">${coupon.uses || 0}${coupon.maxUses ? '/' + coupon.maxUses : ''}</div>
                        </div>
                    </div>
                    <div class="coupon-status">
                        <div class="coupon-status-indicator ${coupon.active ? 'active' : 'inactive'}"></div>
                        <span class="coupon-status-text">${coupon.active ? 'Activo' : 'Inactivo'}</span>
                    </div>
                    <div class="coupon-actions">
                        <button class="btn btn-secondary" onclick="toggleCoupon('${coupon.id}', ${!coupon.active})" style="flex: 1;">
                            ${coupon.active ? 'Desactivar' : 'Activar'}
                        </button>
                        <button class="btn btn-secondary" onclick="deleteCoupon('${coupon.id}')" style="flex: 1;">Eliminar</button>
                    </div>
                </div>
            `).join('');
        }
    } catch (error) {
        console.error('❌ Error loading coupons:', error);
    }
}

function openCouponModal() {
    const modal = document.getElementById('couponModal');
    if (modal) {
        modal.style.display = 'flex';
        document.getElementById('couponForm').reset();
    }
}

function closeCouponModal() {
    const modal = document.getElementById('couponModal');
    if (modal) {
        modal.style.display = 'none';
    }
}

function updateCouponPreview() {
    const type = document.getElementById('couponType').value;
    const value = document.getElementById('couponValue').value;
    const preview = document.getElementById('couponPreview');
    
    if (type && value) {
        const text = type === 'percentage' ? value + '% descuento' : '$' + value + ' descuento';
        document.getElementById('couponPreviewText').textContent = text;
        preview.style.display = 'block';
    } else {
        preview.style.display = 'none';
    }
}

async function saveCoupon(e) {
    e.preventDefault();
    try {
        const code = document.getElementById('couponCode').value.toUpperCase();
        const type = document.getElementById('couponType').value;
        const value = parseFloat(document.getElementById('couponValue').value);
        const maxUses = document.getElementById('couponMaxUses').value ? parseInt(document.getElementById('couponMaxUses').value) : null;
        const expiry = document.getElementById('couponExpiry').value;
        const active = document.getElementById('couponActive').checked;
        
        // Check if code already exists
        const existing = await db.collection('cupones').where('code', '==', code).get();
        if (!existing.empty) {
            alert('Este código de cupón ya existe');
            return;
        }
        
        await db.collection('cupones').add({
            code,
            type,
            value,
            maxUses: maxUses || null,
            uses: 0,
            expiry: expiry ? new Date(expiry) : null,
            active,
            createdAt: new Date()
        });
        
        closeCouponModal();
        loadCoupons();
    } catch (error) {
        console.error('❌ Error saving coupon:', error);
        alert('Error al guardar cupón');
    }
}

async function toggleCoupon(id, active) {
    try {
        await db.collection('cupones').doc(id).update({
            active: active,
            updatedAt: new Date()
        });
        loadCoupons();
    } catch (error) {
        console.error('❌ Error toggling coupon:', error);
        alert('Error al actualizar cupón');
    }
}

async function deleteCoupon(id) {
    if (!confirm('¿Eliminar este cupón?')) return;
    
    try {
        await db.collection('cupones').doc(id).delete();
        loadCoupons();
    } catch (error) {
        console.error('❌ Error deleting coupon:', error);
        alert('Error al eliminar cupón');
    }
}

/* ============================================
   MENSAJES
   ============================================ */

async function loadMessages() {
    try {
        const snapshot = await db.collection('mensajes').orderBy('createdAt', 'desc').get();
        const messagesGrid = document.getElementById('messagesGrid');
        const messagesEmpty = document.getElementById('messagesEmpty');
        
        if (snapshot.empty) {
            if (messagesGrid) messagesGrid.innerHTML = '';
            if (messagesEmpty) messagesEmpty.style.display = 'flex';
            return;
        }
        
        if (messagesEmpty) messagesEmpty.style.display = 'none';
        
        const messages = [];
        let unreadCount = 0;
        snapshot.forEach(doc => {
            const msg = { id: doc.id, ...doc.data() };
            messages.push(msg);
            if (!msg.read) unreadCount++;
        });
        
        if (messagesGrid) {
            messagesGrid.innerHTML = messages.map(msg => `
                <div class="message-card ${!msg.read ? 'unread' : ''}">
                    <div class="message-header">
                        <div class="message-sender">
                            <div class="message-from">${escapeHtml(msg.name || 'Anónimo')}</div>
                            <div class="message-email">${escapeHtml(msg.email || '')}</div>
                        </div>
                        <div class="message-date">${new Date(msg.createdAt?.toDate()).toLocaleDateString('es-AR')}</div>
                    </div>
                    <div class="message-subject">${escapeHtml(msg.subject || 'Sin asunto')}</div>
                    <div class="message-text">${escapeHtml(msg.message || '')}</div>
                    <div class="message-actions">
                        ${!msg.read ? `<button onclick="markAsRead('${msg.id}')">Marcar como leído</button>` : ''}
                        <button onclick="deleteMessage('${msg.id}')">Eliminar</button>
                    </div>
                </div>
            `).join('');
        }
        
        // Update messages badge
        const badge = document.getElementById('navMessagesBadge');
        if (badge) {
            badge.textContent = unreadCount;
            badge.style.display = unreadCount > 0 ? 'flex' : 'none';
        }
    } catch (error) {
        console.error('❌ Error loading messages:', error);
    }
}

async function markAsRead(id) {
    try {
        await db.collection('mensajes').doc(id).update({
            read: true
        });
        loadMessages();
    } catch (error) {
        console.error('❌ Error marking message as read:', error);
    }
}

async function deleteMessage(id) {
    try {
        await db.collection('mensajes').doc(id).delete();
        loadMessages();
    } catch (error) {
        console.error('❌ Error deleting message:', error);
        alert('Error al eliminar mensaje');
    }
}

/* ============================================
   CONFIGURACIÓN
   ============================================ */

async function loadSettings() {
    try {
        const settingsDoc = await db.collection('configuracion').doc('general').get();
        
        if (!settingsDoc.exists) {
            return;
        }
        
        const settings = settingsDoc.data();
        
        // Load banner text
        if (settings.bannerText) {
            const bannerInput = document.getElementById('bannerText');
            if (bannerInput) bannerInput.value = settings.bannerText;
        }
        
        // Load hours
        if (settings.hours) {
            if (settings.hours.weekday) {
                const weekdayInput = document.getElementById('hoursWeekday');
                if (weekdayInput) weekdayInput.value = settings.hours.weekday;
            }
            if (settings.hours.saturday) {
                const saturdayInput = document.getElementById('hoursSaturday');
                if (saturdayInput) saturdayInput.value = settings.hours.saturday;
            }
            if (settings.hours.sunday) {
                const sundayInput = document.getElementById('hoursSunday');
                if (sundayInput) sundayInput.value = settings.hours.sunday;
            }
        }
        
        // Load shipping info
        if (settings.shipping) {
            if (settings.shipping.productionTime) {
                const timeInput = document.getElementById('productionTime');
                if (timeInput) timeInput.value = settings.shipping.productionTime;
            }
            if (settings.shipping.methods) {
                const methodsInput = document.getElementById('shippingMethods');
                if (methodsInput) methodsInput.value = settings.shipping.methods;
            }
        }

        // Load installments toggle (off by default)
        const instChk = document.getElementById('installmentsEnabled');
        const instCount = document.getElementById('installmentsCount');
        if (instChk) instChk.checked = !!(settings.installments?.enabled);
        if (instCount) instCount.value = settings.installments?.count || '';

    } catch (error) {
        console.error('❌ Error loading settings:', error);
    }
}

async function saveSettings(type) {
    try {
        const settingsRef = db.collection('configuracion').doc('general');
        
        if (type === 'banner') {
            const bannerText = document.getElementById('bannerText')?.value;
            if (!bannerText) {
                showToast('Ingresá el texto del banner');
                return;
            }
            await settingsRef.set({
                bannerText: bannerText,
                updatedAt: new Date()
            }, { merge: true });
            showToast('✅ Banner guardado');
        } else if (type === 'hours') {
            const weekday = document.getElementById('hoursWeekday')?.value;
            const saturday = document.getElementById('hoursSaturday')?.value;
            const sunday = document.getElementById('hoursSunday')?.value;
            
            await settingsRef.set({
                hours: {
                    weekday,
                    saturday,
                    sunday
                },
                updatedAt: new Date()
            }, { merge: true });
            showToast('✅ Horarios guardados');
        } else if (type === 'shipping') {
            const productionTime = document.getElementById('productionTime')?.value;
            const shippingMethods = document.getElementById('shippingMethods')?.value;
            const installmentsEnabled = !!document.getElementById('installmentsEnabled')?.checked;
            const installmentsCount = parseInt(document.getElementById('installmentsCount')?.value, 10);

            await settingsRef.set({
                shipping: {
                    productionTime,
                    methods: shippingMethods
                },
                installments: {
                    enabled: installmentsEnabled,
                    count: Number.isFinite(installmentsCount) && installmentsCount > 1 ? installmentsCount : 3
                },
                updatedAt: new Date()
            }, { merge: true });
            showToast('✅ Información de envíos guardada');
        }
        
    } catch (error) {
        console.error('❌ Error saving settings:', error);
        showToast('Error al guardar configuración');
    }
}



document.addEventListener('DOMContentLoaded', () => {
    initFirebase();
    setupEventListeners();
});

function setupEventListeners() {

    // ========== DIGITAL PRODUCT TOGGLE ==========
    document.getElementById('productEsDigital')?.addEventListener('change', (e) => {
        const grp = document.getElementById('productDigitalUrlGroup');
        if (grp) grp.style.display = e.target.checked ? '' : 'none';
        if (!e.target.checked) {
            const url = document.getElementById('productArchivoUrl');
            if (url) url.value = '';
            productFormData.archivoUrl = '';
        }
        productFormData.tipo = e.target.checked ? 'virtual' : 'fisico';
    });

    // ========== LOGIN ==========
    document.getElementById('googleLoginBtn')?.addEventListener('click', signInWithGoogle);
    document.getElementById('heavyPhotosBtn')?.addEventListener('click', optimizarFotosGuardadas);
    
    // ========== NAVIGATION ==========
    document.querySelectorAll('.nav-item[data-section]').forEach(item => {
        item.addEventListener('click', (e) => {
            e.preventDefault();
            switchSection(item.dataset.section);
            
            // Close mobile menu when nav item is clicked
            const sidebar = document.querySelector('.admin-sidebar');
            const overlay = document.querySelector('.sidebar-overlay');
            if (window.innerWidth <= 768) {
                if (sidebar) sidebar.classList.remove('mobile-open');
                if (overlay) overlay.classList.remove('active');
            }
        });
    });
    
    // ========== LOGOUT ==========
    document.querySelectorAll('.logout-btn').forEach(btn => {
        btn.addEventListener('click', handleLogout);
    });
    
    // ========== MOBILE MENU ==========
    // Hamburger menu button
    const hamburgerBtn = document.querySelector('.hamburger-btn');
    if (hamburgerBtn) {
        hamburgerBtn.addEventListener('click', () => {
            const sidebar = document.querySelector('.admin-sidebar');
            const overlay = document.querySelector('.sidebar-overlay');
            if (sidebar) sidebar.classList.toggle('mobile-open');
            if (overlay) overlay.classList.toggle('active');
        });
    }
    
    // Sidebar overlay - close menu when clicked
    const sidebarOverlay = document.querySelector('.sidebar-overlay');
    if (sidebarOverlay) {
        sidebarOverlay.addEventListener('click', () => {
            const sidebar = document.querySelector('.admin-sidebar');
            if (sidebar) sidebar.classList.remove('mobile-open');
            sidebarOverlay.classList.remove('active');
        });
    }
    
    // ========== PRODUCTS - MAIN BUTTON ==========
    document.getElementById('newProductBtn')?.addEventListener('click', openWizardModal);
    document.getElementById('dashboardAddBtn')?.addEventListener('click', openWizardModal);
    document.getElementById('emptyStateAddBtn')?.addEventListener('click', openWizardModal);
    
    // ========== FILTER TABS ==========
    document.querySelectorAll('.filter-tab').forEach(tab => {
        tab.addEventListener('click', (e) => {
            document.querySelectorAll('.filter-tab').forEach(t => t.classList.remove('active'));
            tab.classList.add('active');
            // Aquí iría lógica de filtrado si es necesario
        });
    });
    
    // ========== WIZARD - BASIC INFO STEP ==========
    document.getElementById('productNombre')?.addEventListener('input', (e) => {
        productFormData.nombre = e.target.value.trim();
        updatePreview();
    });
    
    document.getElementById('productDescripcion')?.addEventListener('input', (e) => {
        productFormData.descripcion = e.target.value.trim();
        updateCharCount();
        updatePreview();
    });
    
    // ========== WIZARD - PRICE STEP ==========
    document.getElementById('productPrecio')?.addEventListener('input', (e) => {
        productFormData.precio = e.target.value;
        updatePreview();
    });
    
    document.getElementById('productPrecioAnterior')?.addEventListener('input', (e) => {
        productFormData.precio_anterior = e.target.value ? parseInt(e.target.value) : null;
        updatePreview();
    });
    
    // ========== WIZARD - CATEGORY SELECTION ==========
    document.querySelectorAll('input[name="categoria"]').forEach(radio => {
        radio.addEventListener('change', (e) => {
            productFormData.categoria = e.target.value;
            // Visual feedback
            document.querySelectorAll('.category-option').forEach(opt => {
                opt.classList.remove('selected');
            });
            const categoryOption = e.target.closest('.category-option');
            if (categoryOption) {
                categoryOption.classList.add('selected');
            }
            updatePreview();
        });
    });
    
    // ========== WIZARD - STOCK SELECTION ==========
    document.querySelectorAll('input[name="stockType"]').forEach(radio => {
        radio.addEventListener('change', toggleStockInput);
    });
    
    document.getElementById('productStock')?.addEventListener('input', (e) => {
        productFormData.stock = e.target.value;
        updatePreview();
    });
    
    // ========== WIZARD - IMAGE SLOTS (5 images) ==========
    document.querySelectorAll('.image-slot-input').forEach(input => {
        input.addEventListener('change', async (e) => {
            const idx = parseInt(e.target.dataset.index);
            const file = e.target.files[0];
            if (!file) return;
            await subirFotoASlot(idx, file);
        });
    });

    // Dropzone click and drag for each slot
    document.querySelectorAll('.image-slot-dropzone').forEach(dz => {
        dz.addEventListener('click', () => {
            const idx = dz.dataset.index;
            document.querySelector(`.image-slot-input[data-index="${idx}"]`)?.click();
        });
        dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('drag-over'); });
        dz.addEventListener('dragleave', () => dz.classList.remove('drag-over'));
        dz.addEventListener('drop', async (e) => {
            e.preventDefault();
            dz.classList.remove('drag-over');
            const idx = parseInt(dz.dataset.index);
            const file = e.dataTransfer.files[0];
            if (file && file.type.startsWith('image/')) {
                await subirFotoASlot(idx, file);
            }
        });
    });

    // Remove image from slot
    document.addEventListener('click', (e) => {
        if (e.target?.classList?.contains('btn-remove-slot-image')) {
            removeSlotImage(parseInt(e.target.dataset.index));
        }
    });
    
    // ========== WIZARD - TOGGLES (Visible, Destacado) ==========
    document.getElementById('productVisible')?.addEventListener('change', (e) => {
        productFormData.visible = e.target.checked;
    });
    
    document.getElementById('productDestacado')?.addEventListener('change', (e) => {
        productFormData.destacado = e.target.checked;
    });
    
    // ========== WIZARD - BADGE SELECTION ==========
    document.querySelectorAll('.badge-checkbox').forEach(checkbox => {
        checkbox.addEventListener('change', () => {
            productFormData.badges = Array.from(document.querySelectorAll('.badge-checkbox:checked')).map(cb => cb.value);
            updatePreview();
        });
    });
    
    // ========== WIZARD - BUTTONS ==========
    document.getElementById('nextBtn')?.addEventListener('click', nextWizardStep);
    document.getElementById('prevBtn')?.addEventListener('click', prevWizardStep);
    
    // ========== WIZARD - CLOSE MODAL ==========
    document.getElementById('closeWizardBtn')?.addEventListener('click', closeWizardModal);
    document.getElementById('modalClose')?.addEventListener('click', closeWizardModal);
    
    // Cerrar modal con Escape
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            const modal = document.getElementById('productModal');
            if (modal?.classList.contains('active')) {
                closeWizardModal();
            }
            const deleteModal = document.getElementById('confirmDeleteModal');
            if (deleteModal?.classList.contains('active')) {
                closeDeleteModal();
            }
        }
    });
    
    // ========== DELETE MODAL ==========
    document.getElementById('confirmDeleteBtn')?.addEventListener('click', confirmDelete);
    document.getElementById('cancelDeleteBtn')?.addEventListener('click', closeDeleteModal);
    document.getElementById('closeDeleteModalBtn')?.addEventListener('click', closeDeleteModal);
    
    // ========== SETTINGS ==========
    document.getElementById('syncBtn')?.addEventListener('click', async () => {
        showToast('Sincronizando con Firebase...', 'info');
        await loadProducts();
        showToast('✅ Sincronización completada', 'success');
    });
    
    document.getElementById('saveBannerBtn')?.addEventListener('click', () => {
        saveSettings('banner');
    });
    
    document.getElementById('saveHoursBtn')?.addEventListener('click', () => {
        saveSettings('hours');
    });
    
    document.getElementById('saveShippingBtn')?.addEventListener('click', () => {
        saveSettings('shipping');
    });

    // Migration helper buttons (in Configuración section)
    const migrationOutput = () => document.getElementById('migrationOutput');
    document.getElementById('migrationPreviewBtn')?.addEventListener('click', async () => {
        const out = migrationOutput();
        if (out) { out.style.display = 'block'; out.textContent = 'Calculando…'; }
        const summary = await runProductMigration({ dryRun: true });
        if (out) out.textContent = JSON.stringify(summary, null, 2);
    });
    document.getElementById('migrationApplyBtn')?.addEventListener('click', async () => {
        if (!confirm('¿Aplicar migración a todos los productos? Cambia categoría + variante.')) return;
        const out = migrationOutput();
        if (out) { out.style.display = 'block'; out.textContent = 'Aplicando…'; }
        const summary = await runProductMigration({ dryRun: false });
        if (out) out.textContent = JSON.stringify(summary, null, 2);
        await loadProducts();
        renderProductsGrid();
        showToast(`Migración: ${summary.updated} productos actualizados`, 'success');
    });
    
    // ========== SEARCH ==========
    document.getElementById('searchProducts')?.addEventListener('input', (e) => {
        const query = e.target.value.toLowerCase();
        if (query.length === 0) {
            renderProductsGrid();
        } else {
            const filtered = allProducts.filter(p =>
                p.nombre.toLowerCase().includes(query) ||
                (p.descripcion || '').toLowerCase().includes(query) ||
                (p.categoria || '').toLowerCase().includes(query) ||
                (p.variante || p.variant || '').toLowerCase().includes(query) ||
                (p.productType || p.tipo || '').toLowerCase().includes(query)
            );
            renderFilteredProducts(filtered);
        }
    });
    
    // ========== FILTER TABS - ORDERS ==========
    document.querySelectorAll('[data-filter]').forEach(tab => {
        tab.addEventListener('click', (e) => {
            document.querySelectorAll('[data-filter].active').forEach(t => t.classList.remove('active'));
            tab.classList.add('active');
            const filter = tab.dataset.filter;
            if (filter) {
                loadOrders(filter);
            }
        });
    });
    
    // ========== TESTIMONIALS ==========
    document.getElementById('addTestimonialBtn')?.addEventListener('click', openTestimonialModal);
    document.getElementById('testimonialForm')?.addEventListener('submit', saveTestimonial);
    document.getElementById('testimonialModal')?.addEventListener('click', (e) => {
        if (e.target === e.currentTarget || e.target.classList.contains('wizard-overlay')) {
            closeTestimonialModal();
        }
    });
    
    // ========== COUPONS ==========
    document.getElementById('addCouponBtn')?.addEventListener('click', openCouponModal);
    document.getElementById('couponForm')?.addEventListener('submit', saveCoupon);
    document.getElementById('manualSaleForm')?.addEventListener('submit', saveManualSale);
    document.getElementById('couponType')?.addEventListener('change', updateCouponPreview);
    document.getElementById('couponValue')?.addEventListener('input', updateCouponPreview);
    document.getElementById('couponModal')?.addEventListener('click', (e) => {
        if (e.target === e.currentTarget || e.target.classList.contains('wizard-overlay')) {
            closeCouponModal();
        }
    });
}


function renderFilteredProducts(products) {
    const grid = document.getElementById('productsGrid');
    const emptyState = document.getElementById('emptyState');
    
    if (products.length === 0) {
        emptyState.style.display = 'flex';
        grid.innerHTML = '';
        return;
    }
    
    emptyState.style.display = 'none';
    grid.innerHTML = '';
    
    products.forEach(product => {
        const card = document.createElement('div');
        card.className = 'product-card';
        
        let stockStatus = 'stock-ok';
        let stockText = product.stock === 'ilimitado' ? '🟢 Ilimitado' : product.stock;
        if (product.stock === 0 || product.stock === '0') {
            stockStatus = 'stock-out';
            stockText = 'Sin stock';
        } else if (product.stock !== 'ilimitado') {
            const n = parseInt(product.stock, 10);
            if (Number.isFinite(n)) {
                if (n <= 3) { stockStatus = 'stock-low'; stockText = `🔴 ${n} restantes`; }
                else if (n <= 10) { stockStatus = 'stock-mid'; stockText = `🟡 ${n} restantes`; }
                else { stockStatus = 'stock-ok'; stockText = `🟢 ${n} en stock`; }
            }
        }

        const hasDiscount = product.precio_anterior && product.precio_anterior > product.precio;
        const badgesHTML = (product.badges || []).map(badge => `
            <span class="product-badge badge-${escapeHtml(badge.toLowerCase())}">${escapeHtml(badge)}</span>
        `).join('');
        
        card.innerHTML = `
            <div class="product-image">
                ${product.imagen ? `<img src="${product.imagen}" alt="${product.nombre}">` : '<div style="color: #ccc; font-size: 14px;">Sin imagen</div>'}
                <div class="product-badges">
                    ${product.destacado ? '<span class="product-badge" style="background: #9b59b6; color: white;">★ Destacado</span>' : ''}
                    ${badgesHTML}
                </div>
            </div>
            <div class="product-info">
                <h3 class="product-name">${escapeHtml(product.nombre)}</h3>
                <div class="product-tags">
                    ${product.productType ? `<span class="product-type">${escapeHtml(product.productType)}</span>` : ''}
                    ${product.variante ? `<span class="product-variant">${escapeHtml(product.variante)}</span>` : ''}
                </div>
                ${product.descripcion ? `<p class="product-description">${escapeHtml(product.descripcion)}</p>` : ''}
                <div class="product-meta">
                    <div class="product-price">
                        <span class="price-current">$${product.precio.toLocaleString('es-AR')}</span>
                        ${hasDiscount ? `<span class="price-old">$${product.precio_anterior.toLocaleString('es-AR')}</span>` : ''}
                    </div>
                    <span class="product-category">${escapeHtml(product.categoria)}</span>
                </div>
                <span class="product-stock ${stockStatus}">${escapeHtml(stockText)}</span>
                <div class="product-actions">
                    <button class="action-btn" onclick="openEditModal('${product.id}')">
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
                            <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
                        </svg>
                        Editar
                    </button>
                    <button class="action-btn" onclick="openDeleteModal('${product.id}')">
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <polyline points="3 6 5 6 21 6"></polyline>
                            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                        </svg>
                    </button>
                </div>
            </div>
        `;
        
        grid.appendChild(card);
    });
}

/* ============================================
   UTILITY FUNCTIONS
   ============================================ */


/* ============================================
   MODAL OVERLAY CLOSE
   ============================================ */

document.addEventListener('click', (e) => {
    // Close wizard modal on overlay click
    if (e.target.id === 'productModal') {
        const modal = document.getElementById('productModal');
        if (modal?.classList.contains('active')) {
            closeWizardModal();
        }
    }
    
    // Close delete modal on overlay click
    if (e.target.id === 'confirmDeleteModal') {
        const modal = document.getElementById('confirmDeleteModal');
        if (modal?.classList.contains('active')) {
            closeDeleteModal();
        }
    }
});

