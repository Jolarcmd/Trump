let editingProductId = null;
let productImages = [];
let _adminOrdersCache = [];

function adminLogout() {
  TrumpApi.client.auth.signOut().then(() => (location.href = 'index.html'));
}

function syncAdminDbErrorBanner() {
  const err = typeof TrumpApi.getLastDbError === 'function' ? TrumpApi.getLastDbError() : null;
  let el = document.getElementById('adminDbErrorBanner');
  if (!err) {
    if (el) el.remove();
    return;
  }
  const main = document.querySelector('.admin-main');
  if (!main) return;
  if (!el) {
    el = document.createElement('div');
    el.id = 'adminDbErrorBanner';
    el.style.cssText =
      'background:#2a1215;border:1px solid #e05c6a;color:#ffd7db;padding:12px 16px;border-radius:8px;margin-bottom:18px;display:flex;justify-content:space-between;align-items:center;gap:12px;font-size:13px;line-height:1.5';
    main.insertBefore(el, main.firstChild);
  }
  const isPerm = String(err.code || '') === '42501' || String(err.message || '').toLowerCase().includes('permission denied');
  const hint = isPerm
    ? ' Run the latest <code>complete_database.sql</code> in the Supabase SQL Editor to apply GRANT &amp; RLS permissions.'
    : '';
  el.innerHTML = `<div><strong>Database Error (${escapeHtml(err.table || 'supabase')}):</strong> ${escapeHtml(err.message || 'Query failed')}${hint}</div>` +
    `<button type="button" class="btn btn-outline" style="padding:6px 12px;font-size:11px;flex-shrink:0" onclick="TrumpApi.clearLastDbError();document.getElementById('adminDbErrorBanner')?.remove()">Dismiss</button>`;
}

function showPage(name, el) {
  const sidebar = document.querySelector('.admin-sidebar');
  const backdrop = document.querySelector('.admin-mobile-backdrop');
  if (sidebar) sidebar.classList.remove('open');
  if (backdrop) backdrop.classList.remove('open');

  if (typeof TrumpApi.clearLastDbError === 'function') TrumpApi.clearLastDbError();
  document.querySelectorAll('.admin-page').forEach((p) => p.classList.remove('active'));
  document.querySelectorAll('.admin-nav-item').forEach((i) => i.classList.remove('active'));
  document.getElementById('page-' + name)?.classList.add('active');
  if (el) el.classList.add('active');
  try {
    sessionStorage.setItem('admin_active_tab', name);
  } catch (_) { }
  let pending = null;
  if (name === 'dashboard') pending = initDashboard();
  if (name === 'products') pending = renderProductsTable();
  if (name === 'orders') pending = renderOrdersTable('all');
  if (name === 'users') pending = renderUsersTable();
  if (name === 'coupons') pending = renderCouponsTable();
  if (name === 'accounting') pending = initAccounting();
  if (name === 'shipping') pending = initShippingPage();
  if (name === 'analytics') pending = initAnalytics();
  if (name === 'contact-admin') pending = initContactAdmin();
  if (name === 'settings' || name === 'payments') pending = initSettings();
  if (name === 'feedback') pending = renderFeedbackAdminTable();
  if (name === 'logs') pending = renderLogsTable();
  if (name === 'notifications') pending = initNotifications();
  Promise.resolve(pending).finally(syncAdminDbErrorBanner);
}

function statusBadge(s) {
  const map = { Pending: 'yellow', Processing: 'blue', Shipped: 'green', Delivered: 'gray', Returned: 'red' };
  return `<span class="badge badge-${map[s] || 'gray'}">${escapeHtml(s)}</span>`;
}

function paymentBadge(s) {
  const k = (s || 'pending').toLowerCase().replace(/\s+/g, '');
  const cls =
    k === 'paid' ? 'pay-paid' : k === 'failed' ? 'pay-failed' : k === 'refunded' ? 'pay-refunded' : 'pay-pending';
  return `<span class="pay-status ${cls}">${escapeHtml(s || 'Pending')}</span>`;
}

function paymentMethodPill(m) {
  const v = String(m || '').toLowerCase();
  if (v.includes('telda')) return '<span class="pay-method pay-method-telda">Telda</span>';
  if (v.includes('insta')) return '<span class="pay-method pay-method-insta">InstaPay</span>';
  if (v.includes('cash')) return '<span class="pay-method pay-method-cod">COD</span>';
  if (v.includes('online')) return '<span class="pay-method pay-method-online">Online Wallet</span>';
  return `<span class="pay-method pay-method-other">${escapeHtml(m || '—')}</span>`;
}

function closeOrderDetailModal() {
  document.getElementById('orderDetailOverlay')?.remove();
}

function openOrderDetailModal(orderId) {
  // Navigate to admin order page instead of modal
  location.href = `admin-order.html?id=${encodeURIComponent(orderId)}`;
}

function last6MonthBuckets() {
  const labels = [];
  const keys = [];
  const now = new Date();
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    keys.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
    labels.push(d.toLocaleString('en-GB', { month: 'short' }));
  }
  return { keys, labels };
}

function revenueByMonth(orders) {
  const { keys, labels } = last6MonthBuckets();
  const vals = keys.map(() => 0);
  (orders || []).forEach((o) => {
    const raw = o.date || o.created_at;
    if (!raw) return;
    const d = new Date(raw);
    const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const idx = keys.indexOf(k);
    if (idx >= 0) vals[idx] += Number(o.total) || 0;
  });
  return { labels, vals };
}

async function initDashboard() {
  document.getElementById('dashDate').textContent = new Date().toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  const orders = await TrumpApi.fetchOrders();
  const users = await TrumpApi.fetchUsers();
  const products = await TrumpApi.fetchProducts();
  const totalRev = orders.reduce((s, o) => s + (o.total || 0), 0);
  const expenses = await TrumpApi.fetchExpenses();
  const totalCost = expenses.reduce((s, e) => s + e.amount, 0);
  document.getElementById('dashStats').innerHTML = `
    <div class="stat-card"><div class="stat-card-label">Total Revenue</div><div class="stat-card-value">${formatPrice(totalRev)}</div><div class="stat-card-delta">—</div></div>
    <div class="stat-card"><div class="stat-card-label">Net Profit</div><div class="stat-card-value">${formatPrice(totalRev - totalCost)}</div><div class="stat-card-delta">—</div></div>
    <div class="stat-card"><div class="stat-card-label">Total Orders</div><div class="stat-card-value">${orders.length}</div><div class="stat-card-delta">—</div></div>
    <div class="stat-card"><div class="stat-card-label">Profiles</div><div class="stat-card-value">${users.filter((u) => u.status === 'active').length}</div><div class="stat-card-delta">—</div></div>`;
  const { labels, vals } = revenueByMonth(orders);
  const maxV = Math.max(...vals, 1);
  document.getElementById('revenueChart').innerHTML = `<div class="chart-bars">${labels
    .map(
      (m, i) => `<div class="chart-bar-wrap"><div class="chart-bar-val">${vals[i] >= 1000 ? (vals[i] / 1000).toFixed(1) + 'K' : Math.round(vals[i])}</div><div class="chart-bar" style="height:${(vals[i] / maxV) * 100}%"></div><div class="chart-bar-label">${m}</div></div>`
    )
    .join('')}</div>`;
  const recent = [...orders].reverse().slice(0, 5);
  document.getElementById('recentOrdersTable').innerHTML = `<table><thead><tr><th>Order ID</th><th>Status</th><th>Payment</th><th>Total</th></tr></thead><tbody>${recent
    .map(
      (o) =>
        `<tr><td style="font-weight:500;color:var(--white)">${escapeHtml(o.id)}</td><td>${statusBadge(o.status)}</td><td>${paymentBadge(o.payment_status)}</td><td style="font-family:var(--font-serif);color:var(--white)">${formatPrice(o.total)}</td></tr>`
    )
    .join('')}</tbody></table>`;
  document.getElementById('bestSellersTable').innerHTML = `<thead><tr><th>Product</th><th>Category</th><th>Price</th><th>Stock</th></tr></thead><tbody>${products
    .slice(0, 5)
    .map(
      (p) =>
        `<tr><td><div style="display:flex;align-items:center;gap:12px"><img src="${escapeHtml(p.image || p.images?.[0])}" class="product-thumb" / loading="lazy"><span style="font-family:var(--font-serif);font-size:14px;color:var(--white)">${escapeHtml(p.name)}</span></div></td><td><span class="badge badge-gray">${escapeHtml(p.category)}</span></td><td>${formatPrice(p.price)}</td><td><span class="badge ${p.stock <= 5 ? 'badge-red' : 'badge-green'}">${p.stock}</span></td></tr>`
    )
    .join('')}</tbody>`;
}

async function renderProductsTable(search = '') {
  let products = await TrumpApi.fetchProducts();
  if (search) products = products.filter((p) => p.name.toLowerCase().includes(search.toLowerCase()));
  document.getElementById('productCount').textContent = `${products.length} Products`;
  document.getElementById('productsTable').innerHTML = `
    <thead><tr><th>Image</th><th>Name</th><th>Slug</th><th>Category</th><th>Price</th><th>Cost</th><th>Unit profit</th><th>Stock</th><th>Vis</th><th>Images</th><th>Actions</th></tr></thead>
    <tbody>${products
      .map(
        (p) => `
      <tr>
        <td><img src="${escapeHtml(p.image || p.images?.[0])}" class="product-thumb" / loading="lazy"></td>
        <td style="font-family:var(--font-serif);font-size:15px;color:var(--white)">${escapeHtml(p.name)}</td>
        <td style="font-size:11px;color:var(--gray-500);max-width:120px;overflow:hidden;text-overflow:ellipsis">${escapeHtml(p.slug || '—')}</td>
        <td>${(p.category || '').split(',').filter(Boolean).map(c => `<span class="badge badge-gray" style="margin-right:4px;margin-bottom:4px">${escapeHtml(c.trim())}</span>`).join('')}</td>
        <td style="color:var(--white)">${p.comparePrice ? `<span style="text-decoration:line-through;opacity:.6;margin-right:6px">${formatPrice(p.comparePrice)}</span><span>${formatPrice(p.price)}</span>` : formatPrice(p.price)}</td>
        <td style="color:var(--gray-500);font-size:13px">${formatPrice(p.cost ?? 0)}</td>
        <td style="color:var(--gray-500);font-size:13px">${formatPrice(
          p.unitProfit != null ? p.unitProfit : Number(p.price) - Number(p.cost || 0)
        )}</td>
        <td><span class="badge ${p.stock <= 5 ? 'badge-red' : 'badge-green'}">${p.stock}</span></td>
        <td><span class="badge ${p.visibility === 'private' ? 'badge-yellow' : 'badge-green'}">${escapeHtml(p.visibility === 'private' ? 'Private' : 'Public')}</span></td>
        <td style="font-size:11px;color:var(--gray-500)">${(p.images || [p.image]).filter(Boolean).length} photo${(p.images || [p.image]).filter(Boolean).length !== 1 ? 's' : ''}</td>
        <td><div style="display:flex;gap:8px">
          <button class="action-btn action-btn-edit" onclick='openProductModal(${JSON.stringify(p.id)})'>Edit</button>
          <button class="action-btn action-btn-del" onclick='deleteProduct(${JSON.stringify(p.id)})'>Delete</button>
        </div></td>
      </tr>`
      )
      .join('')}</tbody>`;
}

function searchProducts(v) {
  renderProductsTable(v);
}

async function deleteProduct(id) {
  if (!confirm('Delete this product?')) return;
  const r = await TrumpApi.adminDeleteProduct(id);
  if (!r.ok) {
    showToast('Delete failed');
    return;
  }
  renderProductsTable();
  showToast('Product deleted');
}

function onAdminSizesBlur() {
  renderProductPerSizeInputs(window.__adminProdModalRef);
}

function capturePerSizeDraftFromDom() {
  const stocks = {};
  const specs = {};
  document.querySelectorAll('[data-ps-idx]').forEach((row) => {
    const idx = row.getAttribute('data-ps-idx');
    const sz = row.getAttribute('data-ps-size');
    if (idx == null || !sz) return;
    const q = document.getElementById(`psq-${idx}`);
    const minH = document.getElementById(`psminh-${idx}`);
    const maxH = document.getElementById(`psmaxh-${idx}`);
    const minW = document.getElementById(`psminw-${idx}`);
    const maxW = document.getElementById(`psmaxw-${idx}`);
    if (q) stocks[sz] = Number(q.value) || 0;
    specs[sz] = {
      min_height: minH && minH.value.trim() !== '' ? Number(minH.value) : null,
      max_height: maxH && maxH.value.trim() !== '' ? Number(maxH.value) : null,
      min_weight: minW && minW.value.trim() !== '' ? Number(minW.value) : null,
      max_weight: maxW && maxW.value.trim() !== '' ? Number(maxW.value) : null,
    };
  });
  return { stocks, specs };
}

function renderProductPerSizeInputs(p) {
  const mount = document.getElementById('pPerSizeMount');
  if (!mount) return;
  const draft = capturePerSizeDraftFromDom();
  const rawSizes = document.getElementById('pSizes')?.value || '';
  const sizes = rawSizes.split(',').map((s) => s.trim()).filter(Boolean);
  const baseStocks = { ...((p && p.sizeStocks) || {}), ...draft.stocks };
  const baseSpecs = { ...((p && p.sizeSpecs) || {}), ...draft.specs };
  if (!sizes.length) {
    mount.innerHTML =
      '<label class="form-label">Per-size stock &amp; size fitting guide</label><p style="font-size:11px;color:var(--gray-500);line-height:1.5">Add sizes above, then tab out to set stock and size guides (height in cm, weight in kg) per size.</p>';
    return;
  }
  mount.innerHTML = `<label class="form-label">Per-size stock &amp; size fitting guide</label>
    <div class="admin-per-size-wrap">${sizes
      .map((s, i) => {
        const st = baseStocks[s] != null && baseStocks[s] !== '' ? Number(baseStocks[s]) : '';
        const sp = baseSpecs[s] || {};
        const minH = sp.min_height != null ? sp.min_height : '';
        const maxH = sp.max_height != null ? sp.max_height : '';
        const minW = sp.min_weight != null ? sp.min_weight : '';
        const maxW = sp.max_weight != null ? sp.max_weight : '';
        return `<div class="admin-per-size-row" data-ps-idx="${i}" data-ps-size="${escapeHtml(s)}">
          <div class="admin-per-size-label">${escapeHtml(s)}</div>
          <div class="admin-per-size-fields" style="display:grid;grid-template-columns:repeat(5,1fr);gap:8px;width:100%">
            <div class="form-field" style="min-width:0;margin:0"><label class="form-label" style="font-size:9px">Stock</label><input class="form-input" id="psq-${i}" type="number" min="0" step="1" value="${st === '' ? '' : escapeHtml(String(st))}" placeholder="Qty" /></div>
            <div class="form-field" style="min-width:0;margin:0"><label class="form-label" style="font-size:9px">Min H (cm)</label><input class="form-input" id="psminh-${i}" type="number" value="${minH}" placeholder="cm" /></div>
            <div class="form-field" style="min-width:0;margin:0"><label class="form-label" style="font-size:9px">Max H (cm)</label><input class="form-input" id="psmaxh-${i}" type="number" value="${maxH}" placeholder="cm" /></div>
            <div class="form-field" style="min-width:0;margin:0"><label class="form-label" style="font-size:9px">Min W (kg)</label><input class="form-input" id="psminw-${i}" type="number" value="${minW}" placeholder="kg" /></div>
            <div class="form-field" style="min-width:0;margin:0"><label class="form-label" style="font-size:9px">Max W (kg)</label><input class="form-input" id="psmaxw-${i}" type="number" value="${maxW}" placeholder="kg" /></div>
          </div>
        </div>`;
      })
      .join('')}</div>`;
}

async function adminUniqueProductSlug(base, excludeId) {
  let s = slugifyProductName(base) || 'product';
  const all = await TrumpApi.fetchProducts();
  const taken = (cand) =>
    all.some((pr) => {
      if (String(pr.slug || '').toLowerCase() !== String(cand).toLowerCase()) return false;
      if (!excludeId) return true;
      return String(pr.id) !== String(excludeId);
    });
  let cand = s;
  let n = 0;
  while (taken(cand)) {
    n += 1;
    cand = `${s}-${n}`;
  }
  return cand;
}

async function openProductModal(id) {
  editingProductId = id || null;
  const [products, categories] = await Promise.all([TrumpApi.fetchProducts(), TrumpApi.fetchCategories()]);
  const p = id ? products.find((x) => String(x.id) === String(id)) : null;
  productImages = p ? [...(p.images || [p.image].filter(Boolean))] : [];

  document.getElementById('modalTitle').textContent = p ? 'Edit Product' : 'Add Product';
  document.getElementById('modalBody').innerHTML = `
    <div class="admin-form">
      <div class="form-field full">
        <label class="form-label">Product Name</label>
        <input class="form-input" id="pName" value="${escapeHtml(p?.name || '')}" placeholder="Product name" />
      </div>
      <div class="form-field full">
        <label class="form-label">URL slug (clean link; auto-filled from name if empty)</label>
        <input class="form-input" id="pSlug" value="${escapeHtml(p?.slug || '')}" placeholder="e.g. silk-evening-dress" />
      </div>
      <div class="form-field">
        <label class="form-label">Price (EGP)</label>
        <input class="form-input" id="pPrice" type="number" value="${p?.price ?? ''}" placeholder="0" />
      </div>
      <div class="form-field">
        <label class="form-label">Old price (EGP, optional for sale)</label>
        <input class="form-input" id="pOldPrice" type="number" value="${p?.comparePrice ?? ''}" placeholder="Leave empty if no sale" />
      </div>
      <div class="form-field">
        <label class="form-label">Cost (EGP)</label>
        <input class="form-input" id="pCost" type="number" step="0.01" value="${p != null && p.cost != null ? Number(p.cost) : 0}" placeholder="0" />
      </div>
      <div class="form-field">
        <label class="form-label">Visibility</label>
        <select class="form-select" id="pVis">
          <option value="public" ${p?.visibility !== 'private' ? 'selected' : ''}>Public (storefront)</option>
          <option value="private" ${p?.visibility === 'private' ? 'selected' : ''}>Private (admin only)</option>
        </select>
      </div>
      <div class="form-field full">
        <label class="form-label">Categories</label>
        <div style="display:flex;gap:16px;flex-wrap:wrap;padding:8px 0;">
          ${categories.map(c => {
    const isSel = p && p.category && p.category.split(',').map(s => s.trim()).includes(String(c.id));
    return `<label style="display:flex;align-items:center;gap:6px;cursor:pointer;color:var(--white);font-size:14px;">
                      <input type="checkbox" name="pCat" value="${escapeHtml(c.id)}" ${isSel ? 'checked' : ''} />
                      ${escapeHtml(c.name)}
                    </label>`;
  }).join('')}
        </div>
      </div>
      <div class="form-field">
        <label class="form-label">Badge (optional)</label>
        <input class="form-input" id="pBadge" value="${escapeHtml(p?.badge || '')}" placeholder="New, Sale, etc." />
      </div>
      <div class="form-field full">
        <label class="form-label">Sizes (comma separated)</label>
        <input class="form-input" id="pSizes" value="${escapeHtml(p?.sizes?.join(', ') || '')}" placeholder="XS, S, M, L, XL" onblur="onAdminSizesBlur()" />
      </div>
      <div class="form-field full">
        <label class="form-label">Description</label>
        <textarea class="form-textarea" id="pDesc" placeholder="Product description...">${escapeHtml(p?.description || '')}</textarea>
      </div>
      <div class="form-field full" id="pPerSizeMount"></div>
      <div class="form-field full">
        <label class="form-label">Product Images (URLs, one per line or comma-separated)</label>
        <textarea class="form-textarea" id="pImagesInput" placeholder="https://..." onchange="updateImagePreviews()">${productImages.join('\n')}</textarea>
        <button type="button" class="btn btn-outline" onclick="updateImagePreviews()" style="margin-top:8px;padding:8px 16px;font-size:10px">Preview Images</button>
      </div>
      <div class="form-field full">
        <label class="form-label">Upload photos (browser converts to JPEG, max width ~1400px)</label>
        <input type="file" class="form-input" id="pImageFiles" accept="image/*" multiple onchange="handleProductImageFiles(event)" />
        <p style="font-size:11px;color:var(--gray-500);margin-top:6px;line-height:1.5">Uses Supabase Storage bucket <code>product-images</code> (run project SQL). If upload fails, paste image URLs above.</p>
      </div>
      <div class="images-preview" id="imagesPreview"></div>
    </div>
    <div class="form-actions">
      <button class="btn btn-gold" onclick="saveProduct()">Save Product</button>
      <button class="btn btn-outline" onclick="closeModal()">Cancel</button>
    </div>`;

  document.getElementById('modalOverlay').classList.add('open');
  if (productImages.length) updateImagePreviews();
  window.__adminProdModalRef = p;
  renderProductPerSizeInputs(p);
}

async function compressImageFileToJpeg(file, maxW = 1400, quality = 0.85) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      let w = img.naturalWidth;
      let h = img.naturalHeight;
      if (w > maxW) {
        h = Math.round((h * maxW) / w);
        w = maxW;
      }
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);
      c.toBlob((b) => (b ? resolve(b) : reject(new Error('encode'))), 'image/jpeg', quality);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('load'));
    };
    img.src = url;
  });
}

async function handleProductImageFiles(ev) {
  const input = ev.target;
  const files = input.files;
  if (!files || !files.length) return;
  const ta = document.getElementById('pImagesInput');
  const existing = (ta?.value || '')
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean);
  for (let i = 0; i < files.length; i++) {
    try {
      const blob = await compressImageFileToJpeg(files[i]);
      const r = await TrumpApi.uploadProductImageBlob(blob, 'image/jpeg');
      if (r.ok) existing.push(r.url);
      else showToast(String(r.error || 'Upload failed'));
    } catch {
      showToast('Could not process an image');
    }
  }
  if (ta) ta.value = existing.join('\n');
  updateImagePreviews();
  input.value = '';
  showToast('Images ready — save product to keep');
}

function updateImagePreviews() {
  const raw = document.getElementById('pImagesInput')?.value || '';
  productImages = raw.split(/[\n,]/).map((s) => s.trim()).filter(Boolean);
  const preview = document.getElementById('imagesPreview');
  if (!preview) return;
  preview.innerHTML = productImages
    .map(
      (url, i) => `
    <div class="img-preview-item">
      <img src="${escapeHtml(url)}" onerror="this.style.opacity=.3" / loading="lazy">
      <button class="img-remove" onclick="removeImagePreview(${i})">×</button>
    </div>`
    )
    .join('');
}

function removeImagePreview(idx) {
  productImages.splice(idx, 1);
  document.getElementById('pImagesInput').value = productImages.join('\n');
  updateImagePreviews();
}

async function saveProduct() {
  const raw = document.getElementById('pImagesInput')?.value || '';
  const imgs = raw.split(/[\n,]/).map((s) => s.trim()).filter(Boolean);
  const sizes = document
    .getElementById('pSizes')
    .value.split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const sizeStocks = {};
  const sizeSpecs = {};
  sizes.forEach((sz, i) => {
    const q = document.getElementById(`psq-${i}`);
    const minH = document.getElementById(`psminh-${i}`);
    const maxH = document.getElementById(`psmaxh-${i}`);
    const minW = document.getElementById(`psminw-${i}`);
    const maxW = document.getElementById(`psmaxw-${i}`);
    if (q && q.value.trim() !== '') sizeStocks[sz] = Math.max(0, Math.floor(Number(q.value) || 0));

    sizeSpecs[sz] = {
      min_height: minH && minH.value.trim() !== '' ? Number(minH.value) : null,
      max_height: maxH && maxH.value.trim() !== '' ? Number(maxH.value) : null,
      min_weight: minW && minW.value.trim() !== '' ? Number(minW.value) : null,
      max_weight: maxW && maxW.value.trim() !== '' ? Number(maxW.value) : null,
    };
  });
  const oldPriceRaw = Number(document.getElementById('pOldPrice')?.value);
  const livePrice = Number(document.getElementById('pPrice').value);
  if (Number.isFinite(oldPriceRaw) && oldPriceRaw > livePrice) {
    sizeSpecs.__meta = { ...(sizeSpecs.__meta || {}), compare_price: oldPriceRaw };
  } else if (sizeSpecs.__meta) {
    delete sizeSpecs.__meta.compare_price;
    if (!Object.keys(sizeSpecs.__meta).length) delete sizeSpecs.__meta;
  }
  const slugInput = document.getElementById('pSlug')?.value.trim() || '';
  const slugFinal = await adminUniqueProductSlug(slugInput || document.getElementById('pName').value || 'item', editingProductId);
  let totalStock = 0;
  Object.values(sizeStocks).forEach(q => totalStock += q);

  const data = {
    id: editingProductId,
    name: document.getElementById('pName').value,
    slug: slugFinal,
    price: Number(document.getElementById('pPrice').value),
    stock: totalStock,
    cost: Number(document.getElementById('pCost')?.value) || 0,
    visibility: document.getElementById('pVis')?.value === 'private' ? 'private' : 'public',
    category: Array.from(document.querySelectorAll('input[name="pCat"]:checked')).map(cb => cb.value).join(', '),
    badge: document.getElementById('pBadge').value || null,
    description: document.getElementById('pDesc').value,
    sizes,
    sizeStocks,
    sizeSpecs,
    images: imgs,
    image: imgs[0] || '',
  };
  const r = await TrumpApi.adminSaveProduct(data, imgs);
  if (!r.ok) {
    showToast('Save failed');
    return;
  }
  closeModal();
  renderProductsTable();
  showToast(editingProductId ? 'Product updated' : 'Product added');
}

async function renderOrdersTable(filter, tabEl) {
  if (tabEl) {
    document.querySelectorAll('.admin-tab').forEach((t) => t.classList.remove('active'));
    tabEl.classList.add('active');
  }
  let orders = await TrumpApi.fetchOrders();
  if (filter !== 'all') orders = orders.filter((o) => o.status === filter);
  _adminOrdersCache = orders;
  const users = await TrumpApi.fetchUsers();
  document.getElementById('ordersTable').innerHTML = `
    <thead><tr><th></th><th>Order ID</th><th>Date</th><th>Customer</th><th>Total</th><th>Method</th><th>Proof</th><th>Fulfillment</th><th>Payment</th><th>Actions</th></tr></thead>
    <tbody>${orders
      .map((o) => {
        const u = users.find((x) => String(x.id) === String(o.userId || o.user_id));
        const oid = JSON.stringify(o.id);
        // Extract name/phone from address field
        let customerName = u?.name || '—';
        let customerPhone = '';
        if (o.address) {
          const nm = o.address.match(/Username:\s*([^|]+)/);
          const ph = o.address.match(/Phone:\s*([^|]+)/);
          if (nm) customerName = nm[1].trim();
          if (ph) customerPhone = ph[1].trim();
        }
        // Payment proof thumbnail
        const hasProof = o.payment_proof_url && String(o.payment_proof_url).toLowerCase() !== 'null' && String(o.payment_proof_url).toLowerCase() !== 'undefined';
        const proofThumb = hasProof
          ? `<img src="${escapeHtml(o.payment_proof_url)}" class="order-proof-thumb" onclick="openProofZoom('${escapeHtml(o.payment_proof_url)}')" title="Click to zoom" />`
          : '<span style="color:var(--gray-500);font-size:10px">—</span>';
        return `<tr onclick="location.href='admin-order.html?id=${encodeURIComponent(o.id)}'" style="cursor:pointer">
        <td><a href="admin-order.html?id=${encodeURIComponent(o.id)}" class="order-detail-icon" onclick="event.stopPropagation()" title="View order details" aria-label="View order">◇</a></td>
        <td style="font-weight:600;color:var(--gold);font-family:monospace;font-size:12px;letter-spacing:.05em">${escapeHtml(o.id)}</td>
        <td style="font-size:12px;color:var(--gray-600)">${formatDate(o.date || o.created_at)}</td>
        <td>
          <div style="display:flex;flex-direction:column;gap:2px">
            <span style="font-weight:500;color:var(--white);font-size:13px">${escapeHtml(customerName)}</span>
            ${customerPhone ? `<span style="font-size:11px;color:var(--gray-500)">${escapeHtml(customerPhone)}</span>` : ''}
          </div>
        </td>
        <td style="font-family:var(--font-serif);color:var(--white);font-size:15px">${formatPrice(o.total)}</td>
        <td>${paymentMethodPill(o.payment_method)}</td>
        <td class="order-proof-cell" onclick="event.stopPropagation()">${proofThumb}</td>
        <td onclick="event.stopPropagation()">
          <select class="status-select" style="font-size:10px" onchange='updateOrderRow(${oid},"status",this.value)'>
            ${['Pending', 'Processing', 'Shipped', 'Delivered', 'Returned']
            .map((s) => `<option ${o.status === s ? 'selected' : ''}>${s}</option>`)
            .join('')}
          </select>
        </td>
        <td onclick="event.stopPropagation()">
          <div style="display:flex;flex-direction:column;gap:8px;align-items:flex-start">
            ${paymentBadge(o.payment_status)}
            <select class="status-select" style="font-size:10px" onchange='updateOrderRow(${oid},"payment_status",this.value)'>
              ${['Pending', 'Paid', 'Failed', 'Refunded']
            .map((s) => `<option ${(o.payment_status || 'Pending') === s ? 'selected' : ''}>${s}</option>`)
            .join('')}
            </select>
          </div>
        </td>
        <td onclick="event.stopPropagation()">
          <div style="display:flex;flex-direction:column;gap:6px">
            <a href="admin-order.html?id=${encodeURIComponent(o.id)}" class="action-btn action-btn-edit" style="text-decoration:none;display:inline-block;text-align:center">View</a>
            <button class="action-btn action-btn-edit" onclick='printOrder(${oid})'>Print</button>
            <button class="action-btn action-btn-del" onclick='deleteOrder(${oid}, event)'>Delete</button>
          </div>
        </td>
      </tr>`;
      })
      .join('')}</tbody>`;
}

function openProofZoom(url) {
  const old = document.getElementById('proofZoomOverlay');
  if (old) old.remove();
  const div = document.createElement('div');
  div.id = 'proofZoomOverlay';
  div.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.92);z-index:9999;display:flex;align-items:center;justify-content:center;cursor:zoom-out;backdrop-filter:blur(8px)';
  div.innerHTML = `
    <div style="position:relative;max-width:90vw;max-height:90vh">
      <img src="${escapeHtml(url)}" style="max-width:90vw;max-height:85vh;object-fit:contain;border:1px solid rgba(255,255,255,.3);box-shadow:0 0 80px rgba(0,0,0,.9)" />
      <button onclick="document.getElementById('proofZoomOverlay').remove()" style="position:absolute;top:-16px;right:-16px;width:36px;height:36px;background:var(--gold);border:none;color:#000;font-size:18px;cursor:pointer;border-radius:50%;font-weight:bold;line-height:1">✕</button>
      <a href="${escapeHtml(url)}" target="_blank" style="position:absolute;bottom:-40px;left:50%;transform:translateX(-50%);color:var(--gold);font-size:11px;letter-spacing:.15em;text-transform:uppercase;text-decoration:none">Open full size ↗</a>
    </div>`;
  div.onclick = (e) => { if (e.target === div) div.remove(); };
  document.body.appendChild(div);
}

function filterAdminOrders(val, btn) {
  renderOrdersTable(val, btn);
}

function searchAdminOrders(val) {
  const v = (val || '').toLowerCase().trim();
  const tbody = document.querySelector('#ordersTable tbody');
  if (!tbody) return;
  tbody.querySelectorAll('tr').forEach(tr => {
    const text = tr.textContent.toLowerCase();
    tr.style.display = text.includes(v) ? '' : 'none';
  });
}

async function deleteOrder(id, ev) {
  if (ev) ev.stopPropagation();
  if (!confirm('Are you sure you want to permanently delete this order?')) return;
  const { ok, error } = await TrumpApi.adminDeleteOrder(id);
  if (!ok) {
    showToast(error || 'Delete failed');
    return;
  }
  showToast('Order deleted');
  renderOrdersTable('all'); // Refresh current view
}

async function updateOrderRow(id, field, value) {
  const r = field === 'status'
    ? await TrumpApi.updateOrderStatus(id, value)
    : await TrumpApi.updateOrderPayment(id, value, null);
  if (!r?.ok) {
    showToast(r?.error?.message || r?.error || 'Update failed');
    return;
  }
  showToast('Order updated');
}

async function renderUsersTable() {
  const users = await TrumpApi.fetchUsers();
  const orders = await TrumpApi.fetchOrders();
  document.getElementById('usersTable').innerHTML = `
    <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Orders</th><th>Status</th><th>Actions</th></tr></thead>
    <tbody>${users
      .map(
        (u) => `
      <tr>
        <td style="font-weight:500;color:var(--white)">${escapeHtml(u.name)}</td>
        <td style="color:var(--gray-500)">${escapeHtml(u.email)}</td>
        <td><span class="badge ${u.role === 'admin' ? 'badge-yellow' : 'badge-gray'}">${escapeHtml(u.role)}</span></td>
        <td>${orders.filter((o) => String(o.userId || o.user_id) === String(u.id)).length}</td>
        <td><span class="badge ${u.status === 'active' ? 'badge-green' : 'badge-red'}">${escapeHtml(u.status)}</span></td>
        <td><div style="display:flex;gap:6px">
          <button class="action-btn action-btn-edit" onclick='toggleUserRole(${JSON.stringify(u.id)})'>${u.role === 'admin' ? '→ Customer' : '→ Admin'}</button>
          <button class="action-btn action-btn-del" disabled title="Manage blocks in Supabase Auth">Block</button>
        </div></td>
      </tr>`
      )
      .join('')}</tbody>`;
}

async function toggleUserRole(id) {
  const users = await TrumpApi.fetchUsers();
  const u = users.find((x) => String(x.id) === String(id));
  if (!u) return;
  const next = u.role === 'admin' ? 'customer' : 'admin';
  const r = await TrumpApi.adminSetUserRole(id, next);
  if (!r?.ok) {
    showToast(r?.error?.message || r?.error || 'Role update failed');
    return;
  }
  renderUsersTable();
  showToast('Role updated');
}

async function renderCouponsTable() {
  const coupons = await TrumpApi.fetchCoupons();
  document.getElementById('couponsTable').innerHTML = `
    <thead><tr><th>Code</th><th>Type</th><th>Value</th><th>Expiry</th><th>Usage</th><th>Product</th><th>Actions</th></tr></thead>
    <tbody>${coupons
      .map(
        (c) => `
      <tr>
        <td style="font-weight:600;letter-spacing:.1em;color:var(--gold)">${escapeHtml(c.code)}</td>
        <td><span class="badge badge-gray">${escapeHtml(c.type)}</span></td>
        <td style="color:var(--white)">${c.type === 'percent' ? c.value + '%' : 'EGP ' + c.value}</td>
        <td>${formatDate(c.expiry)}</td>
        <td>${c.uses}/${c.maxUses || c.max_uses}</td>
        <td style="font-size:11px;color:#aaa">${c.product_id ? 'Required' : 'Any'}</td>
        <td><button class="action-btn action-btn-del" onclick='deleteCoupon(${JSON.stringify(c.id)})'>Delete</button></td>
      </tr>`
      )
      .join('')}</tbody>`;
}

async function deleteCoupon(remoteId) {
  if (!remoteId) return;
  const r = await TrumpApi.adminDeleteCoupon(remoteId);
  if (!r?.ok) {
    showToast(r?.error?.message || r?.error || 'Delete failed');
    return;
  }
  renderCouponsTable();
  showToast('Coupon deleted');
}

async function openCouponModal() {
  const products = await TrumpApi.fetchProducts();
  document.getElementById('modalTitle').textContent = 'Create Coupon';
  document.getElementById('modalBody').innerHTML = `
    <div class="admin-form">
      <div class="form-field"><label class="form-label">Coupon Code</label><input class="form-input" id="cCode" placeholder="SUMMER20" style="text-transform:uppercase" /></div>
      <div class="form-field"><label class="form-label">Type</label><select class="form-select" id="cType"><option value="percent">Percentage</option><option value="fixed">Fixed Amount</option></select></div>
      <div class="form-field"><label class="form-label">Value</label><input class="form-input" id="cVal" type="number" placeholder="20" /></div>
      <div class="form-field"><label class="form-label">Max Uses</label><input class="form-input" id="cMax" type="number" placeholder="100" /></div>
      <div class="form-field full"><label class="form-label">Expiry Date</label><input class="form-input" id="cExpiry" type="date" /></div>
      <div class="form-field full"><label class="form-label">Required Product</label>
        <select class="form-select" id="cProd">
          <option value="">-- Any Product (Global) --</option>
          ${products.map(p => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`).join('')}
        </select>
      </div>
    </div>
    <div class="form-actions">
      <button class="btn btn-gold" onclick="saveCoupon()">Create Coupon</button>
      <button class="btn btn-outline" onclick="closeModal()">Cancel</button>
    </div>`;
  document.getElementById('modalOverlay').classList.add('open');
}

async function saveCoupon() {
  const row = {
    code: document.getElementById('cCode').value.toUpperCase(),
    type: document.getElementById('cType').value,
    value: Number(document.getElementById('cVal').value),
    expiry: document.getElementById('cExpiry').value,
    uses: 0,
    maxUses: Number(document.getElementById('cMax').value),
    product_id: document.getElementById('cProd').value || null,
  };
  const r = await TrumpApi.adminSaveCoupon(row);
  if (!r?.ok) {
    showToast(r?.error?.message || r?.error || 'Save failed');
    return;
  }
  closeModal();
  renderCouponsTable();
  showToast('Coupon created');
}

async function initAccounting() {
  const orders = await TrumpApi.fetchOrders();
  const expenses = await TrumpApi.fetchExpenses();
  const revenue = orders.reduce((s, o) => s + (o.total || 0), 0);
  const totalExp = expenses.reduce((s, e) => s + e.amount, 0);
  document.getElementById('accountingStats').innerHTML = `
    <div class="stat-card"><div class="stat-card-label">Total Revenue</div><div class="stat-card-value">${formatPrice(revenue)}</div></div>
    <div class="stat-card"><div class="stat-card-label">Total Expenses</div><div class="stat-card-value" style="color:#E05C6A">${formatPrice(totalExp)}</div></div>
    <div class="stat-card"><div class="stat-card-label">Net Profit</div><div class="stat-card-value" style="color:var(--gold)">${formatPrice(revenue - totalExp)}</div></div>`;
  const { labels, vals } = revenueByMonth(orders);
  const maxV = Math.max(...vals, 1);
  document.getElementById('revenueChart2').innerHTML = `<div class="chart-bars">${labels
    .map(
      (m, i) => `<div class="chart-bar-wrap"><div class="chart-bar-val">${vals[i] >= 1000 ? (vals[i] / 1000).toFixed(1) + 'K' : Math.round(vals[i])}</div><div class="chart-bar" style="height:${(vals[i] / maxV) * 100}%"></div><div class="chart-bar-label">${m}</div></div>`
    )
    .join('')}</div>`;
  const cats = {};
  expenses.forEach((e) => {
    cats[e.category] = (cats[e.category] || 0) + e.amount;
  });
  const catMax = Math.max(...Object.values(cats), 1);
  document.getElementById('expenseChart').innerHTML = `<div class="chart-bars">${Object.entries(cats)
    .map(
      ([c, v]) =>
        `<div class="chart-bar-wrap"><div class="chart-bar-val" style="font-size:10px">${formatPrice(v)}</div><div class="chart-bar" style="height:${(v / catMax) * 100}%;background:#E05C6A"></div><div class="chart-bar-label">${escapeHtml(c)}</div></div>`
    )
    .join('')}</div>`;
  document.getElementById('expensesTable').innerHTML = `<thead><tr><th>Category</th><th>Description</th><th>Amount</th><th>Date</th><th></th></tr></thead><tbody>${expenses
    .map(
      (e) =>
        `<tr><td><span class="badge badge-gray">${escapeHtml(e.category)}</span></td><td style="color:var(--white)">${escapeHtml(e.label)}</td><td style="color:#E05C6A">${formatPrice(e.amount)}</td><td>${formatDate(e.date)}</td><td><button class="action-btn action-btn-del" onclick='deleteExpense(${JSON.stringify(e.id)})'>×</button></td></tr>`
    )
    .join('')}</tbody>`;
}

async function deleteExpense(id) {
  if (!id) return;
  const r = await TrumpApi.adminDeleteExpense(id);
  if (!r?.ok) {
    showToast(r?.error?.message || r?.error || 'Delete failed');
    return;
  }
  initAccounting();
  showToast('Expense deleted');
}

function openExpenseModal() {
  document.getElementById('modalTitle').textContent = 'Add Expense';
  document.getElementById('modalBody').innerHTML = `
    <div class="admin-form">
      <div class="form-field"><label class="form-label">Category</label><select class="form-select" id="ecat"><option>ads</option><option>production</option><option>shipping</option><option>other</option></select></div>
      <div class="form-field"><label class="form-label">Amount (EGP)</label><input class="form-input" id="eamt" type="number" placeholder="0" /></div>
      <div class="form-field full"><label class="form-label">Description</label><input class="form-input" id="elbl" placeholder="Expense description" /></div>
      <div class="form-field full"><label class="form-label">Date</label><input class="form-input" id="edate" type="date" value="${new Date().toISOString().split('T')[0]}" /></div>
    </div>
    <div class="form-actions">
      <button class="btn btn-gold" onclick="saveExpense()">Add Expense</button>
      <button class="btn btn-outline" onclick="closeModal()">Cancel</button>
    </div>`;
  document.getElementById('modalOverlay').classList.add('open');
}

async function saveExpense() {
  const row = {
    category: document.getElementById('ecat').value,
    label: document.getElementById('elbl').value,
    amount: Number(document.getElementById('eamt').value),
    date: document.getElementById('edate').value,
  };
  const r = await TrumpApi.adminSaveExpense(row);
  if (!r?.ok) {
    showToast(r?.error?.message || r?.error || 'Save failed');
    return;
  }
  closeModal();
  initAccounting();
  showToast('Expense added');
}

async function renderAnnouncementsAdmin() {
  const rows = await TrumpApi.fetchAnnouncementsAdmin();
  const el = document.getElementById('announcementsAdminTable');
  if (!el) return;
  el.innerHTML = `<table><thead><tr><th>Order</th><th>Message</th><th>Link</th><th>Active</th><th></th></tr></thead><tbody>${rows
    .map(
      (r) => `<tr>
    <td>${r.sort_order}</td>
    <td>${escapeHtml(r.message)}</td>
    <td style="font-size:11px">${escapeHtml(r.link_url || '')}</td>
    <td>${r.is_active ? 'yes' : 'no'}</td>
    <td><button class="action-btn action-btn-edit" onclick='openAnnouncementModal(${JSON.stringify(r.id)})'>Edit</button>
    <button class="action-btn action-btn-del" onclick='deleteAnnouncementRow(${JSON.stringify(r.id)})'>Del</button></td>
  </tr>`
    )
    .join('')}</tbody></table>`;
}

async function openAnnouncementModal(id) {
  const rows = await TrumpApi.fetchAnnouncementsAdmin();
  const r = id ? rows.find((x) => String(x.id) === String(id)) : null;
  document.getElementById('modalTitle').textContent = r ? 'Edit announcement' : 'Add announcement';
  document.getElementById('modalBody').innerHTML = `
    <div class="admin-form">
      <div class="form-field full"><label class="form-label">Message</label><textarea class="form-textarea" id="anMsg">${escapeHtml(r?.message || '')}</textarea></div>
      <div class="form-field full"><label class="form-label">Link URL (optional)</label><input class="form-input" id="anLink" value="${escapeHtml(r?.link_url || '')}" /></div>
      <div class="form-field"><label class="form-label">Sort order</label><input class="form-input" id="anSort" type="number" value="${r?.sort_order ?? 0}" /></div>
      <div class="form-field"><label class="form-label">Active</label><select class="form-select" id="anActive"><option value="true" ${r?.is_active !== false ? 'selected' : ''}>Yes</option><option value="false" ${r?.is_active === false ? 'selected' : ''}>No</option></select></div>
    </div>
    <div class="form-actions">
      <button class="btn btn-gold" onclick="saveAnnouncementFromModal(${r ? JSON.stringify(r.id) : 'null'})">Save</button>
      <button class="btn btn-outline" onclick="closeModal()">Cancel</button>
    </div>`;
  document.getElementById('modalOverlay').classList.add('open');
}

async function saveAnnouncementFromModal(existingId) {
  const row = {
    id: existingId && existingId !== 'null' ? existingId : undefined,
    message: document.getElementById('anMsg').value.trim(),
    link_url: document.getElementById('anLink').value.trim() || null,
    sort_order: Number(document.getElementById('anSort').value) || 0,
    is_active: document.getElementById('anActive').value === 'true',
  };
  const r = await TrumpApi.adminUpsertAnnouncement(row);
  if (!r.ok) {
    showToast('Save failed');
    return;
  }
  closeModal();
  await renderAnnouncementsAdmin();
  showToast('Saved');
}

async function deleteAnnouncementRow(id) {
  if (!confirm('Delete?')) return;
  await TrumpApi.adminDeleteAnnouncement(id);
  await renderAnnouncementsAdmin();
}

async function renderNavAdmin() {
  const rows = await TrumpApi.fetchNavigationLinks();
  const el = document.getElementById('navLinksAdminTable');
  if (!el) return;
  el.innerHTML = `<table><thead><tr><th>Zone</th><th>Label</th><th>Href</th><th>Sort</th><th></th></tr></thead><tbody>${rows
    .map(
      (r) => `<tr>
    <td>${escapeHtml(r.zone)}</td>
    <td>${escapeHtml(r.label)}</td>
    <td style="font-size:11px">${escapeHtml(r.href)}</td>
    <td>${r.sort_order}</td>
    <td><button class="action-btn action-btn-edit" onclick='openNavModal(${JSON.stringify(r.id)})'>Edit</button>
    <button class="action-btn action-btn-del" onclick='deleteNavRow(${JSON.stringify(r.id)})'>Del</button></td>
  </tr>`
    )
    .join('')}</tbody></table>`;
}

async function openNavModal(id) {
  const rows = await TrumpApi.fetchNavigationLinks();
  const r = id ? rows.find((x) => String(x.id) === String(id)) : null;
  document.getElementById('modalTitle').textContent = r ? 'Edit nav link' : 'Add nav link';
  document.getElementById('modalBody').innerHTML = `
    <div class="admin-form">
      <div class="form-field"><label class="form-label">Zone</label><input class="form-input" id="nvZone" value="${escapeHtml(r?.zone || 'primary_nav')}" placeholder="primary_nav, footer_shop, ..." /></div>
      <div class="form-field"><label class="form-label">Label</label><input class="form-input" id="nvLabel" value="${escapeHtml(r?.label || '')}" /></div>
      <div class="form-field full"><label class="form-label">Href</label><input class="form-input" id="nvHref" value="${escapeHtml(r?.href || '')}" /></div>
      <div class="form-field"><label class="form-label">Sort</label><input class="form-input" id="nvSort" type="number" value="${r?.sort_order ?? 0}" /></div>
    </div>
    <div class="form-actions">
      <button class="btn btn-gold" onclick="saveNavModal(${r ? JSON.stringify(r.id) : 'null'})">Save</button>
      <button class="btn btn-outline" onclick="closeModal()">Cancel</button>
    </div>`;
  document.getElementById('modalOverlay').classList.add('open');
}

async function saveNavModal(existingId) {
  const row = {
    id: existingId && existingId !== 'null' ? existingId : undefined,
    zone: document.getElementById('nvZone').value.trim(),
    label: document.getElementById('nvLabel').value.trim(),
    href: document.getElementById('nvHref').value.trim(),
    sort_order: Number(document.getElementById('nvSort').value) || 0,
  };
  const r = await TrumpApi.adminUpsertNavigationLink(row);
  if (!r.ok) {
    showToast('Save failed');
    return;
  }
  closeModal();
  await renderNavAdmin();
  showToast('Saved');
}

async function deleteNavRow(id) {
  if (!confirm('Delete?')) return;
  await TrumpApi.adminDeleteNavigationLink(id);
  await renderNavAdmin();
}

async function renderCategoriesAdmin() {
  const cats = await TrumpApi.fetchCategories();
  const el = document.getElementById('categoriesAdminTable');
  if (!el) return;
  el.innerHTML = `<table><thead><tr><th>ID</th><th>Name</th><th>Visibility</th><th>Sort</th><th>Image</th><th></th></tr></thead><tbody>${cats
    .map(
      (c) => `<tr>
    <td>${escapeHtml(c.id)}</td>
    <td>${escapeHtml(c.name)}</td>
    <td><span class="badge ${c.visibility === 'private' ? 'badge-yellow' : 'badge-green'}">${escapeHtml(c.visibility === 'private' ? 'Private' : 'Public')}</span></td>
    <td>${c.sort_order}</td>
    <td style="font-size:10px;max-width:180px;overflow:hidden">${escapeHtml(c.image_url || '')}</td>
    <td><button class="action-btn action-btn-edit" onclick='openCategoryModal(${JSON.stringify(c.id)})'>Edit</button></td>
  </tr>`
    )
    .join('')}</tbody></table>`;
}

async function openCategoryModal(cid) {
  const cats = await TrumpApi.fetchCategories();
  const c = cid ? cats.find((x) => String(x.id) === String(cid)) : null;
  document.getElementById('modalTitle').textContent = c ? 'Edit category' : 'Add category';
  document.getElementById('modalBody').innerHTML = `
    <div class="admin-form">
      <div class="form-field"><label class="form-label">ID (slug)</label><input class="form-input" id="catId" value="${escapeHtml(c?.id || '')}" ${c ? 'readonly' : ''} /></div>
      <div class="form-field"><label class="form-label">Name</label><input class="form-input" id="catName" value="${escapeHtml(c?.name || '')}" /></div>
      <div class="form-field"><label class="form-label">Sort</label><input class="form-input" id="catSort" type="number" value="${c?.sort_order ?? 0}" /></div>
      <div class="form-field full"><label class="form-label">Image URL</label><input class="form-input" id="catImg" value="${escapeHtml(c?.image_url || '')}" /></div>
      <div class="form-field full">
        <label class="form-label">Upload category image</label>
        <input class="form-input" type="file" id="catImgFile" accept="image/*" onchange="handleCategoryImageUpload(event)" />
        <p style="font-size:11px;color:var(--gray-500);margin-top:6px;line-height:1.5">Upload image then save category.</p>
      </div>
      <div class="form-field full"><label class="form-label">Excerpt</label><input class="form-input" id="catEx" value="${escapeHtml(c?.excerpt || '')}" /></div>
      <div class="form-field full">
        <label class="form-label">Visibility</label>
        <select class="form-select" id="catVis">
          <option value="public" ${c?.visibility !== 'private' ? 'selected' : ''}>Public (shown on site)</option>
          <option value="private" ${c?.visibility === 'private' ? 'selected' : ''}>Private (hidden from customers)</option>
        </select>
      </div>
    </div>
    <div class="form-actions">
      <button class="btn btn-gold" onclick="saveCategoryModal()">Save</button>
      <button class="btn btn-outline" onclick="closeModal()">Cancel</button>
    </div>`;
  document.getElementById('modalOverlay').classList.add('open');
}

async function handleCategoryImageUpload(ev) {
  const input = ev?.target;
  const file = input?.files && input.files[0];
  if (!file) return;
  const r = await TrumpApi.uploadSiteImageBlob(file, file.type || 'image/jpeg');
  if (!r.ok) {
    showToast(r.error || 'Upload failed');
    return;
  }
  const img = document.getElementById('catImg');
  if (img) img.value = r.url;
  showToast('Image uploaded');
  input.value = '';
}

async function saveCategoryModal() {
  const row = {
    id: document.getElementById('catId').value.trim(),
    name: document.getElementById('catName').value.trim(),
    sort_order: Number(document.getElementById('catSort').value) || 0,
    image_url: document.getElementById('catImg').value.trim() || null,
    excerpt: document.getElementById('catEx').value.trim() || null,
    visibility: document.getElementById('catVis')?.value === 'private' ? 'private' : 'public',
  };
  const r = await TrumpApi.adminUpsertCategory(row);
  if (!r.ok) {
    showToast('Save failed');
    return;
  }
  closeModal();
  await renderCategoriesAdmin();
  showToast('Category saved');
}

function linesFromTextarea(id) {
  const el = document.getElementById(id);
  if (!el) return [];
  return String(el.value || '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function fillImageLinesFromHomepage(hp) {
  const h = hp && typeof hp === 'object' ? hp : {};
  const heroUrls =
    Array.isArray(h.hero?.imageUrls) && h.hero.imageUrls.length
      ? h.hero.imageUrls
      : h.hero?.imageUrl
        ? [h.hero.imageUrl]
        : [];
  const shopUrls =
    Array.isArray(h.shop?.heroImageUrls) && h.shop.heroImageUrls.length
      ? h.shop.heroImageUrls
      : h.shop?.heroImageUrl
        ? [h.shop.heroImageUrl]
        : [];
  const splitUrls =
    Array.isArray(h.split?.imageUrls) && h.split.imageUrls.length
      ? h.split.imageUrls
      : h.split?.imageUrl
        ? [h.split.imageUrl]
        : [];
  const a = document.getElementById('heroImageUrlsLines');
  const b = document.getElementById('shopHeroImageUrlsLines');
  const c = document.getElementById('splitImageUrlsLines');
  if (a) a.value = heroUrls.join('\n');
  if (b) b.value = shopUrls.join('\n');
  if (c) c.value = splitUrls.join('\n');
}

function mergeHomepageImageListsIntoJson() {
  const ta = document.getElementById('homepageJson');
  if (!ta) return false;
  let hp;
  try {
    hp = JSON.parse(ta.value || '{}');
  } catch {
    showToast('Invalid JSON in homepage field');
    return false;
  }
  const heroLines = linesFromTextarea('heroImageUrlsLines');
  const shopLines = linesFromTextarea('shopHeroImageUrlsLines');
  const splitLines = linesFromTextarea('splitImageUrlsLines');
  if (heroLines.length) {
    hp.hero = hp.hero || {};
    hp.hero.imageUrls = heroLines;
    hp.hero.imageUrl = heroLines[0];
  }
  if (shopLines.length) {
    hp.shop = hp.shop || {};
    hp.shop.heroImageUrls = shopLines;
    hp.shop.heroImageUrl = shopLines[0];
  }
  if (splitLines.length) {
    hp.split = hp.split || {};
    hp.split.imageUrls = splitLines;
    hp.split.imageUrl = splitLines[0];
  }
  ta.value = JSON.stringify(hp, null, 2);
  showToast('JSON updated from image lists');
  return true;
}

async function initContactAdmin() {
  const cpRaw = await TrumpApi.getSiteSetting('contact_page');
  const cp = document.getElementById('contactPageJson');
  if (cp) {
    try {
      cp.value = JSON.stringify(JSON.parse(cpRaw || '{}'), null, 2);
    } catch {
      cp.value = cpRaw || '';
    }
  }
  const rows = await TrumpApi.fetchContactMessages();
  const mnt = document.getElementById('contactMessagesTable');
  if (mnt) {
    mnt.innerHTML = rows.length
      ? `<table><thead><tr><th>Date</th><th>Name</th><th>Email</th><th>Message</th></tr></thead><tbody>${rows
        .map(
          (r) =>
            `<tr><td>${formatDate(r.created_at)}</td><td style="color:var(--white)">${escapeHtml(r.name || '—')}</td><td>${escapeHtml(
              r.email || '—'
            )}</td><td style="max-width:420px;white-space:normal;line-height:1.6">${escapeHtml(r.message || '')}</td></tr>`
        )
        .join('')}</tbody></table>`
      : '<p style="color:var(--gray-500);font-size:12px">No messages yet. (Requires `contact_messages` table in Supabase.)</p>';
  }
}

function revenueRollingDays(orders, n) {
  const now = new Date();
  const keys = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(d.getDate() - i);
    keys.push(d.toISOString().slice(0, 10));
  }
  const map = Object.fromEntries(keys.map((k) => [k, 0]));
  (orders || []).forEach((o) => {
    const raw = o.date || o.created_at;
    if (!raw) return;
    const k = new Date(raw).toISOString().slice(0, 10);
    if (map[k] !== undefined) map[k] += Number(o.total) || 0;
  });
  const vals = keys.map((k) => map[k]);
  const labels = keys.map((k, i) => (i % 7 === 0 || i === keys.length - 1 ? k.slice(8) + '/' + k.slice(5, 7) : ''));
  return { vals, labels, keys };
}

function orderStatusCounts(orders) {
  const m = {};
  (orders || []).forEach((o) => {
    const s = o.status || 'Unknown';
    m[s] = (m[s] || 0) + 1;
  });
  return m;
}

function paymentMethodCounts(orders) {
  const m = {};
  (orders || []).forEach((o) => {
    const p = o.payment_method || '—';
    m[p] = (m[p] || 0) + 1;
  });
  return m;
}

function topSellingByRevenue(orders, limit) {
  const acc = {};
  (orders || []).forEach((o) => {
    (o.items || []).forEach((it) => {
      const name = it.name || String(it.productId || 'Item');
      acc[name] = (acc[name] || 0) + Number(it.qty || 0) * Number(it.price || 0);
    });
  });
  return Object.entries(acc)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit);
}


/* -- Analytics Tab Switcher -------------------------------- */
let _activeAnalyticsTab = 'live';

function switchAnalyticsTab(tab, el) {
  _activeAnalyticsTab = tab;
  document.querySelectorAll('#page-analytics .admin-tab').forEach(b => b.classList.remove('active'));
  if (el) el.classList.add('active');
  document.getElementById('analytics-tab-live').style.display = (tab === 'live') ? '' : 'none';
  document.getElementById('analytics-tab-history').style.display = (tab === 'history') ? '' : 'none';
  initAnalytics();
}

function getCurrentCairoHour() {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Cairo',
      hour: '2-digit',
      hour12: false,
    }).formatToParts(new Date());
    const h = Number(parts.find((p) => p.type === 'hour')?.value);
    if (Number.isFinite(h)) return h % 24;
  } catch (_) {}
  return (new Date().getUTCHours() + 2) % 24;
}

function countryCodeToFlag(cc) {
  let flag = '\u{1F310}';
  try {
    if (cc && cc.length === 2 && cc !== '??') {
      flag = String.fromCodePoint(
        0x1F1E0 + cc.toUpperCase().charCodeAt(0) - 65,
        0x1F1E0 + cc.toUpperCase().charCodeAt(1) - 65
      );
    }
  } catch (_) { }
  return flag;
}

function formatAnalyticsPageLabel(rawPage) {
  const pageLabels = {
    '/': 'Home', '/index': 'Home', '/index.html': 'Home', 'home': 'Home',
    '/shop': 'Shop', '/shop.html': 'Shop', 'shop': 'Shop',
    '/product': 'Product', '/product.html': 'Product', 'product': 'Product',
    '/cart': 'Cart', '/cart.html': 'Cart', 'cart': 'Cart',
    '/contact': 'Contact', '/contact.html': 'Contact', 'contact': 'Contact',
    '/login': 'Login', '/login.html': 'Login', 'login': 'Login',
    '/register': 'Register', '/register.html': 'Register', 'register': 'Register',
    '/profile': 'Profile', '/profile.html': 'Profile', 'profile': 'Profile',
    '/orders': 'Orders', '/orders.html': 'Orders', 'orders': 'Orders',
    '/feedbacks': 'Feedbacks', '/feedbacks.html': 'Feedbacks', 'feedbacks': 'Feedbacks',
    '/admin': 'Admin', '/admin.html': 'Admin'
  };
  const key = String(rawPage || '').trim();
  const low = key.toLowerCase();
  return pageLabels[low] || key.replace(/\.html$/i, '').replace(/^\//, '') || 'Home';
}

/* -- Hourly Bar Chart -------------------------------------- */
function renderHourlyChart(hourlyStats, containerId) {
  const el = document.getElementById(containerId);
  if (!el) return;
  const maxSessions = Math.max(1, ...hourlyStats.map(h => h.sessions));
  const currentHour = getCurrentCairoHour();

  el.innerHTML = `<div class="chart-bars chart-bars-wide" style="gap:3px">${hourlyStats.map(h => {
    const pct = (h.sessions / maxSessions) * 100;
    const isCurrent = h.hour === currentHour;
    const barColor = isCurrent
      ? 'linear-gradient(180deg,#FFFFFF,#A1A1AA)'
      : h.sessions > 0 ? 'linear-gradient(180deg,rgba(255,255,255,0.75),rgba(161,161,170,0.4))' : 'rgba(255,255,255,0.06)';
    return `<div class="chart-bar-wrap" title="${h.label}: ${h.sessions} sessions">
      <div class="chart-bar-val" style="font-size:9px">${h.sessions > 0 ? h.sessions : ''}</div>
      <div class="chart-bar" style="height:${Math.max(pct, h.sessions > 0 ? 4 : 1)}%;background:${barColor};${isCurrent ? 'box-shadow:0 0 8px rgba(255,255,255,0.45)' : ''}"></div>
      <div class="chart-bar-label" style="font-size:8px">${h.hour % 6 === 0 ? h.label : ''}</div>
    </div>`;
  }).join('')}</div>`;
}

/* -- Live Sessions Feed ------------------------------------ */
function renderLiveSessionsTable(liveSessions) {
  const el = document.getElementById('analyticsLiveSessionsTable');
  if (!el) return;
  if (!liveSessions || !liveSessions.length) {
    el.innerHTML = '<tbody><tr><td colspan="4" style="color:var(--gray-500);padding:16px;font-size:13px">No active visitors in the last 5 minutes.</td></tr></tbody>';
    return;
  }
  const nowMs = Date.now();
  el.innerHTML = `<thead><tr><th>Location</th><th>Current Page</th><th>Activity</th><th>Last Seen</th></tr></thead><tbody>${liveSessions.map((s) => {
    const flag = countryCodeToFlag(s.country_code);
    const locParts = [s.city, s.country].filter(Boolean);
    const locText = locParts.length ? locParts.join(', ') : (s.ip_address || 'Unknown location');
    const secAgo = Math.max(0, Math.round((nowMs - new Date(s.last_seen).getTime()) / 1000));
    const agoLabel = secAgo < 10 ? 'Just now' : secAgo < 60 ? `${secAgo}s ago` : `${Math.floor(secAgo / 60)}m ago`;
    const pageLabel = formatAnalyticsPageLabel(s.page);
    return `<tr>
      <td><span style="font-size:16px;margin-right:8px">${flag}</span><span style="color:var(--white);font-weight:500">${escapeHtml(locText)}</span></td>
      <td style="color:var(--gray-600)">${escapeHtml(pageLabel)} <span style="font-size:10px;color:var(--gray-400)">(${escapeHtml(s.page)})</span></td>
      <td><span class="badge badge-gray">${escapeHtml(s.event_type || 'active')}</span></td>
      <td style="color:#34D399;font-size:12px">${escapeHtml(agoLabel)}</td>
    </tr>`;
  }).join('')}</tbody>`;
}

/* -- Geo Table --------------------------------------------- */
function renderGeoTable(geoStats) {
  const el = document.getElementById('analyticsGeoTable');
  if (!el) return;
  if (!geoStats || !geoStats.length) {
    el.innerHTML = '<tbody><tr><td colspan="4" style="color:var(--gray-500);padding:20px;font-size:13px">No geo data yet. New visitors will generate location data automatically.</td></tr></tbody>';
    return;
  }
  const maxSessions = Math.max(1, ...geoStats.map(g => g.sessions));
  el.innerHTML = `<thead><tr><th>Flag</th><th>City</th><th>Country</th><th>Sessions</th></tr></thead><tbody>${geoStats.map(g => {
    const barPct = Math.round((g.sessions / maxSessions) * 100);
    const flag = countryCodeToFlag(g.country_code);
    return `<tr>
        <td style="font-size:22px;text-align:center">${flag}</td>
        <td style="color:var(--white);font-weight:500">${escapeHtml(g.city)}</td>
        <td style="color:var(--gray-500);font-size:12px">${escapeHtml(g.country)}</td>
        <td>
          <div style="display:flex;align-items:center;gap:8px">
            <div style="flex:1;background:rgba(255,255,255,0.06);height:6px;border-radius:3px;overflow:hidden">
              <div style="height:100%;width:${barPct}%;background:var(--gold);border-radius:3px"></div>
            </div>
            <span style="color:var(--white);font-size:13px;font-weight:600;min-width:24px">${g.sessions}</span>
          </div>
        </td>
      </tr>`;
  }).join('')
    }</tbody>`;
}

/* -- Pages Horizontal Bar Chart --------------------------- */
function renderPagesChart(pageStats) {
  const el = document.getElementById('analyticsPagesChart');
  if (!el) return;
  if (!pageStats || !pageStats.length) {
    el.innerHTML = '<p style="color:var(--gray-500);font-size:13px;padding:8px 0">No page views yet today.</p>';
    return;
  }
  const maxSessions = Math.max(1, ...pageStats.map(p => p.sessions));
  el.innerHTML = pageStats.map(p => {
    const label = formatAnalyticsPageLabel(p.page);
    const pct = Math.round((p.sessions / maxSessions) * 100);
    return `<div style="margin-bottom:12px">
      <div style="display:flex;justify-content:space-between;margin-bottom:4px">
        <span style="font-size:12px;color:var(--white)">${escapeHtml(label)}</span>
        <span style="font-size:12px;color:var(--gold);font-weight:600">${p.sessions}</span>
      </div>
      <div style="background:rgba(255,255,255,0.06);height:8px;border-radius:4px;overflow:hidden">
        <div style="height:100%;width:${pct}%;background:linear-gradient(90deg,#FFFFFF,rgba(255,255,255,0.4));border-radius:4px"></div>
      </div>
    </div>`;
  }).join('');
}

/* -- Smart Recommendations -------------------------------- */
function renderRecommendations(aData, orders30Count, revAll) {
  const el = document.getElementById('analyticsRecommendations');
  if (!el) return;

  const recs = [];

  // Live traffic
  if (aData.liveVisitors > 5) {
    recs.push({ icon: '\uD83D\uDD25', type: 'positive', text: `<strong>${aData.liveVisitors} visitors</strong> are on the site right now — great time to push a flash promo!` });
  }
  if (aData.todayVisitors > 50) {
    recs.push({ icon: '\uD83D\uDCC8', type: 'positive', text: `Today has <strong>${aData.todayVisitors} visitors</strong>. Consider sending a newsletter if you haven't today.` });
  } else if (aData.todayVisitors < 5 && new Date().getHours() > 10) {
    recs.push({ icon: '\u26A0\uFE0F', type: 'warning', text: `Low traffic today (<strong>${aData.todayVisitors} visitors</strong>). Share a post on social media or run an ad.` });
  }

  // Peak hour
  if (aData.hourlyStats && aData.hourlyStats.length) {
    const peakHour = aData.hourlyStats.reduce((best, h) => h.sessions > best.sessions ? h : best, aData.hourlyStats[0]);
    if (peakHour.sessions > 0) {
      recs.push({ icon: '\u23F0', type: 'info', text: `Peak traffic hour today is <strong>${peakHour.label}</strong> (${peakHour.sessions} sessions). Schedule promotions around this time.` });
    }
  }

  // Geo insights
  if (aData.geoStats && aData.geoStats.length) {
    const top3 = aData.geoStats.slice(0, 3);
    const topCityText = top3.map(g => `${g.city} (${g.sessions})`).join(', ');
    recs.push({ icon: '\uD83C\uDF0D', type: 'info', text: `Top cities today: <strong>${topCityText}</strong>. Ensure shipping and marketing covers these areas.` });
    const totalSessions = aData.geoStats.reduce((s, g) => s + g.sessions, 0);
    if (top3[0] && totalSessions > 0 && (top3[0].sessions / totalSessions) > 0.7) {
      recs.push({ icon: '\uD83D\uDCCC', type: 'info', text: `<strong>${Math.round(top3[0].sessions / totalSessions * 100)}%</strong> of visitors are from <strong>${top3[0].city}</strong>. Target other cities to diversify reach.` });
    }
  }

  // Product insights
  if (aData.productStats && aData.productStats.length) {
    const topProd = aData.productStats[0];
    recs.push({ icon: '\uD83D\uDC40', type: 'positive', text: `<strong>${escapeHtml(topProd.name || topProd.id)}</strong> is your most-viewed product (${topProd.views} views, ${topProd.avgDuration}s avg). Ensure it's in stock and featured.` });
    const highIntent = aData.productStats.filter(p => p.avgDuration > 60);
    if (highIntent.length) {
      recs.push({ icon: '\uD83D\uDCB0', type: 'positive', text: `${highIntent.length} product(s) have >60s avg view time (high purchase intent). Consider a limited-time offer on: <strong>${escapeHtml(highIntent[0].name)}</strong>.` });
    }
  }

  // No orders vs traffic
  if (aData.todayVisitors > 10 && orders30Count < 1) {
    recs.push({ icon: '\uD83D\uDEE0', type: 'warning', text: `You have visitors but <strong>no recent orders</strong>. Check your checkout flow, pricing, and payment methods.` });
  }

  if (!recs.length) {
    recs.push({ icon: '\u2139\uFE0F', type: 'info', text: 'Not enough data yet. More visitors will unlock smart insights.' });
  }

  const typeColors = { positive: 'rgba(72,187,120,0.1)', warning: 'rgba(245,158,11,0.1)', info: 'rgba(66,153,225,0.1)' };
  const typeBorders = { positive: '#48bb78', warning: '#f59e0b', info: '#4299e1' };

  el.innerHTML = `<div style="display:flex;flex-direction:column;gap:12px">${recs.map(r => `<div style="display:flex;align-items:flex-start;gap:12px;padding:14px 16px;background:${typeColors[r.type]};border-left:3px solid ${typeBorders[r.type]};border-radius:0 6px 6px 0">
      <span style="font-size:20px;flex-shrink:0;margin-top:1px">${r.icon}</span>
      <p style="margin:0;font-size:13px;color:var(--white);line-height:1.6">${r.text}</p>
    </div>`).join('')
    }</div>`;
}

/* -- Main Analytics Init ---------------------------------- */
async function initAnalytics() {
  const orders = await TrumpApi.fetchOrders();
  const now = new Date();
  const ms30 = 30 * 86400000;
  const orders30 = orders.filter(o => {
    const raw = o.date || o.created_at;
    if (!raw) return false;
    return now - new Date(raw) <= ms30;
  });
  const rev30 = orders30.reduce((s, o) => s + (Number(o.total) || 0), 0);
  const revAll = orders.reduce((s, o) => s + (Number(o.total) || 0), 0);
  const avgOrder = orders.length ? revAll / orders.length : 0;

  /* -- LIVE & TODAY TAB ------------------------------------ */
  if (TrumpApi.fetchAnalyticsData) {
    const aData = await TrumpApi.fetchAnalyticsData();
    if (aData) {
      // KPI numbers
      const liveEl = document.getElementById('analyticsLiveVisitors');
      const todayEl = document.getElementById('analyticsTodayVisitors');
      const citiesEl = document.getElementById('analyticsUniqueCities');
      if (liveEl) liveEl.textContent = aData.liveVisitors;
      if (todayEl) todayEl.textContent = aData.todayVisitors;
      if (citiesEl) citiesEl.textContent = (aData.geoStats || []).length;

      // Trending product
      const tProdEl = document.getElementById('analyticsTrendingProduct');
      const tStatsEl = document.getElementById('analyticsTrendingStats');
      if (tProdEl && tStatsEl) {
        if (aData.productStats && aData.productStats.length > 0) {
          const top = aData.productStats[0];
          tProdEl.textContent = top.name || top.id;
          tStatsEl.textContent = `Views: ${top.views} | Avg Time: ${top.avgDuration}s`;
        } else {
          tProdEl.textContent = 'No Data Yet';
          tStatsEl.textContent = 'Views: 0 | Avg Time: 0s';
        }
      }

      // Charts and tables
      renderLiveSessionsTable(aData.liveSessions || []);
      renderHourlyChart(aData.hourlyStats || [], 'analyticsHourlyChart');
      renderGeoTable(aData.geoStats || []);
      renderPagesChart(aData.pageStats || []);

      const updEl = document.getElementById('analyticsLastUpdated');
      if (updEl) updEl.textContent = `Updated ${new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;

      // Product views table (enhanced)
      const vTable = document.getElementById('analyticsProductViewsTable');
      if (vTable) {
        if (aData.productStats && aData.productStats.length) {
          vTable.innerHTML = `<thead><tr><th>#</th><th>Product</th><th>Views</th><th>Avg Time</th><th>Engagement</th></tr></thead><tbody>${aData.productStats.slice(0, 15).map((s, i) => {
            const eng = s.avgDuration > 120 ? '\uD83D\uDD25 High' : s.avgDuration > 45 ? '\uD83D\uDFE1 Medium' : '\u26AA Low';
            return `<tr>
                <td style="color:var(--gray-500);font-size:12px">${i + 1}</td>
                <td style="color:var(--white);font-size:13px;font-weight:500">${escapeHtml(s.name || s.id)}</td>
                <td><span class="badge badge-gray">${s.views}</span></td>
                <td style="color:var(--gray-500)">${s.avgDuration}s</td>
                <td style="font-size:12px">${eng}</td>
              </tr>`;
          }).join('')
            }</tbody>`;
        } else {
          vTable.innerHTML = '<tbody><tr><td colspan="5" style="color:var(--gray-500);padding:16px">No product views recorded yet.</td></tr></tbody>';
        }
      }

      // Smart Recommendations
      renderRecommendations(aData, orders30.length, revAll);
    }
  }

  /* -- HISTORICAL TAB -------------------------------------- */
  const statsEl = document.getElementById('analyticsStats');
  if (statsEl) {
    statsEl.innerHTML = `
    <div class="stat-card"><div class="stat-card-label">Revenue (30 days)</div><div class="stat-card-value">${formatPrice(rev30)}</div></div>
    <div class="stat-card"><div class="stat-card-label">Orders (30 days)</div><div class="stat-card-value">${orders30.length}</div></div>
    <div class="stat-card"><div class="stat-card-label">All-time revenue</div><div class="stat-card-value">${formatPrice(revAll)}</div></div>
    <div class="stat-card"><div class="stat-card-label">Avg. order value</div><div class="stat-card-value">${formatPrice(avgOrder)}</div></div>`;
  }

  const { vals, labels } = revenueRollingDays(orders, 30);
  const maxV = Math.max(...vals, 1);
  const chart30 = document.getElementById('analyticsRevenue30');
  if (chart30) {
    chart30.innerHTML = `<div class="chart-bars chart-bars-wide">${vals
      .map((v, i) => `<div class="chart-bar-wrap"><div class="chart-bar-val">${v >= 1000 ? (v / 1000).toFixed(1) + 'K' : Math.round(v)}</div><div class="chart-bar" style="height:${(v / maxV) * 100}%"></div><div class="chart-bar-label">${labels[i] || '·'}</div></div>`)
      .join('')}</div>`;
  }

  const st = orderStatusCounts(orders);
  const stMax = Math.max(1, ...Object.values(st), 0);
  const stEl = document.getElementById('analyticsStatusChart');
  if (stEl) {
    stEl.innerHTML = Object.keys(st).length
      ? `<div class="chart-bars">${Object.entries(st).map(([k, v]) =>
        `<div class="chart-bar-wrap"><div class="chart-bar-val">${v}</div><div class="chart-bar" style="height:${(v / stMax) * 100}%;background:linear-gradient(180deg,#FFFFFF,#71717A)"></div><div class="chart-bar-label">${escapeHtml(k)}</div></div>`
      ).join('')}</div>`
      : '<p style="padding:24px;color:var(--gray-500);font-size:13px">No orders yet.</p>';
  }

  const pm = paymentMethodCounts(orders);
  const pmMax = Math.max(1, ...Object.values(pm), 0);
  const pmEl = document.getElementById('analyticsPaymentChart');
  if (pmEl) {
    pmEl.innerHTML = Object.keys(pm).length
      ? `<div class="chart-bars">${Object.entries(pm).map(([k, v]) =>
        `<div class="chart-bar-wrap"><div class="chart-bar-val">${v}</div><div class="chart-bar" style="height:${(v / pmMax) * 100}%;background:#4a6fa5"></div><div class="chart-bar-label" style="font-size:8px">${escapeHtml(k)}</div></div>`
      ).join('')}</div>`
      : '<p style="padding:24px;color:var(--gray-500);font-size:13px">No payment data yet.</p>';
  }

  const top = topSellingByRevenue(orders, 12);
  const tpEl = document.getElementById('analyticsTopProducts');
  if (tpEl) {
    tpEl.innerHTML = `<thead><tr><th>Product</th><th>Revenue (est.)</th></tr></thead><tbody>${top
      .map(([name, amt]) => `<tr><td style="color:var(--white);font-size:13px">${escapeHtml(name)}</td><td style="font-family:var(--font-serif)">${formatPrice(amt)}</td></tr>`)
      .join('')}</tbody>`;
    if (!top.length) tpEl.innerHTML = '<tbody><tr><td colspan="2" style="color:var(--gray-500);padding:16px">No line items on orders yet.</td></tr></tbody>';
  }
}

// Auto-refresh every 15s while analytics tab is active (supplementing Realtime)
let _analyticsRealtimeTimer = null;
function scheduleLiveAnalyticsRefresh() {
  clearTimeout(_analyticsRealtimeTimer);
  _analyticsRealtimeTimer = setTimeout(() => {
    if (document.getElementById('page-analytics')?.classList.contains('active')) {
      initAnalytics();
    }
  }, 1000);
}

setInterval(() => {
  if (document.getElementById('page-analytics')?.classList.contains('active')) {
    initAnalytics();
  }
}, 15000);



function printOrder(orderId) {
  const o = _adminOrdersCache.find((x) => String(x.id) === String(orderId));
  if (!o) return;
  showToast('Generating Order PDF...');

  const d = new Date(o.date || o.created_at).toLocaleDateString('en-GB', { year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const u = null; // User info is parsed from the order address field below

  let rawAddr = o.address || '—';
  let parsedName = null;
  let parsedPhone = null;

  if (rawAddr.includes('|')) {
    const parts = rawAddr.split('|').map(p => p.trim());
    parts.forEach(p => {
      if (p.startsWith('Username:')) parsedName = p.replace('Username:', '').trim();
      if (p.startsWith('Phone:')) parsedPhone = p.replace('Phone:', '').trim();
    });
    const addrPart = parts.find(p => p.startsWith('Address:'));
    if (addrPart) rawAddr = addrPart.replace('Address:', '').trim();
  }

  const cName = escapeHtml(parsedName || u?.name || 'Customer');
  const cPhone = escapeHtml(parsedPhone || u?.phone || '—');
  const cAddress = escapeHtml(rawAddr);

  const html = `
    <div style="font-family: Arial, sans-serif; padding: 20mm; background-color: #000000; color: #fff; width: 100%; min-height: 297mm; box-sizing: border-box;">
      <div style="display: flex; justify-content: space-between; border-bottom: 2px solid #ffffff; padding-bottom: 20px; margin-bottom: 30px;">
        <div>
          <h1 style="margin: 0; font-family: Georgia, serif; font-size: 32px; letter-spacing: 2px; text-transform: uppercase; color: #fff;">Trump</h1>
          <div style="font-size: 10px; letter-spacing: 2px; color: #d4d4d8; text-transform: uppercase; margin-top: 4px;">Store</div>
        </div>
        <div style="text-align: right;">
          <h2 style="margin: 0; font-size: 24px; color: #ffffff;">INVOICE</h2>
          <p style="margin: 4px 0 0; color: #ccc; font-size: 14px;">Order #${escapeHtml(o.id)}</p>
          <p style="margin: 4px 0 0; color: #ccc; font-size: 12px;">${d}</p>
        </div>
      </div>
      
      <div style="display: flex; justify-content: space-between; margin-bottom: 40px;">
        <div style="flex: 1; padding-right: 20px;">
          <h3 style="font-size: 12px; text-transform: uppercase; color: #ffffff; border-bottom: 1px solid #333; padding-bottom: 8px; margin-bottom: 12px; letter-spacing: 1px;">Customer Details</h3>
          <p style="margin: 0 0 6px; font-weight: bold; font-size: 16px; color: #fff;">${cName}</p>
          <p style="margin: 0 0 6px; font-size: 14px; color: #ddd;"><strong>Phone:</strong> ${cPhone}</p>
          <p style="margin: 0; font-size: 14px; line-height: 1.5; color: #ddd;"><strong>Address:</strong><br>${cAddress.replace(/\n/g, '<br>')}</p>
        </div>
        <div style="flex: 1; padding-left: 20px;">
          <h3 style="font-size: 12px; text-transform: uppercase; color: #ffffff; border-bottom: 1px solid #333; padding-bottom: 8px; margin-bottom: 12px; letter-spacing: 1px;">Order Status</h3>
          <p style="margin: 0 0 6px; font-size: 14px; color: #ddd;"><strong>Status:</strong> ${escapeHtml(o.status)}</p>
          <p style="margin: 0 0 6px; font-size: 14px; color: #ddd;"><strong>Payment Method:</strong> ${escapeHtml(o.payment_method)}</p>
          <p style="margin: 0; font-size: 14px; color: #ddd;"><strong>Payment Status:</strong> ${escapeHtml(o.payment_status)}</p>
        </div>
      </div>

      <table style="width: 100%; border-collapse: collapse; margin-bottom: 30px;">
        <thead>
          <tr>
            <th style="padding: 12px; text-align: left; background: #111; border-bottom: 2px solid #333; font-size: 12px; text-transform: uppercase; letter-spacing: 1px; color: #ffffff;">Item</th>
            <th style="padding: 12px; text-align: center; background: #111; border-bottom: 2px solid #333; font-size: 12px; text-transform: uppercase; letter-spacing: 1px; color: #ffffff;">Size</th>
            <th style="padding: 12px; text-align: center; background: #111; border-bottom: 2px solid #333; font-size: 12px; text-transform: uppercase; letter-spacing: 1px; color: #ffffff;">Qty</th>
            <th style="padding: 12px; text-align: right; background: #111; border-bottom: 2px solid #333; font-size: 12px; text-transform: uppercase; letter-spacing: 1px; color: #ffffff;">Price</th>
          </tr>
        </thead>
        <tbody>
          ${o.items.map(it => `
            <tr>
              <td style="padding: 12px; border-bottom: 1px solid #222; font-size: 14px; color: #fff;">${escapeHtml(it.name)}</td>
              <td style="padding: 12px; border-bottom: 1px solid #222; text-align: center; font-size: 14px; color: #ddd;">${escapeHtml(it.size)}</td>
              <td style="padding: 12px; border-bottom: 1px solid #222; text-align: center; font-size: 14px; color: #ddd;">${it.qty}</td>
              <td style="padding: 12px; border-bottom: 1px solid #222; text-align: right; font-size: 14px; color: #fff;">${formatPrice(it.price)}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
      
      <div style="display: flex; justify-content: flex-end;">
        <div style="width: 300px;">
          <div style="display: flex; justify-content: space-between; padding: 8px 0; font-size: 14px; color: #ddd;">
            <span>Subtotal</span><span>${formatPrice(Number(o.subtotal != null ? o.subtotal : o.total) || 0)}</span>
          </div>
          ${Number(o.discount) > 0 ? `<div style="display: flex; justify-content: space-between; padding: 8px 0; font-size: 14px; color: #8fd9a8;"><span>Discount</span><span>−${formatPrice(Number(o.discount))}</span></div>` : ''}
          <div style="display: flex; justify-content: space-between; padding: 8px 0; font-size: 14px; color: #ddd; border-bottom: 1px solid #333; margin-bottom: 8px; padding-bottom: 12px;">
            <span>Shipping</span><span>${Number(o.shipping) === 0 ? 'Free' : formatPrice(Number(o.shipping || 0))}</span>
          </div>
          <div style="display: flex; justify-content: space-between; padding: 8px 0; font-size: 18px; font-weight: bold; color: #ffffff;">
            <span>Total</span><span>${formatPrice(o.total)}</span>
          </div>
        </div>
      </div>
      
      <div style="margin-top: 60px; text-align: center; font-size: 12px; color: #666; border-top: 1px solid #222; padding-top: 20px;">
        Thank you for shopping with Trump Store.
      </div>
    </div>
  `;

  const container = document.createElement('div');
  container.innerHTML = html;

  html2pdf().set({
    margin: 0,
    filename: `Trump_Order_${o.id}.pdf`,
    image: { type: 'jpeg', quality: 0.98 },
    html2canvas: { scale: 2, useCORS: true },
    jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }
  }).from(container).save().then(() => {
    showToast('PDF Downloaded');
  });
}

async function exportPdfReport() {
  showToast('Generating Summary PDF...');
  const d = new Date().toLocaleDateString('en-GB', { year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });

  // Gather stats safely
  const revAll = document.querySelector('#analyticsStats .stat-card:nth-child(3) .stat-card-value')?.textContent || '0';
  const orders30 = document.querySelector('#analyticsStats .stat-card:nth-child(2) .stat-card-value')?.textContent || '0';
  const liveVis = document.getElementById('analyticsLiveVisitors')?.textContent || '0';
  const trendProd = document.getElementById('analyticsTrendingProduct')?.textContent || 'None';
  const trendStats = document.getElementById('analyticsTrendingStats')?.textContent || '';

  // Convert top products tables to static HTML strings
  const topProdHTML = document.getElementById('analyticsTopProducts')?.outerHTML || '<p>No data</p>';
  const viewsHTML = document.getElementById('analyticsProductViewsTable')?.outerHTML || '<p>No data</p>';

  const html = `
        <div style="font-family: Arial, sans-serif; padding: 20mm; background-color: #000000; color: #fff; width: 100%; min-height: 297mm; box-sizing: border-box;">
            <div style="text-align: center; border-bottom: 2px solid #ffffff; padding-bottom: 20px; margin-bottom: 30px;">
                <h1 style="margin: 0; font-family: Georgia, serif; font-size: 32px; letter-spacing: 2px; text-transform: uppercase; color: #fff;">Trump Store</h1>
                <div style="font-size: 14px; color: #d4d4d8; margin-top: 8px; text-transform: uppercase; letter-spacing: 1px;">Executive Summary Report</div>
                <div style="font-size: 12px; color: #999; margin-top: 4px;">Generated on ${d}</div>
            </div>
            
            <div style="margin-bottom: 40px;">
                <h2 style="font-size: 18px; color: #ffffff; border-bottom: 1px solid #333; padding-bottom: 8px; margin-bottom: 20px; text-transform: uppercase; letter-spacing: 1px;">Live & Overview Stats</h2>
                <div style="display: flex; gap: 20px;">
                    <div style="flex: 1; border: 1px solid #333; background: #111; padding: 20px; border-radius: 4px; text-align: center;">
                        <div style="font-size: 12px; color: #999; text-transform: uppercase; letter-spacing: 1px;">All-Time Revenue</div>
                        <div style="font-size: 24px; font-weight: bold; color: #fff; margin-top: 10px;">${revAll}</div>
                    </div>
                    <div style="flex: 1; border: 1px solid #333; background: #111; padding: 20px; border-radius: 4px; text-align: center;">
                        <div style="font-size: 12px; color: #999; text-transform: uppercase; letter-spacing: 1px;">Orders (30 Days)</div>
                        <div style="font-size: 24px; font-weight: bold; color: #fff; margin-top: 10px;">${orders30}</div>
                    </div>
                    <div style="flex: 1; border: 1px solid #ffffff; padding: 20px; border-radius: 4px; text-align: center; background: rgba(255,255,255,0.08);">
                        <div style="font-size: 12px; color: #ffffff; text-transform: uppercase; letter-spacing: 1px; font-weight: bold;">Live Visitors</div>
                        <div style="font-size: 32px; font-weight: bold; color: #ffffff; margin-top: 4px;">${liveVis}</div>
                    </div>
                </div>
                
                <div style="margin-top: 20px; border: 1px solid #ffffff; padding: 20px; border-radius: 4px; background: rgba(255,255,255,0.08); text-align: center;">
                    <div style="font-size: 12px; color: #ffffff; text-transform: uppercase; letter-spacing: 1px; font-weight: bold; margin-bottom: 10px;">Top Trending Product Now</div>
                    <div style="font-size: 20px; font-family: Georgia, serif; color: #fff;">${trendProd}</div>
                    <div style="font-size: 13px; color: #ccc; margin-top: 6px;">${trendStats}</div>
                </div>
            </div>
            
            <div style="margin-bottom: 40px; page-break-inside: avoid;">
                <h2 style="font-size: 18px; color: #ffffff; border-bottom: 1px solid #333; padding-bottom: 8px; margin-bottom: 20px; text-transform: uppercase; letter-spacing: 1px;">Top Products by Revenue</h2>
                <div style="border: 1px solid #333; border-radius: 4px; padding: 1px; background: #111;">
                    <style>
                        table { width: 100%; border-collapse: collapse; }
                        th { background: #1a1a1a !important; padding: 12px; text-align: left; font-size: 12px; color: #ffffff !important; border-bottom: 1px solid #333 !important; text-transform: uppercase; letter-spacing: 1px; }
                        td { padding: 12px; border-bottom: 1px solid #222 !important; font-size: 14px; color: #fff !important; }
                        tr:last-child td { border-bottom: none !important; }
                        table th { background: transparent; }
                        table td { background: transparent; }
                    </style>
                    ${topProdHTML}
                </div>
            </div>
            
            <div style="margin-bottom: 40px; page-break-inside: avoid;">
                <h2 style="font-size: 18px; color: #ffffff; border-bottom: 1px solid #333; padding-bottom: 8px; margin-bottom: 20px; text-transform: uppercase; letter-spacing: 1px;">Detailed Product Engagement</h2>
                <div style="border: 1px solid #333; border-radius: 4px; padding: 1px; background: #111;">
                    ${viewsHTML}
                </div>
            </div>
            
            <div style="page-break-before: always; padding-top: 20px;">
                <h2 style="font-size: 18px; color: #ffffff; border-bottom: 1px solid #333; padding-bottom: 8px; margin-bottom: 20px; text-transform: uppercase; letter-spacing: 1px;">Recent Orders (Last 20)</h2>
                <div style="border: 1px solid #333; border-radius: 4px; padding: 1px; background: #111;">
                    <table>
                        <thead><tr><th>Order ID</th><th>Date</th><th>Total</th><th>Status</th></tr></thead>
                        <tbody>
                            ${_adminOrdersCache.slice(0, 20).map(o => `
                                <tr>
                                    <td style="font-family: monospace; color: #ccc;">${escapeHtml(o.id)}</td>
                                    <td style="color: #ccc;">${formatDate(o.date || o.created_at)}</td>
                                    <td style="font-weight: bold; color: #ffffff;">${formatPrice(o.total)}</td>
                                    <td style="color: #ccc;">${escapeHtml(o.status)}</td>
                                </tr>
                            `).join('')}
                        </tbody>
                    </table>
                </div>
            </div>
            
        </div>
    `;

  const container = document.createElement('div');
  container.innerHTML = html;

  html2pdf().set({
    margin: 0,
    filename: 'Trump_Store_Summary.pdf',
    image: { type: 'jpeg', quality: 0.98 },
    html2canvas: { scale: 2, useCORS: true },
    jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }
  }).from(container).save().then(() => {
    showToast('Summary PDF Downloaded');
  });
}

async function siteImageUpload(ev, which) {
  const files = ev.target.files;
  if (!files?.length) return;
  const taId =
    which === 'hero' ? 'heroImageUrlsLines' : which === 'shop' ? 'shopHeroImageUrlsLines' : 'splitImageUrlsLines';
  const ta = document.getElementById(taId);
  if (!ta) return;
  for (const f of files) {
    const r = await TrumpApi.uploadSiteImageBlob(f, f.type);
    if (!r.ok) {
      showToast(r.error || 'Upload failed');
      continue;
    }
    ta.value = ta.value.trim() ? `${ta.value.trim()}\n${r.url}` : r.url;
  }
  ev.target.value = '';
  showToast('Uploaded — URLs added to the list');
}

async function mergeHomepageImageListsAndSave() {
  if (!mergeHomepageImageListsIntoJson()) return;
  const ta = document.getElementById('homepageJson');
  const r = await TrumpApi.adminSetSiteSetting('homepage', ta.value);
  if (!r.ok) showToast('Save failed');
  else showToast('Homepage images saved');
}

async function clearTodayAnalytics() {
  if (!confirm('Are you sure you want to clear all Live & Today analytics?')) return;
  const { ok, error } = await TrumpApi.adminClearTodayAnalytics();
  if (!ok) return showToast(error || 'Failed to clear');
  showToast('Analytics cleared');
  setTimeout(() => location.reload(), 1000);
}

async function initSettings() {
  await loadMaintenanceSettings();

  const hpRaw = await TrumpApi.getSiteSetting('homepage');
  const ta = document.getElementById('homepageJson');
  if (ta) {
    try {
      const hp = JSON.parse(hpRaw || '{}');
      ta.value = JSON.stringify(hp, null, 2);
      fillImageLinesFromHomepage(hp);
    } catch {
      ta.value = hpRaw || '';
    }
  }
  const lrRaw = await TrumpApi.getSiteSetting('legal_returns');
  const lr = document.getElementById('legalReturnsJson');
  if (lr) {
    try {
      const legalObj = JSON.parse(lrRaw || '{}');
      lr.value = JSON.stringify(legalObj, null, 2);
      const simple = document.getElementById('legalReturnsBodySimple');
      if (simple) {
        const html = String(legalObj.bodyHtml || '');
        const text = html
          .replace(/<br\s*\/?>/gi, '\n')
          .replace(/<\/p>/gi, '\n\n')
          .replace(/<[^>]+>/g, '')
          .trim();
        simple.value = text;
      }
    } catch {
      lr.value = lrRaw || '';
    }
  }
  const ship = await TrumpApi.getSiteSetting('shipping_free_threshold_egp');
  const st = document.getElementById('shipThreshold');
  if (st) st.value = ship || '2000';
  const mq = document.getElementById('marqueeText');
  if (mq) mq.value = (await TrumpApi.fetchMarqueeText()) || '';
  const w = await TrumpApi.fetchPaymentWallets();
  const wt = document.getElementById('walletTelda');
  const wi = document.getElementById('walletInsta');
  const wo = document.getElementById('walletOnline');
  if (wt) wt.value = w.telda || '';
  if (wi) wi.value = w.instapay || '';
  if (wo) wo.value = w.online || '';

  const offers = w.offers || {};
  const locks = w.locks || {};

  const teldaType = document.getElementById('teldaDiscType');
  const teldaVal = document.getElementById('teldaDiscValue');
  const teldaMax = document.getElementById('teldaMaxLimit');
  if (teldaType) teldaType.value = offers['Telda']?.type || 'none';
  if (teldaVal) teldaVal.value = offers['Telda']?.value || '';
  if (teldaMax) teldaMax.value = locks['Telda'] || '';

  const instaType = document.getElementById('instaDiscType');
  const instaVal = document.getElementById('instaDiscValue');
  const instaMax = document.getElementById('instaMaxLimit');
  if (instaType) instaType.value = offers['InstaPay']?.type || 'none';
  if (instaVal) instaVal.value = offers['InstaPay']?.value || '';
  if (instaMax) instaMax.value = locks['InstaPay'] || '';

  const onlineType = document.getElementById('onlineDiscType');
  const onlineVal = document.getElementById('onlineDiscValue');
  const onlineMax = document.getElementById('onlineMaxLimit');
  if (onlineType) onlineType.value = offers['Online Wallet']?.type || 'none';
  if (onlineVal) onlineVal.value = offers['Online Wallet']?.value || '';
  if (onlineMax) onlineMax.value = locks['Online Wallet'] || '';

  const codType = document.getElementById('codDiscType');
  const codVal = document.getElementById('codDiscValue');
  const codMax = document.getElementById('codMaxLimit');
  if (codType) codType.value = offers['COD']?.type || 'none';
  if (codVal) codVal.value = offers['COD']?.value || '';
  if (codMax) codMax.value = locks['COD'] || '';

  await renderAnnouncementsAdmin();
  await renderNavAdmin();
  await renderCategoriesAdmin();
}

/* ── Maintenance Mode Settings ── */
async function loadMaintenanceSettings() {
  const raw = await TrumpApi.getSiteSetting('maintenance');
  if (raw) {
    try {
      const m = JSON.parse(raw);
      document.getElementById('maintActive').checked = m.active || false;
      document.getElementById('maintTitleInput').value = m.title || '';
      document.getElementById('maintHeadingInput').value = m.heading || '';
      document.getElementById('maintDescInput').value = m.description || '';
      document.getElementById('maintBtnTextInput').value = m.buttonText || '';
      document.getElementById('maintBtnUrlInput').value = m.buttonUrl || '';
      document.getElementById('maintFooterInput').value = m.footerText || '';
    } catch (e) { }
  }
}

async function saveMaintenanceSettings() {
  const m = {
    active: document.getElementById('maintActive').checked,
    title: document.getElementById('maintTitleInput').value.trim(),
    heading: document.getElementById('maintHeadingInput').value.trim(),
    description: document.getElementById('maintDescInput').value.trim(),
    buttonText: document.getElementById('maintBtnTextInput').value.trim(),
    buttonUrl: document.getElementById('maintBtnUrlInput').value.trim(),
    footerText: document.getElementById('maintFooterInput').value.trim()
  };
  const r = await TrumpApi.adminSetSiteSetting('maintenance', JSON.stringify(m));
  if (!r.ok) showToast('Failed to save maintenance settings');
  else {
    showToast('Maintenance settings saved successfully');
    TrumpApi.writeLog('UPDATE_MAINTENANCE', 'site_settings', 'maintenance', 'Admin updated maintenance mode settings');
  }
}

function previewMaintenanceSettings() {
  const m = {
    title: document.getElementById('maintTitleInput').value.trim() || 'Coming Soon',
    heading: document.getElementById('maintHeadingInput').value.trim() || "We're Working on Something Amazing",
    description: document.getElementById('maintDescInput').value.trim() || "Our website is currently undergoing improvements...",
    buttonText: document.getElementById('maintBtnTextInput').value.trim(),
    footerText: document.getElementById('maintFooterInput').value.trim() || "© 2026 Trump"
  };

  const descHtml = m.description.replace(/\n/g, '<br>');
  const btnHtml = m.buttonText ? `<a href="#" class="btn btn-gold" style="padding: 16px 36px; letter-spacing: 0.2em; font-size: 11px; text-decoration: none;">${escapeHtml(m.buttonText)}</a>` : '';

  const html = `
    <div style="background: var(--black); color: var(--white); min-height: 400px; display: flex; flex-direction: column; justify-content: center; align-items: center; text-align: center; padding: 20px; position: relative;">
      <div style="font-family: var(--font-serif); font-size: 32px; font-weight: 300; letter-spacing: 0.3em; margin-bottom: 24px; text-transform: uppercase; color: var(--white);">Trump</div>
      <h1 style="font-family: var(--font-serif); font-size: 24px; margin-bottom: 16px; color: var(--gold); max-width: 700px; line-height: 1.3;">${escapeHtml(m.heading)}</h1>
      <div style="font-family: var(--font-sans); font-size: 14px; color: var(--gray-500); line-height: 1.8; max-width: 550px; margin-bottom: 30px;">${descHtml}</div>
      ${btnHtml}
      <div style="position: absolute; bottom: 20px; font-size: 9px; letter-spacing: 0.2em; text-transform: uppercase; color: var(--gray-500);">${escapeHtml(m.footerText)}</div>
    </div>
  `;

  document.getElementById('modalTitle').textContent = `Preview: ${m.title}`;
  document.getElementById('modalBody').innerHTML = html;
  document.getElementById('modalOverlay').classList.add('open');
}

async function saveHomepageJson() {
  const raw = document.getElementById('homepageJson').value;
  let hp;
  try {
    hp = JSON.parse(raw);
  } catch {
    showToast('Invalid JSON');
    return;
  }
  fillImageLinesFromHomepage(hp);
  const r = await TrumpApi.adminSetSiteSetting('homepage', raw);
  if (!r.ok) showToast('Save failed');
  else {
    showToast('Homepage JSON saved');
    TrumpApi.writeLog('UPDATE_HOMEPAGE', 'site_settings', 'homepage', 'Admin updated homepage layout and content');
  }
}

async function saveContactPageJson() {
  const raw = document.getElementById('contactPageJson')?.value;
  if (raw == null) return;
  try {
    JSON.parse(raw);
  } catch {
    showToast('Invalid JSON');
    return;
  }
  const r = await TrumpApi.adminSetSiteSetting('contact_page', raw);
  if (!r.ok) showToast('Save failed');
  else {
    showToast('Contact page saved');
    TrumpApi.writeLog('UPDATE_CONTACT_PAGE', 'site_settings', 'contact_page', 'Admin updated contact page content');
  }
}

async function saveLegalReturnsJson() {
  const raw = document.getElementById('legalReturnsJson').value;
  try {
    JSON.parse(raw);
  } catch {
    showToast('Invalid JSON');
    return;
  }
  const r = await TrumpApi.adminSetSiteSetting('legal_returns', raw);
  if (!r.ok) showToast('Save failed');
  else {
    showToast('Legal JSON saved');
    TrumpApi.writeLog('UPDATE_LEGAL', 'site_settings', 'legal_returns', 'Admin updated legal/returns policy JSON');
  }
}

async function saveLegalReturnsBodySimple() {
  const simple = document.getElementById('legalReturnsBodySimple');
  const jsonTa = document.getElementById('legalReturnsJson');
  if (!simple || !jsonTa) return;
  let legalObj = {};
  try {
    legalObj = JSON.parse(jsonTa.value || '{}');
  } catch {
    showToast('Fix JSON first');
    return;
  }
  const lines = String(simple.value || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  legalObj.bodyHtml = lines.map((l) => `<p class="policy-text">${escapeHtml(l)}</p>`).join('');
  jsonTa.value = JSON.stringify(legalObj, null, 2);
  const r = await TrumpApi.adminSetSiteSetting('legal_returns', jsonTa.value);
  if (!r.ok) showToast('Save failed');
  else showToast('Policy text saved');
}

async function saveShippingAndMarquee() {
  const ship = document.getElementById('shipThreshold').value;
  const mq = document.getElementById('marqueeText').value;
  await TrumpApi.adminSetSiteSetting('shipping_free_threshold_egp', ship);
  await TrumpApi.setMarqueeText(mq);
  TrumpApi.writeLog('UPDATE_SETTINGS', 'site_settings', 'shipping_marquee', `Admin updated shipping threshold to ${ship} and marquee text`);
  showToast('Saved');
}

async function savePaymentWallets() {
  const telda = document.getElementById('walletTelda')?.value.trim() || '';
  const instapay = document.getElementById('walletInsta')?.value.trim() || '';
  const online = document.getElementById('walletOnline')?.value.trim() || '';

  const offers = {
    'Telda': {
      type: document.getElementById('teldaDiscType')?.value || 'none',
      value: Number(document.getElementById('teldaDiscValue')?.value) || 0
    },
    'InstaPay': {
      type: document.getElementById('instaDiscType')?.value || 'none',
      value: Number(document.getElementById('instaDiscValue')?.value) || 0
    },
    'Online Wallet': {
      type: document.getElementById('onlineDiscType')?.value || 'none',
      value: Number(document.getElementById('onlineDiscValue')?.value) || 0
    },
    'COD': {
      type: document.getElementById('codDiscType')?.value || 'none',
      value: Number(document.getElementById('codDiscValue')?.value) || 0
    }
  };

  const locks = {
    'Telda': document.getElementById('teldaMaxLimit')?.value ? Number(document.getElementById('teldaMaxLimit').value) : 0,
    'InstaPay': document.getElementById('instaMaxLimit')?.value ? Number(document.getElementById('instaMaxLimit').value) : 0,
    'Online Wallet': document.getElementById('onlineMaxLimit')?.value ? Number(document.getElementById('onlineMaxLimit').value) : 0,
    'COD': document.getElementById('codMaxLimit')?.value ? Number(document.getElementById('codMaxLimit').value) : 0
  };

  const r = await TrumpApi.adminSetSiteSetting('payment_wallets_json', JSON.stringify({ telda, instapay, online, offers, locks }));
  if (!r.ok) showToast('Save failed');
  else {
    showToast('Payment details & offers saved');
    TrumpApi.writeLog('UPDATE_PAYMENT_WALLETS', 'site_settings', 'payment_wallets', 'Admin updated payment details, discount offers and locks');
  }
}

let __shipEditorCfg = null;

async function initShippingPage() {
  const zc = await TrumpApi.fetchShippingZonesConfig();
  __shipEditorCfg = {
    defaultShippingEgp: Number(zc.defaultShippingEgp) >= 0 ? Number(zc.defaultShippingEgp) : 150,
    zones: Array.isArray(zc.zones) ? JSON.parse(JSON.stringify(zc.zones)) : [],
  };
  const ta = document.getElementById('shippingZonesJson');
  if (ta) {
    try {
      ta.value = JSON.stringify(__shipEditorCfg, null, 2);
    } catch (_) {
      ta.value = '';
    }
  }
  renderShippingVisualEditor();
}

function shipEditorAreaRow(zi, ai, a) {
  const eg =
    a.shippingEgp != null && Number(a.shippingEgp) >= 0 ? String(Number(a.shippingEgp)) : '';
  return `<tr data-azi="${zi}" data-aai="${ai}">
    <td><input class="form-input ship-a-id" value="${escapeHtml(a.id || '')}" /></td>
    <td><input class="form-input ship-a-name" value="${escapeHtml(a.name || '')}" /></td>
    <td><input class="form-input ship-a-egp" type="number" step="1" value="${escapeHtml(eg)}" placeholder="zone" style="width:70px" /></td>
    <td><input class="form-input ship-a-del" value="${escapeHtml(a.deliveryDays || '')}" placeholder="3-5 days" /></td>
    <td><button type="button" class="action-btn action-btn-del" onclick="shippingEditorRemoveArea(${zi},${ai})">×</button></td>
  </tr>`;
}

function shipEditorZoneHtml(zone, zi) {
  const areas = Array.isArray(zone.areas) ? zone.areas : [];
  const zeg = zone.shippingEgp != null && Number(zone.shippingEgp) >= 0 ? String(Number(zone.shippingEgp)) : '';
  return `<div class="ship-editor-zone" data-zidx="${zi}">
    <div class="ship-editor-zone-head">
      <div class="ship-editor-zone-fields">
        <div class="form-field" style="margin:0"><label class="form-label">Governorate ID</label><input class="form-input ship-z-id" value="${escapeHtml(zone.id || '')}" placeholder="cairo" /></div>
        <div class="form-field" style="margin:0"><label class="form-label">Name</label><input class="form-input ship-z-name" value="${escapeHtml(zone.name || '')}" placeholder="Cairo" /></div>
        <div class="form-field" style="margin:0"><label class="form-label">Zone EGP</label><input class="form-input ship-z-egp" type="number" step="1" value="${escapeHtml(zeg)}" placeholder="60" style="width:70px" /></div>
        <div class="form-field" style="margin:0"><label class="form-label">Delivery Estimate</label><input class="form-input ship-z-del" value="${escapeHtml(zone.deliveryDays || '')}" placeholder="3-7 days" /></div>
      </div>
      <button type="button" class="btn btn-outline ship-editor-remove-zone" onclick="shippingEditorRemoveZone(${zi})">Remove zone</button>
    </div>
    <table class="ship-editor-area-table">
      <thead><tr><th>City / area ID</th><th>Name</th><th>Shipping EGP</th><th>Delivery Estimate</th><th></th></tr></thead>
      <tbody>${areas.length ? areas.map((a, ai) => shipEditorAreaRow(zi, ai, a)).join('') : ''}</tbody>
    </table>
    <button type="button" class="btn btn-gold ship-editor-add-area" onclick="shippingEditorAddArea(${zi})">+ Add city / area</button>
  </div>`;
}

function renderShippingVisualEditor() {
  const el = document.getElementById('shippingEditorMount');
  if (!el || !__shipEditorCfg) return;
  const z = __shipEditorCfg.zones || [];
  el.innerHTML = `
    <div class="form-field" style="max-width:260px">
      <label class="form-label">Default shipping EGP (cart preview &amp; fallback)</label>
      <input type="number" class="form-input" id="shipEdDef" value="${Number(__shipEditorCfg.defaultShippingEgp) || 150}" />
    </div>
    <p style="font-size:11px;color:var(--gray-500);margin:12px 0 20px;line-height:1.55">Use <strong>Zone EGP</strong> as the default for that governorate. Optional <strong>Area shipping EGP</strong> overrides the zone price when the customer selects that city.</p>
    <div id="shipZonesWrap">${z.map((zone, zi) => shipEditorZoneHtml(zone, zi)).join('')}</div>
    <button type="button" class="btn btn-outline" style="margin-top:16px" onclick="shippingEditorAddZone()">+ Add governorate</button>`;
}

function shippingEditorSyncCfgFromDom() {
  const defEl = document.getElementById('shipEdDef');
  const def = defEl ? Number(defEl.value) : 150;
  __shipEditorCfg.defaultShippingEgp = Number.isFinite(def) && def >= 0 ? def : 150;
  const zones = [];
  document.querySelectorAll('.ship-editor-zone').forEach((zEl) => {
    const id = zEl.querySelector('.ship-z-id')?.value.trim() || '';
    const name = zEl.querySelector('.ship-z-name')?.value.trim() || id;
    const zegp = Number(zEl.querySelector('.ship-z-egp')?.value);
    const zdel = zEl.querySelector('.ship-z-del')?.value.trim();
    const areas = [];
    zEl.querySelectorAll('tbody tr').forEach((tr) => {
      const aid = tr.querySelector('.ship-a-id')?.value.trim() || '';
      const an = tr.querySelector('.ship-a-name')?.value.trim() || aid;
      const aegpRaw = tr.querySelector('.ship-a-egp')?.value.trim();
      const aegp = aegpRaw !== '' && Number(aegpRaw) >= 0 ? Number(aegpRaw) : undefined;
      const adel = tr.querySelector('.ship-a-del')?.value.trim();
      const row = { id: aid, name: an };
      if (aegp != null) row.shippingEgp = aegp;
      if (adel) row.deliveryDays = adel;
      if (aid) areas.push(row);
    });
    if (id) {
      const z = { id, name, areas: areas.length ? areas : [{ id: `${id}-1`, name: 'Area' }] };
      if (Number.isFinite(zegp) && zegp >= 0) z.shippingEgp = zegp;
      if (zdel) z.deliveryDays = zdel;
      zones.push(z);
    }
  });
  __shipEditorCfg.zones = zones;
}

function shippingEditorAddZone() {
  shippingEditorSyncCfgFromDom();
  __shipEditorCfg.zones.push({
    id: 'zone-' + Date.now().toString(36),
    name: 'New governorate',
    shippingEgp: 60,
    areas: [{ id: 'a1', name: 'City', shippingEgp: 60 }],
  });
  renderShippingVisualEditor();
}

function shippingEditorRemoveZone(zi) {
  shippingEditorSyncCfgFromDom();
  __shipEditorCfg.zones.splice(zi, 1);
  renderShippingVisualEditor();
}

function shippingEditorAddArea(zi) {
  shippingEditorSyncCfgFromDom();
  if (!__shipEditorCfg.zones[zi]) return;
  if (!Array.isArray(__shipEditorCfg.zones[zi].areas)) __shipEditorCfg.zones[zi].areas = [];
  __shipEditorCfg.zones[zi].areas.push({ id: 'area-' + Date.now().toString(36), name: 'New area' });
  renderShippingVisualEditor();
}

function shippingEditorRemoveArea(zi, ai) {
  shippingEditorSyncCfgFromDom();
  if (__shipEditorCfg.zones[zi] && __shipEditorCfg.zones[zi].areas) __shipEditorCfg.zones[zi].areas.splice(ai, 1);
  renderShippingVisualEditor();
}

async function saveShippingFromEditor() {
  shippingEditorSyncCfgFromDom();
  const payload = { defaultShippingEgp: __shipEditorCfg.defaultShippingEgp, zones: __shipEditorCfg.zones };
  const ta = document.getElementById('shippingZonesJson');
  if (ta) {
    try {
      ta.value = JSON.stringify(payload, null, 2);
    } catch (_) { }
  }
  const r = await TrumpApi.adminSetSiteSetting('shipping_zones_json', JSON.stringify(payload));
  if (!r.ok) showToast('Save failed');
  else {
    showToast('Shipping rates saved');
    TrumpApi.writeLog('UPDATE_SHIPPING', 'site_settings', 'shipping_zones_json', 'Admin updated shipping zones and delivery estimates');
  }
}

async function saveShippingZonesJson() {
  const raw = document.getElementById('shippingZonesJson')?.value || '';
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    showToast('Invalid JSON');
    return;
  }
  if (!parsed || typeof parsed !== 'object') {
    showToast('Invalid structure');
    return;
  }
  const r = await TrumpApi.adminSetSiteSetting('shipping_zones_json', JSON.stringify(parsed));
  if (!r.ok) showToast('Save failed');
  else {
    showToast('Shipping zones saved');
    __shipEditorCfg = {
      defaultShippingEgp: Number(parsed.defaultShippingEgp) >= 0 ? Number(parsed.defaultShippingEgp) : 150,
      zones: Array.isArray(parsed.zones) ? parsed.zones : [],
    };
    if (document.getElementById('shippingEditorMount')) renderShippingVisualEditor();
  }
}

function closeModal(e) {
  if (e && e.target !== document.getElementById('modalOverlay')) return;
  document.getElementById('modalOverlay').classList.remove('open');
}

function showAdminGate(bodyHtml) {
  const card = document.querySelector('#adminLogin .login-card');
  if (card) {
    card.innerHTML =
      '<div class="login-logo"><img src="pics/logo.jpg" alt="Trump" class="brand-logo-img" /></div><div class="login-sub">Admin Dashboard</div>' + bodyHtml;
  }
  document.getElementById('adminLogin').style.display = 'flex';
  document.getElementById('adminWrap').style.display = 'none';
}

document.addEventListener('DOMContentLoaded', async () => {
  try {
    await TrumpApi.init();
    if (!TrumpApi.isRemote()) {
      showAdminGate(
        '<p style="color:var(--gray-500);line-height:1.6">Configure <code style="color:var(--gold)">js/config.js</code> with your Supabase URL and anon key.</p>'
      );
      return;
    }

    let { data } = await TrumpApi.client.auth.getSession();
    if (!data.session) {
      const { data: ref } = await TrumpApi.client.auth.refreshSession();
      if (ref.session) data = ref;
    }
    if (!data.session) {
      return;
    }

    const uid = data.session.user.id;
    const prof = await TrumpApi.fetchMyProfile();
    if (!prof) {
      showAdminGate(
        '<p style="color:var(--gray-500);line-height:1.6;margin-bottom:20px">You are signed in, but no <strong>profiles</strong> row was found. Run the project SQL (trigger <code>handle_new_user</code>) or insert a profile for your user id in Supabase.</p>' +
        '<a class="btn btn-gold" href="profile.html" style="display:block;text-align:center;width:100%;padding:16px;text-decoration:none">Back to profile</a>'
      );
      return;
    }
    const isAdm = await TrumpApi.isAdminUid(uid);
    if (!isAdm) {
      showAdminGate(
        '<p style="color:var(--gray-500);line-height:1.6;margin-bottom:16px">This session is not treated as admin. The row in <strong>public.profiles</strong> for <em>this exact user id</em> must have <code style="color:var(--gold)">role</code> set to <code style="color:var(--gold)">admin</code> (same project as <code>js/config.js</code>).</p>' +
        '<p style="color:var(--gray-500);font-size:12px;margin-bottom:20px;word-break:break-all">Signed-in user id:<br><code style="color:var(--gold)">' +
        escapeHtml(uid) +
        '</code></p>' +
        '<p style="color:var(--gray-500);font-size:12px;margin-bottom:20px">SQL example: <code style="color:var(--gold)">update public.profiles set role = \'admin\' where id = \'…\';</code> then hard-refresh this page.</p>' +
        '<a class="btn btn-gold" href="login.html?return=admin.html" style="display:block;text-align:center;width:100%;padding:16px;text-decoration:none;margin-bottom:12px">Switch account</a>' +
        '<a href="profile.html" style="display:block;text-align:center;color:var(--gray-500);font-size:13px">Profile</a>'
      );
      return;
    }

    document.getElementById('adminLogin').style.display = 'none';
    document.getElementById('adminWrap').style.display = 'flex';

    if (!document.querySelector('.admin-mobile-toggle')) {
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'admin-mobile-toggle';
      toggle.innerHTML = `
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <line x1="3" y1="12" x2="21" y2="12"></line>
          <line x1="3" y1="6" x2="21" y2="6"></line>
          <line x1="3" y1="18" x2="21" y2="18"></line>
        </svg>
      `;
      toggle.onclick = () => {
        const side = document.querySelector('.admin-sidebar');
        const back = document.querySelector('.admin-mobile-backdrop');
        if (side && back) {
          const open = side.classList.toggle('open');
          back.classList.toggle('open', open);
        }
      };

      const back = document.createElement('div');
      back.className = 'admin-mobile-backdrop';
      back.onclick = () => {
        const side = document.querySelector('.admin-sidebar');
        if (side) side.classList.remove('open');
        back.classList.remove('open');
      };

      document.body.appendChild(toggle);
      document.body.appendChild(back);
    }

    let activeTab = 'dashboard';
    try {
      const hashTab = (location.hash || '').replace(/^#/, '').trim();
      if (hashTab && document.getElementById('page-' + hashTab)) {
        activeTab = hashTab;
      } else {
        activeTab = sessionStorage.getItem('admin_active_tab') || 'dashboard';
      }
    } catch (_) { }

    let tabEl = null;
    document.querySelectorAll('.admin-nav-item').forEach((item) => {
      const onclickAttr = item.getAttribute('onclick') || '';
      if (onclickAttr.includes(`showPage('${activeTab}'`) || onclickAttr.includes(`showPage("${activeTab}"`)) {
        tabEl = item;
      }
    });

    if (tabEl) {
      const parentSection = tabEl.closest('.admin-nav-section');
      if (parentSection) parentSection.classList.remove('collapsed');
      showPage(activeTab, tabEl);
    } else {
      showPage('dashboard', document.querySelector('.admin-nav-item'));
    }

    if (typeof TrumpApi.onRealtimeChange === 'function') {
      TrumpApi.onRealtimeChange((table, payload) => {
        console.log(`[Admin Realtime] Table '${table}' updated:`, payload);

        const activeTab = sessionStorage.getItem('admin_active_tab') || 'dashboard';

        if (table === 'orders' || table === 'products' || table === 'contact_messages') {
          updateNotificationBadge();
        }

        if (activeTab === 'dashboard') {
          initDashboard();
        } else if (activeTab === 'products' && (table === 'products' || table === 'categories')) {
          renderProductsTable(document.getElementById('pSearchInput')?.value || '');
        } else if (activeTab === 'orders' && (table === 'orders' || table === 'order_items')) {
          const activeTabBtn = document.querySelector('.admin-tab.active');
          const filter = activeTabBtn ? activeTabBtn.textContent.trim().toLowerCase() : 'all';
          const filterParam = filter === 'pending' ? 'Pending' : filter === 'processing' ? 'Processing' : filter === 'shipped' ? 'Shipped' : filter === 'delivered' ? 'Delivered' : filter === 'returned' ? 'Returned' : 'all';
          renderOrdersTable(filterParam);
        } else if (activeTab === 'users' && table === 'profiles') {
          renderUsersTable();
        } else if (activeTab === 'coupons' && table === 'coupons') {
          renderCouponsTable();
        } else if (activeTab === 'accounting' && (table === 'expenses' || table === 'orders')) {
          initAccounting();
        } else if (activeTab === 'analytics' && (table === 'analytics_events' || table === 'orders')) {
          scheduleLiveAnalyticsRefresh();
        } else if (activeTab === 'feedback' && table === 'feedbacks') {
          renderFeedbackAdminTable();
        } else if (activeTab === 'logs' && table === 'activity_logs') {
          renderLogsTable();
        } else if (activeTab === 'contact-admin' && (table === 'contact_messages' || table === 'site_settings')) {
          initContactAdmin();
        } else if ((activeTab === 'settings' || activeTab === 'payments') && (table === 'site_settings' || table === 'announcements' || table === 'navigation_links' || table === 'categories')) {
          initSettings();
        } else if (activeTab === 'notifications') {
          initNotifications();
        }
      });
    }
  } finally {
    initLoader();
  }
});

/* ── Feedback Admin ─────────────────────────────────────── */
async function renderFeedbackAdminTable() {
  const feedbacks = await TrumpApi.fetchFeedbacksAdmin();
  document.getElementById('feedbackTable').innerHTML = `
    <thead><tr><th>Author</th><th>Rating</th><th>Comment</th><th>Status</th><th>Hidden</th><th>Created</th><th>Actions</th></tr></thead>
    <tbody>${feedbacks.map(f => `
      <tr>
        <td>
          <div style="display:flex;align-items:center;gap:12px">
            ${f.image_url ? `<img src="${escapeHtml(f.image_url)}" class="product-thumb" / loading="lazy">` : '<div class="product-thumb" style="display:flex;align-items:center;justify-content:center;background:var(--gray-200);color:var(--gray-500);font-size:10px">No Img</div>'}
            <span style="font-weight:500;color:var(--white)">${escapeHtml(f.author_name)}</span>
          </div>
        </td>
        <td><div style="color:var(--gold);font-size:14px">${'★'.repeat(f.rating)}${'☆'.repeat(5 - f.rating)}</div></td>
        <td style="max-width:300px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;color:var(--gray-500)">${escapeHtml(f.comment)}</td>
        <td><span class="badge ${f.is_approved ? 'badge-green' : 'badge-yellow'}">${f.is_approved ? 'Approved' : 'Pending'}</span></td>
        <td><span class="badge ${f.is_hidden ? 'badge-red' : 'badge-gray'}">${f.is_hidden ? 'Hidden' : 'Visible'}</span></td>
        <td style="font-size:11px;color:var(--gray-500)">${new Date(f.created_at).toLocaleDateString()}</td>
        <td><div style="display:flex;gap:8px">
          <button class="action-btn" onclick="openFeedbackModal('${f.id}')">Edit</button>
          <button class="action-btn" onclick="toggleFeedbackApproval('${f.id}', ${!f.is_approved})">${f.is_approved ? 'Unapprove' : 'Approve'}</button>
          <button class="action-btn" onclick="toggleFeedbackHidden('${f.id}', ${!f.is_hidden})">${f.is_hidden ? 'Show' : 'Hide'}</button>
          <button class="action-btn action-btn-del" onclick="deleteFeedback('${f.id}')">Del</button>
        </div></td>
      </tr>
    `).join('')}</tbody>`;
}

async function toggleFeedbackApproval(id, flag) {
  const { ok, error } = await TrumpApi.adminToggleFeedbackApproval(id, flag);
  if (!ok) return showToast(error || 'Update failed');
  showToast('Feedback updated');
  renderFeedbackAdminTable();
}

async function toggleFeedbackHidden(id, flag) {
  const { ok, error } = await TrumpApi.adminToggleFeedbackHidden(id, flag);
  if (!ok) return showToast(error || 'Update failed');
  showToast('Feedback updated');
  renderFeedbackAdminTable();
}

async function deleteFeedback(id) {
  if (!confirm('Permanently delete this feedback?')) return;
  const { ok, error } = await TrumpApi.adminDeleteFeedback(id);
  if (!ok) return showToast(error || 'Delete failed');
  showToast('Feedback deleted');
  renderFeedbackAdminTable();
}

async function openFeedbackModal(id) {
  let f = { author_name: 'Admin', rating: 5, comment: '', is_approved: true };
  if (id) {
    const feedbacks = await TrumpApi.fetchFeedbacksAdmin();
    const found = feedbacks.find(x => x.id === id);
    if (found) f = found;
  }
  const html = `
    <form id="feedbackForm" onsubmit="saveAdminFeedback(event)">
      <input type="hidden" name="id" value="${f.id || ''}">
      <div class="form-field full"><label class="form-label">Author Name</label><input class="form-input" name="author_name" required value="${escapeHtml(f.author_name)}"></div>
      <div class="form-field full"><label class="form-label">Rating (1-5)</label><input class="form-input" type="number" name="rating" min="1" max="5" required value="${f.rating}"></div>
      <div class="form-field full"><label class="form-label">Comment</label><textarea class="form-textarea" name="comment" rows="3" required>${escapeHtml(f.comment)}</textarea></div>
      <div class="form-field full"><label class="form-label">Image URL (optional)</label><input class="form-input" name="image_url" value="${escapeHtml(f.image_url || '')}"></div>
      <div class="form-field full"><label class="form-label">Approved</label><select class="form-input" name="is_approved"><option value="true" ${f.is_approved ? 'selected' : ''}>Yes</option><option value="false" ${!f.is_approved ? 'selected' : ''}>No</option></select></div>
      <button class="btn btn-gold" style="width:100%;margin-top:12px">${f.id ? 'Update' : 'Save'} Feedback</button>
    </form>
  `;
  document.getElementById('modalTitle').textContent = f.id ? 'Edit Feedback' : 'Add Feedback';
  document.getElementById('modalBody').innerHTML = html;
  document.getElementById('modalOverlay').classList.add('open');
}

async function saveAdminFeedback(e) {
  e.preventDefault();
  const fd = new FormData(e.target);
  const data = {
    id: fd.get('id') || null,
    author_name: fd.get('author_name'),
    rating: fd.get('rating'),
    comment: fd.get('comment'),
    image_url: fd.get('image_url') || null,
    is_approved: fd.get('is_approved') === 'true'
  };
  const { ok, error } = await TrumpApi.adminSaveFeedback(data);
  if (!ok) return showToast(error || 'Failed to save');
  showToast(data.id ? 'Feedback updated' : 'Feedback saved');
  closeModal();
  renderFeedbackAdminTable();
}

/* ── Activity Logs Admin ────────────────────────────────── */
async function renderLogsTable(filter = 'all') {
  const logs = await TrumpApi.fetchLogs(200, filter);
  document.getElementById('logsTable').innerHTML = `
    <thead><tr><th>Action</th><th>Actor</th><th>Entity</th><th>ID</th><th>Timestamp</th><th>Details</th></tr></thead>
    <tbody>${logs.map(l => {
    const actorName = l.profiles?.full_name || l.actor_name || l.actor_id || 'System';
    const actionClass = l.action.includes('INSERT') ? 'badge-green' : l.action.includes('UPDATE') ? 'badge-blue' : l.action.includes('DELETE') ? 'badge-red' : 'badge-gray';
    return `
      <tr>
        <td><span class="badge ${actionClass}" style="text-transform:uppercase;font-size:10px">${escapeHtml(l.action)}</span></td>
        <td style="font-size:13px;color:var(--white)">${escapeHtml(actorName)}</td>
        <td style="font-size:11px;color:var(--gray-500);text-transform:capitalize">${escapeHtml(l.entity || '—')}</td>
        <td style="font-size:11px;font-family:monospace;color:var(--gray-500)">${escapeHtml(l.entity_id || '—')}</td>
        <td style="font-size:11px;color:var(--gray-500)">${new Date(l.created_at).toLocaleString()}</td>
        <td style="font-size:12px;color:var(--white);max-width:250px;overflow:hidden;text-overflow:ellipsis" title="${escapeHtml(l.detail || '')}">${escapeHtml(l.detail || '—')}</td>
      </tr>
    `}).join('')}</tbody>`;
}

/* ── Notifications & Alerts ──────────────────────────────── */

async function getNotificationsList() {
  const alerts = [];
  try {
    // 1. Low stock products
    const products = await TrumpApi.fetchProducts();
    const lowStockThreshold = 3;

    products.forEach(p => {
      let totalStock = p.stock || 0;
      let sizeStocks = p.sizeStocks || {};

      if (Object.keys(sizeStocks).length > 0) {
        Object.entries(sizeStocks).forEach(([sz, st]) => {
          if (st > 0 && st <= lowStockThreshold) {
            alerts.push({ id: `low-${p.id}-${sz}`, type: 'warning', icon: '⚠️', title: 'Low Stock', message: `${p.name} (Size: ${sz}) has only ${st} item(s) left.`, link: 'products' });
          } else if (st === 0 && p.sizes && p.sizes.includes(sz)) {
            alerts.push({ id: `out-${p.id}-${sz}`, type: 'danger', icon: '🚨', title: 'Out of Stock', message: `${p.name} (Size: ${sz}) is out of stock!`, link: 'products' });
          }
        });
      } else {
        if (totalStock > 0 && totalStock <= lowStockThreshold) {
          alerts.push({ id: `low-${p.id}`, type: 'warning', icon: '⚠️', title: 'Low Stock', message: `${p.name} has only ${totalStock} item(s) left.`, link: 'products' });
        } else if (totalStock === 0) {
          alerts.push({ id: `out-${p.id}`, type: 'danger', icon: '🚨', title: 'Out of Stock', message: `${p.name} is entirely out of stock!`, link: 'products' });
        }
      }
    });

    // 2. Pending Orders
    const orders = await TrumpApi.fetchOrders();
    const pendingOrders = orders.filter(o => o.status === 'Pending');
    if (pendingOrders.length > 0) {
      alerts.push({ id: `pending-orders-${pendingOrders.length}`, type: 'info', icon: '📦', title: 'Pending Orders', message: `You have ${pendingOrders.length} pending order(s) waiting for processing.`, link: 'orders' });
    }

    // 3. Unread Messages (recent 3 days)
    if (TrumpApi.fetchContactMessages) {
      const messages = await TrumpApi.fetchContactMessages();
      const threeDaysAgo = new Date(Date.now() - 3 * 86400000);
      const recentMessages = messages.filter(m => new Date(m.created_at) > threeDaysAgo);
      if (recentMessages.length > 0) {
        alerts.push({ id: `messages-${recentMessages.length}`, type: 'info', icon: '✉️', title: 'New Messages', message: `You have ${recentMessages.length} contact message(s) in the last 3 days.`, link: 'contact-admin' });
      }
    }

  } catch (e) {
    console.error('Error fetching notifications:', e);
  }
  return alerts;
}

async function initNotifications() {
  const tb = document.getElementById('notificationsTable');
  if (!tb) return;

  tb.innerHTML = '<tbody><tr><td style="padding:20px;color:var(--gray-500);font-size:13px;text-align:center;">Loading alerts...</td></tr></tbody>';

  const allAlerts = await getNotificationsList();

  // Filter out dismissed alerts stored in localStorage
  const dismissed = JSON.parse(localStorage.getItem('Trump_dismissed_alerts') || '[]');
  const alerts = allAlerts.filter(a => !dismissed.includes(a.id));

  // Update badge with non-dismissed count
  const badge = document.getElementById('navBadgeNotifications');
  if (badge) {
    if (alerts.length > 0) { badge.textContent = alerts.length; badge.style.display = 'inline-block'; }
    else { badge.style.display = 'none'; }
  }

  if (alerts.length === 0) {
    tb.innerHTML = '<tbody><tr><td style="padding:40px 20px;color:var(--gray-500);font-size:13px;text-align:center;">🎉 All good! No active alerts at the moment.</td></tr></tbody>';
    return;
  }

  const borderColors = { 'danger': '#e53e3e', 'warning': '#f59e0b', 'info': '#3182ce' };

  tb.innerHTML = `<tbody>${alerts.map((a) => {
    return `<tr id="alert-row-${a.id}" style="border-bottom:1px solid var(--gray-200); transition:background 0.2s; opacity:1;" onmouseover="this.style.background='rgba(255,255,255,0.03)'" onmouseout="this.style.background='transparent'">
      <td style="padding:16px 20px; width:50px; font-size:24px; text-align:center;">${a.icon}</td>
      <td style="padding:16px 20px; cursor:pointer;" onclick="showPage('${a.link}')">
        <div style="font-weight:600; color:${borderColors[a.type]}; font-size:13px; margin-bottom:4px;">${escapeHtml(a.title)}</div>
        <div style="color:var(--white); font-size:14px; line-height:1.4;">${escapeHtml(a.message)}</div>
      </td>
      <td style="padding:16px 20px; text-align:right; white-space:nowrap;">
        <button class="btn btn-outline" style="font-size:10px; padding:6px 12px; margin-right:6px;" onclick="showPage('${a.link}')">View</button>
        <button class="btn btn-gold" style="font-size:10px; padding:6px 12px;" onclick="dismissAlert('${a.id}')">✓ Mark Read</button>
      </td>
    </tr>`;
  }).join('')}</tbody>`;
}

function dismissAlert(alertId) {
  // Animate row out
  const row = document.getElementById('alert-row-' + alertId);
  if (row) {
    row.style.transition = 'opacity 0.4s, max-height 0.4s';
    row.style.opacity = '0';
    setTimeout(() => { row.style.display = 'none'; }, 420);
  }
  // Save to localStorage
  const dismissed = JSON.parse(localStorage.getItem('Trump_dismissed_alerts') || '[]');
  if (!dismissed.includes(alertId)) dismissed.push(alertId);
  // Keep only last 200 dismissals to avoid bloat
  if (dismissed.length > 200) dismissed.splice(0, dismissed.length - 200);
  localStorage.setItem('Trump_dismissed_alerts', JSON.stringify(dismissed));
  // Update badge
  const badge = document.getElementById('navBadgeNotifications');
  if (badge) {
    const current = parseInt(badge.textContent) || 0;
    const newCount = Math.max(0, current - 1);
    if (newCount > 0) { badge.textContent = newCount; }
    else { badge.style.display = 'none'; }
  }
}

async function updateNotificationBadge() {
  const badge = document.getElementById('navBadgeNotifications');
  if (!badge) return;
  const allAlerts = await getNotificationsList();
  const dismissed = JSON.parse(localStorage.getItem('Trump_dismissed_alerts') || '[]');
  const active = allAlerts.filter(a => !dismissed.includes(a.id));
  if (active.length > 0) {
    badge.textContent = active.length;
    badge.style.display = 'inline-block';
  } else {
    badge.style.display = 'none';
  }
}

// Start polling badge immediately and every 2 minutes
setTimeout(updateNotificationBadge, 2000);
setInterval(updateNotificationBadge, 120000);
