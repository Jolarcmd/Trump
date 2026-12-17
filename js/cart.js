let appliedCoupon = null;
let __couponsCache = [];
let __cartUi = {};
let __shipFree = 2000;
let __checkoutWallets = { telda: '', instapay: '' };
let __checkoutZonesCfg = { zones: [], defaultShippingEgp: 150 };
let __checkoutShipEgp = 150;
let __cartPreviewShipEgp = 150;
let __checkoutPrefetch = null;

function prefetchCheckoutContext() {
  if (!__checkoutPrefetch) {
    __checkoutPrefetch = Promise.all([
      TrumpApi.fetchMyProfile().catch(() => null),
      TrumpApi.getSessionUser().catch(() => null),
      TrumpApi.fetchPaymentWallets().catch(() => ({ telda: '', instapay: '' })),
      TrumpApi.fetchShippingZonesConfig().catch(() => ({ zones: [], defaultShippingEgp: 150 })),
    ]).then(([user, sessionUser, wallets, zonesCfg]) => ({
      user,
      sessionUser,
      wallets,
      zonesCfg,
    }));
  }
  return __checkoutPrefetch;
}

document.addEventListener('DOMContentLoaded', async () => {
  initLoader();
  renderCart();
  const ok = await mountStandardShell('');
  if (!ok) return;
  prefetchCheckoutContext();
  const hp = await TrumpApi.fetchHomepageJson();
  __cartUi = hp.ui || {};
  __shipFree = await TrumpApi.fetchShippingFreeThresholdEgp();
  __couponsCache = await TrumpApi.fetchCoupons();
  const zc = await TrumpApi.fetchShippingZonesConfig();
  __cartPreviewShipEgp = Number(zc.defaultShippingEgp) >= 0 ? Number(zc.defaultShippingEgp) : 150;
  const prods = await TrumpApi.fetchProducts();
  Cart.syncStockFromCatalog(prods);
  renderCart();
  renderCartSuggestions(prods);

  if (typeof TrumpApi.onRealtimeChange === 'function') {
    TrumpApi.onRealtimeChange(async (table, payload) => {
      if (table === 'products' || table === 'product_images') {
        const updatedProds = await TrumpApi.fetchProducts();
        Cart.syncStockFromCatalog(updatedProds);
        renderCart();
        renderCartSuggestions(updatedProds);
      } else if (table === 'coupons') {
        __couponsCache = await TrumpApi.fetchCoupons();
        renderCart();
      } else if (table === 'site_settings') {
        const key = payload?.new?.key || payload?.old?.key;
        if (key === 'shipping_free_threshold_egp' || key === 'shipping_zones_json' || key === 'payment_wallets_json' || key === 'homepage') {
          __shipFree = await TrumpApi.fetchShippingFreeThresholdEgp();
          const zc2 = await TrumpApi.fetchShippingZonesConfig();
          __cartPreviewShipEgp = Number(zc2.defaultShippingEgp) >= 0 ? Number(zc2.defaultShippingEgp) : 150;
          __checkoutZonesCfg = zc2;
          __checkoutWallets = await TrumpApi.fetchPaymentWallets();
          __checkoutPrefetch = null;
          renderCart();
        }
      }
    });
  }
});

function renderCartSuggestions(allProducts) {
  const container = document.getElementById('cartContent');
  if (!container || !allProducts || !allProducts.length) return;

  const cartItems = Cart.get();
  const cartIds = cartItems.map(i => String(i.productId));
  const cartCategories = [...new Set(cartItems.map(i => {
    const p = allProducts.find(x => String(x.id) === String(i.productId));
    return p ? p.category : null;
  }).filter(Boolean))];

  // Filter products: prefer same category, exclude already in cart
  let suggestions = allProducts.filter(p => !cartIds.includes(String(p.id)) && p.visibility !== 'private');

  if (cartCategories.length > 0) {
    const catMatches = suggestions.filter(p => cartCategories.includes(p.category));
    if (catMatches.length >= 2) {
      suggestions = catMatches; // Use only category matches if we have enough
    }
  }

  // Shuffle and pick 4
  suggestions = suggestions.sort(() => 0.5 - Math.random()).slice(0, 4);

  if (suggestions.length === 0) return;

  const html = `
    <div class="cart-suggestions-section" style="margin-top:60px">
      <style>
        .cart-suggestions-grid {
          display: flex;
          overflow-x: auto;
          gap: 16px;
          padding-bottom: 12px;
          -webkit-overflow-scrolling: touch;
          scrollbar-width: none;
        }
        .cart-suggestions-grid::-webkit-scrollbar { display: none; }
        .suggestion-card {
          text-decoration: none;
          display: block;
          flex: 0 0 140px;
          width: 140px;
        }
        @media (min-width: 768px) {
          .cart-suggestions-grid {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
            overflow-x: visible;
          }
          .suggestion-card {
            flex: unset;
            width: auto;
          }
        }
      </style>
      <h3 style="font-family:var(--font-serif);font-size:20px;color:var(--white);margin-bottom:24px;border-bottom:1px solid var(--gray-200);padding-bottom:12px">You May Also Like</h3>
      <div class="cart-suggestions-grid">
        ${suggestions.map(p => `
          <a href="product.html?id=${escapeHtml(p.id)}" class="suggestion-card">
            <div style="background:var(--gray-200);aspect-ratio:3/4;overflow:hidden;margin-bottom:12px;border-radius:4px;">
              <img src="${escapeHtml(p.image || (p.images && p.images[0]) || '')}" style="width:100%;height:100%;object-fit:cover" alt="${escapeHtml(p.name)}" loading="lazy">
            </div>
            <div style="font-size:13px;color:var(--white);font-weight:500;margin-bottom:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(p.name)}</div>
            <div style="font-family:var(--font-serif);color:var(--gold);font-size:13px">${formatPrice(p.price)}</div>
          </a>
        `).join('')}
      </div>
    </div>
  `;

  // Append suggestions if not already there
  let suggEl = document.getElementById('cartSuggestionsMount');
  if (!suggEl) {
    suggEl = document.createElement('div');
    suggEl.id = 'cartSuggestionsMount';
    container.parentNode.insertBefore(suggEl, container.nextSibling);
  }
  suggEl.innerHTML = html;
}



function renderCart() {
  const items = Cart.get();
  const container = document.getElementById('cartContent');
  if (!container) return;
  document.getElementById('cartMeta').textContent = `${Cart.count()} item${Cart.count() !== 1 ? 's' : ''}`;

  if (!items.length) {
    const t = __cartUi.cartEmptyTitle || '';
    const b = __cartUi.cartEmptyBody || '';
    const cta = __cartUi.cartEmptyCtaLabel || '';
    const href = escapeHtml(__cartUi.cartEmptyCtaHref || 'shop.html');
    container.innerHTML = `
      <div class="cart-empty">
        <div class="cart-empty-icon">∅</div>
        <h2>${escapeHtml(t)}</h2>
        <p>${escapeHtml(b)}</p>
        <a href="${href}" class="btn btn-primary">${escapeHtml(cta)}</a>
      </div>`;
    return;
  }

  const subtotal = Cart.total();
  const discount = appliedCoupon
    ? appliedCoupon.type === 'percent'
      ? Math.round((subtotal * appliedCoupon.value) / 100)
      : appliedCoupon.value
    : 0;
  // Shipping is zone-based and finalised in the checkout modal — do not add it to the cart preview total
  const total = subtotal - discount;

  const sumTitle = escapeHtml(__cartUi.summaryTitle || '');
  const couponPh = escapeHtml(__cartUi.couponPlaceholder || '');
  const applyLbl = escapeHtml(__cartUi.couponApplyLabel || 'Apply');
  const secure = escapeHtml(__cartUi.secureNote || '');

  container.innerHTML = `
    <div class="cart-layout">
      <div class="cart-items">
        <div class="cart-header"><span>Product</span><span>Price</span><span>Quantity</span><span></span></div>
        ${items
      .map((item, i) => {
        const k = JSON.stringify(item.key);
        return `
          <div class="cart-item" style="animation-delay:${i * 0.08}s">
            <div class="cart-item-product">
              <img class="cart-item-img" src="${escapeHtml(item.image)}" alt="${escapeHtml(item.name)}" / loading="lazy">
              <div class="cart-item-details">
                <div class="cart-item-name">${escapeHtml(item.name)}</div>
                <div class="cart-item-size">Size: ${escapeHtml(item.size)}</div>
              </div>
            </div>
            <div class="cart-item-price">${formatPrice(item.price)}</div>
            <div class="qty-control">
              <button type="button" class="qty-btn" onclick='changeQty(${k}, -1)'>−</button>
              <span class="qty-num">${item.qty}</span>
              <button type="button" class="qty-btn" onclick='changeQty(${k}, 1)'>+</button>
            </div>
            <button type="button" class="remove-btn" onclick='removeItem(${k})'>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M18 6 6 18M6 6l12 12"/></svg>
            </button>
          </div>`;
      })
      .join('')}
        <div style="margin-top:24px">
          <a href="shop.html" class="btn btn-ghost" style="font-size:11px;letter-spacing:.2em">← Continue Shopping</a>
        </div>
      </div>

      <div class="cart-summary">
        <div class="summary-title">${sumTitle}</div>
        <div class="coupon-form">
          <input class="coupon-input" id="couponInput" type="text" placeholder="${couponPh}" />
          <button type="button" class="btn btn-primary" onclick="applyCoupon()" style="padding:12px 20px;font-size:11px;">${applyLbl}</button>
        </div>
        <div id="couponMsg"></div>
        <div class="summary-row"><span>Subtotal</span><span>${formatPrice(subtotal)}</span></div>
        ${discount > 0 ? `<div class="summary-row" style="color:#8fd9a8"><span>Discount (${escapeHtml(appliedCoupon.code)})</span><span>−${formatPrice(discount)}</span></div>` : ''}
        <div class="summary-divider"></div>
        <div class="summary-row total"><span>Total</span><span>${formatPrice(total)}</span></div>
        <button type="button" class="btn btn-primary checkout-btn" onclick="openCheckoutModal()">Proceed to Checkout</button>
        <p class="secure-note">${secure}</p>
      </div>
    </div>`;
}

function changeQty(key, delta) {
  const item = Cart.get().find((i) => i.key === key);
  if (!item) return;
  Cart.updateQty(key, item.qty + delta);
  renderCart();
}

function removeItem(key) {
  Cart.remove(key);
  renderCart();
  showToast('Item removed from cart');
}

async function applyCoupon() {
  const code = document.getElementById('couponInput').value.trim().toUpperCase();
  let coupons = __couponsCache;
  if (!coupons || !coupons.length) {
    coupons = await TrumpApi.fetchCoupons();
    __couponsCache = coupons || [];
  }
  const coupon = coupons.find((c) => c.code === code);
  const msg = document.getElementById('couponMsg');
  if (!coupon) {
    msg.textContent = 'Invalid coupon code.';
    msg.className = 'error';
    return;
  }
  if (new Date(coupon.expiry) < new Date()) {
    msg.textContent = 'This coupon has expired.';
    msg.className = 'error';
    return;
  }
  if (coupon.uses >= coupon.maxUses) {
    msg.textContent = 'Coupon usage limit reached.';
    msg.className = 'error';
    return;
  }
  if (coupon.product_id) {
    const hasRequiredProduct = Cart.get().some(item => String(item.productId) === String(coupon.product_id));
    if (!hasRequiredProduct) {
      msg.textContent = 'This coupon requires a specific product in your cart.';
      msg.className = 'error';
      return;
    }
  }
  appliedCoupon = coupon;
  const discText = coupon.type === 'percent' ? `${coupon.value}% off` : `EGP ${coupon.value} off`;
  msg.textContent = `✓ Coupon applied — ${discText}`;
  msg.className = 'success';
  renderCart();
}

function computeTotals() {
  const subtotal = Cart.total();
  const discount = appliedCoupon
    ? appliedCoupon.type === 'percent'
      ? Math.round((subtotal * appliedCoupon.value) / 100)
      : appliedCoupon.value
    : 0;
  const shipping = subtotal >= __shipFree ? 0 : __cartPreviewShipEgp;
  const total = subtotal - discount + shipping;
  return { subtotal, discount, shipping, total };
}

function computeCheckoutModalTotals() {
  const subtotal = Cart.total();
  let couponDiscount = appliedCoupon
    ? appliedCoupon.type === 'percent'
      ? Math.round((subtotal * appliedCoupon.value) / 100)
      : appliedCoupon.value
    : 0;

  let payDiscount = 0;
  const payMethodEl = document.getElementById('chkPayMethod');
  const payMethod = payMethodEl ? payMethodEl.value : '';
  if (payMethod && __checkoutWallets && __checkoutWallets.offers) {
    let offerKey = payMethod;
    if (payMethod === 'Cash on Delivery') offerKey = 'COD';
    const offer = __checkoutWallets.offers[offerKey];
    if (offer && offer.type && offer.type !== 'none' && offer.value > 0) {
      if (offer.type === 'percentage') {
        payDiscount = Math.round((subtotal * offer.value) / 100);
      } else if (offer.type === 'fixed') {
        payDiscount = Number(offer.value) || 0;
      }
    }
  }

  const shipping = subtotal >= __shipFree ? 0 : __checkoutShipEgp;
  const discount = couponDiscount + payDiscount;
  const total = Math.max(0, subtotal - discount + shipping);
  return { subtotal, discount, couponDiscount, payDiscount, shipping, total };
}

function syncCheckoutShipFromSelection() {
  const gsel = document.getElementById('chkGov');
  const asel = document.getElementById('chkArea');
  const govId = gsel && gsel.value ? gsel.value : '';
  const areaId = asel && asel.value ? asel.value : '';
  __checkoutShipEgp = computeShippingEgpForLocation(__checkoutZonesCfg, govId, areaId);
}

function fillCheckoutAreas() {
  const gsel = document.getElementById('chkGov');
  const asel = document.getElementById('chkArea');
  if (!gsel || !asel) return;
  const z = (__checkoutZonesCfg.zones || []).find((x) => String(x.id) === String(gsel.value));
  const areas = z && Array.isArray(z.areas) ? z.areas : [];
  asel.innerHTML = areas
    .map((a) => `<option value="${escapeHtml(String(a.id))}">${escapeHtml(a.name || a.id)}</option>`)
    .join('');
}

function refreshCheckoutPaymentHint() {
  const box = document.getElementById('chkWalletBox');
  const txt = document.getElementById('chkWalletText');
  if (!box || !txt) return;
  const pay = document.getElementById('chkPayMethod')?.value || '';
  if (pay === 'Telda' && __checkoutWallets.telda) {
    box.style.display = 'block';
    txt.textContent = __checkoutWallets.telda;
    return;
  }
  if (pay === 'InstaPay' && __checkoutWallets.instapay) {
    box.style.display = 'block';
    txt.textContent = __checkoutWallets.instapay;
    return;
  }
  if (pay === 'Online Wallet' && __checkoutWallets.online) {
    box.style.display = 'block';
    txt.textContent = __checkoutWallets.online;
    return;
  }
  box.style.display = 'none';
  txt.textContent = '';
}

function refreshCheckoutTotalsDisplay() {
  const t = computeCheckoutModalTotals();
  const sub = document.getElementById('chkSubDisplay');
  const tot = document.getElementById('chkTotalDisplay');
  const ship = document.getElementById('chkShipDisplay');
  const shipSub = document.getElementById('chkShipSub');
  const discWrap = document.getElementById('chkDiscWrap');
  const discAmt = document.getElementById('chkDiscDisplay');
  const discLbl = document.getElementById('chkDiscLabel');
  const zones = __checkoutZonesCfg.zones || [];
  const g = document.getElementById('chkGov');
  const a = document.getElementById('chkArea');
  const govName = g?.selectedOptions[0]?.text?.trim() || '';
  const areaName = a?.selectedOptions[0]?.text?.trim() || '';
  if (sub) sub.textContent = formatPrice(t.subtotal);
  if (tot) tot.textContent = formatPrice(t.total);
  if (ship) {
    if (zones.length) {
      const rate = Number(__checkoutShipEgp) || 0;
      if (t.shipping === 0 && rate > 0) {
        ship.textContent = 'Free';
        if (shipSub) {
          shipSub.style.display = 'block';
          const loc = areaName ? `${govName} · ${areaName}` : govName || 'Zone';
          shipSub.textContent = `Zone rate ${formatPrice(rate)} (${loc}) — waived (orders over ${formatPrice(__shipFree)}).`;
        }
      } else if (t.shipping === 0 && rate === 0) {
        ship.textContent = 'Free';
        if (shipSub) {
          shipSub.style.display = 'block';
          shipSub.textContent = areaName ? `Delivery: ${govName} · ${areaName}` : govName || '';
        }
      } else {
        ship.textContent = formatPrice(t.shipping);
        if (shipSub) {
          shipSub.style.display = 'block';
          const loc = areaName ? `${govName} · ${areaName}` : govName || '';
          shipSub.textContent = loc ? `Delivery: ${loc}` : `Zone rate ${formatPrice(rate)}`;
        }
      }
    } else {
      ship.textContent = t.shipping === 0 ? 'Free' : formatPrice(t.shipping);
      if (shipSub) {
        shipSub.style.display = 'none';
        shipSub.textContent = '';
      }
    }
  }
  const couponDiscWrap = document.getElementById('chkCouponDiscWrap');
  const couponDiscAmt = document.getElementById('chkCouponDiscDisplay');
  const couponDiscLbl = document.getElementById('chkCouponDiscLabel');
  if (couponDiscWrap && couponDiscAmt && couponDiscLbl) {
    if (t.couponDiscount > 0 && appliedCoupon) {
      couponDiscWrap.style.display = '';
      couponDiscLbl.textContent = `Coupon (${appliedCoupon.code})`;
      couponDiscAmt.textContent = `−${formatPrice(t.couponDiscount)}`;
    } else {
      couponDiscWrap.style.display = 'none';
    }
  }

  const payDiscWrap = document.getElementById('chkPayDiscWrap');
  const payDiscAmt = document.getElementById('chkPayDiscDisplay');
  const payDiscLbl = document.getElementById('chkPayDiscLabel');
  if (payDiscWrap && payDiscAmt && payDiscLbl) {
    if (t.payDiscount > 0) {
      payDiscWrap.style.display = '';
      const pay = document.getElementById('chkPayMethod')?.value || '';
      payDiscLbl.textContent = `${pay} Offer`;
      payDiscAmt.textContent = `−${formatPrice(t.payDiscount)}`;
    } else {
      payDiscWrap.style.display = 'none';
    }
  }
}

function readCheckoutAddress() {
  const zones = __checkoutZonesCfg.zones || [];
  if (!zones.length) {
    return document.getElementById('chkAddress')?.value.trim() || '';
  }
  const g = document.getElementById('chkGov');
  const a = document.getElementById('chkArea');
  const d = document.getElementById('chkDetail');
  const govName = g?.selectedOptions[0]?.text?.trim() || '';
  const areaName = a?.selectedOptions[0]?.text?.trim() || '';
  const detail = d?.value.trim() || '';
  if (!detail) return '';
  return [govName, areaName, detail].filter(Boolean).join(' — ');
}

async function openCheckoutModal() {
  if (!Cart.count()) return;
  const { user, sessionUser, wallets, zonesCfg } = await prefetchCheckoutContext();
  const isGuestCheckout = !user;
  __checkoutWallets = wallets;
  __checkoutZonesCfg = zonesCfg;
  const zones = __checkoutZonesCfg.zones || [];
  if (zones.length) {
    __checkoutShipEgp = Number(zones[0].shippingEgp) >= 0 ? Number(zones[0].shippingEgp) : Number(__checkoutZonesCfg.defaultShippingEgp) || 150;
  } else {
    __checkoutShipEgp = Number(__checkoutZonesCfg.defaultShippingEgp) || 150;
  }

  const offers = wallets.offers || {};
  const locks = wallets.locks || {};
  const subtotal = Cart.total();

  function getOfferText(key) {
    const offer = offers[key];
    if (offer && offer.type && offer.type !== 'none' && offer.value > 0) {
      if (offer.type === 'percentage') {
        return ` (${offer.value}% Off)`;
      } else if (offer.type === 'fixed') {
        return ` (EGP ${offer.value} Off)`;
      }
    }
    return '';
  }

  function getPaymentOptionHtml(key, icon, label) {
    const lockLimit = Number(locks[key]) || 0;
    if (lockLimit > 0 && subtotal > lockLimit) {
      return `
        <div class="custom-option disabled" data-value="${key}" style="opacity:0.45;pointer-events:none">
          <span>${icon} ${label}</span>
          <span class="option-right" style="color:#ff4d4d;font-size:12px;font-weight:600">🔒 Locked</span>
        </div>`;
    }
    const offerText = getOfferText(key);
    return `
      <div class="custom-option" data-value="${key}">
        <span>${icon} ${label}</span>
        <span class="option-right">${offerText || ''}</span>
      </div>`;
  }

  const instapayOptionHtml = getPaymentOptionHtml('InstaPay', '💸', 'InstaPay');
  const teldaOptionHtml = getPaymentOptionHtml('Telda', '💳', 'Telda');
  const onlineOptionHtml = getPaymentOptionHtml('Online Wallet', '📱', 'Online Wallet');
  const codOptionHtml = getPaymentOptionHtml('COD', '📦', 'Cash on Delivery (COD)');

  const chkTitle = escapeHtml(__cartUi.checkoutTitle || 'Checkout');
  const chkLead = escapeHtml(__cartUi.checkoutLead || '');
  const placeLbl = escapeHtml(__cartUi.checkoutSubmitLabel || 'Place order');
  const cancelLbl = escapeHtml(__cartUi.checkoutCancelLabel || 'Cancel');
  const contactBlock = isGuestCheckout
    ? `<div class="form-row">
        <label for="chkGuestUsername">Username *</label>
        <input id="chkGuestUsername" type="text" required autocomplete="username" placeholder="How we should address you" />
      </div>
      <div class="form-row">
        <label for="chkGuestPhone">Phone number *</label>
        <input id="chkGuestPhone" type="tel" required placeholder="01xxxxxxxxx" />
      </div>
      <div class="form-row">
        <label for="chkGuestEmail">Email *</label>
        <input id="chkGuestEmail" type="email" required placeholder="you@example.com" />
      </div>`
    : `<div class="form-row">
        <label for="chkPhone">Phone number *</label>
        <input id="chkPhone" type="tel" required placeholder="01xxxxxxxxx" value="${escapeHtml(user.phone || '')}" />
      </div>`;

  const govBlock =
    zones.length > 0
      ? `<div class="form-row">
          <label for="chkGov">Governorate *</label>
          <select id="chkGov" required>${zones
        .map((z) => `<option value="${escapeHtml(String(z.id))}">${escapeHtml(z.name || z.id)}</option>`)
        .join('')}</select>
        </div>
        <div class="form-row">
          <label for="chkArea">Area *</label>
          <select id="chkArea" required></select>
        </div>
        <div class="form-row">
          <label for="chkDetail">Street, building, phone for courier *</label>
          <textarea id="chkDetail" required placeholder="Building, floor, landmark, phone…"></textarea>
        </div>`
      : `<div class="form-row">
          <label for="chkAddress">Full delivery address *</label>
          <textarea id="chkAddress" required placeholder="Street, building, city, phone for courier"></textarea>
        </div>`;

  const old = document.getElementById('checkoutOverlay');
  if (old) old.remove();

  const overlay = document.createElement('div');
  overlay.id = 'checkoutOverlay';
  overlay.className = 'modal-overlay-checkout';
  overlay.innerHTML = `
      <div class="checkout-modal checkout-modal-wide" role="dialog" aria-labelledby="chkTitle">
        <h2 id="chkTitle">${chkTitle}</h2>
        <p class="checkout-lead">${chkLead}</p>
        ${contactBlock}
        ${govBlock}
        <div class="form-row">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
            <label style="margin:0">Payment Method *</label>
            <span id="chkPayMethodOffer" style="color:var(--gold);font-size:11.5px;font-weight:600;display:none;letter-spacing:0.02em"></span>
          </div>
          
          <div class="custom-select-wrapper" id="customPaySelect">
            <div class="custom-select-trigger">
              <span id="customPayTriggerText">— Select payment method —</span>
              <div class="arrow"></div>
            </div>
            <div class="custom-options">
              <div class="custom-option" data-value="">— Select payment method —</div>
              ${instapayOptionHtml}
              ${teldaOptionHtml}
              ${onlineOptionHtml}
              ${codOptionHtml}
            </div>
            <input type="hidden" id="chkPayMethod" value="" />
          </div>
          
          <div id="chkPaymentPromo" style="color:var(--gold);font-size:11px;font-weight:500;margin-top:6px;text-align:right;display:none;letter-spacing:0.02em"></div>
        </div>
        <div id="chkWalletBox" class="checkout-wallet-box" style="display:none">
          <div class="checkout-wallet-label">Send payment to</div>
          <div id="chkWalletText" class="checkout-wallet-num"></div>
          <div id="chkProofBox" class="checkout-proof-box" style="display:none">
            <div class="checkout-proof-label">Upload Payment Screenshot *</div>
            <label class="checkout-proof-upload">
              <input type="file" id="chkProofFile" accept="image/*" style="display:none" />
              <span class="checkout-proof-btn" id="chkProofBtnLabel">📎 Attach screenshot</span>
            </label>
            <div id="chkProofPreview" class="checkout-proof-preview"></div>
          </div>
        </div>
        <div class="checkout-order-totals">
          <div class="summary-row"><span>Subtotal</span><span id="chkSubDisplay" style="font-family:var(--font-serif)"></span></div>
          <div id="chkCouponDiscWrap" class="summary-row" style="display:none;color:#8fd9a8;justify-content:space-between;width:100%"><span id="chkCouponDiscLabel"></span><span id="chkCouponDiscDisplay" style="font-family:var(--font-serif)"></span></div>
          <div id="chkPayDiscWrap" class="summary-row" style="display:none;color:#8fd9a8;justify-content:space-between;width:100%"><span id="chkPayDiscLabel"></span><span id="chkPayDiscDisplay" style="font-family:var(--font-serif)"></span></div>
          <div class="summary-row chk-ship-main"><span>Shipping</span><div class="chk-ship-value-col"><span id="chkShipDisplay" style="font-family:var(--font-serif)"></span><div id="chkShipSub" class="checkout-ship-sub"></div></div></div>
          <div class="summary-delivery-note" id="chkDeliveryEstimate" style="margin-top:-10px;margin-bottom:16px"></div>
          <div class="summary-divider"></div>
          <div class="summary-row total"><span>Total</span><span id="chkTotalDisplay" style="font-family:var(--font-serif)"></span></div>
        </div>
        <div style="display:flex;gap:12px;margin-top:28px">
          <button type="button" class="btn btn-primary" style="flex:1" id="chkPlaceBtn">${placeLbl}</button>
          <button type="button" class="btn btn-outline" id="chkCancelBtn">${cancelLbl}</button>
        </div>
      </div>`;
  document.body.appendChild(overlay);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closeCheckoutModal();
  });
  document.getElementById('chkCancelBtn').onclick = closeCheckoutModal;
  document.getElementById('chkPlaceBtn').onclick = () => submitCheckout();

  if (zones.length) {
    fillCheckoutAreas();
    syncCheckoutShipFromSelection();
    const govEl = document.getElementById('chkGov');
    const areaEl = document.getElementById('chkArea');
    govEl.addEventListener('change', () => {
      fillCheckoutAreas();
      syncCheckoutShipFromSelection();
      refreshCheckoutTotalsDisplay();
      refreshDeliveryEstimate();
    });
    areaEl.addEventListener('change', () => {
      syncCheckoutShipFromSelection();
      refreshCheckoutTotalsDisplay();
      refreshDeliveryEstimate();
    });
    document.getElementById('chkDetail').value = user?.address || '';
  } else {
    document.getElementById('chkAddress').value = user?.address || '';
  }
  if (isGuestCheckout && sessionUser?.email) {
    const ge = document.getElementById('chkGuestEmail');
    if (ge && !ge.value) ge.value = sessionUser.email;
  }

  const payMethodEl = document.getElementById('chkPayMethod');

  // Custom Select Dropdown wiring
  const customSelect = document.getElementById('customPaySelect');
  const customTrigger = customSelect?.querySelector('.custom-select-trigger');
  const customTriggerText = document.getElementById('customPayTriggerText');
  const customOptions = customSelect?.querySelectorAll('.custom-option');

  if (customSelect && customTrigger) {
    customTrigger.addEventListener('click', (e) => {
      e.stopPropagation();
      customSelect.classList.toggle('open');
    });

    document.addEventListener('click', () => {
      customSelect.classList.remove('open');
    });

    customOptions.forEach(opt => {
      opt.addEventListener('click', (e) => {
        e.stopPropagation();
        const val = opt.getAttribute('data-value');
        if (payMethodEl) {
          payMethodEl.value = val;
        }

        const leftSpan = opt.querySelector('span:not(.option-right)');
        const rightSpan = opt.querySelector('.option-right');
        if (val) {
          customTriggerText.innerHTML = `
            <span style="display:flex;justify-content:space-between;width:100%;align-items:center;padding-right:8px">
              <span>${leftSpan ? leftSpan.textContent : opt.textContent}</span>
              <span style="color:var(--gold);font-weight:500;font-size:13px">${rightSpan && rightSpan.textContent ? rightSpan.textContent : ''}</span>
            </span>`;
        } else {
          customTriggerText.textContent = '— Select payment method —';
        }

        customSelect.classList.remove('open');
        if (payMethodEl) {
          payMethodEl.dispatchEvent(new Event('change'));
        }
      });
    });
  }

  // Payment proof upload wiring
  payMethodEl?.addEventListener('change', () => {
    refreshCheckoutPaymentHint();
    refreshCheckoutTotalsDisplay();

    // Show/hide the specific red offer label next to the select input title
    const pay = payMethodEl.value;
    let offerKey = pay;
    if (pay === 'Cash on Delivery') offerKey = 'COD';
    const offer = offers[offerKey];
    const offerLabelEl = document.getElementById('chkPayMethodOffer');
    if (offerLabelEl) {
      if (offer && offer.type && offer.type !== 'none' && offer.value > 0) {
        if (offer.type === 'percentage') {
          offerLabelEl.textContent = `(${offer.value}% Off)`;
        } else {
          offerLabelEl.textContent = `(EGP ${offer.value} Off)`;
        }
        offerLabelEl.style.display = 'inline';
      } else {
        offerLabelEl.style.display = 'none';
        offerLabelEl.textContent = '';
      }
    }

    const proofBox = document.getElementById('chkProofBox');
    if (proofBox) proofBox.style.display = (pay === 'InstaPay' || pay === 'Telda' || pay === 'Online Wallet') ? 'block' : 'none';
  });

  // Populate overall promo alerts under the select element
  const promoEl = document.getElementById('chkPaymentPromo');
  if (promoEl) {
    const activePromos = [];
    for (const [key, offer] of Object.entries(offers)) {
      if (offer && offer.type && offer.type !== 'none' && offer.value > 0) {
        const displayName = key === 'COD' ? 'COD' : key;
        if (offer.type === 'percentage') {
          activePromos.push(`${displayName}: ${offer.value}% off`);
        } else {
          activePromos.push(`${displayName}: EGP ${offer.value} off`);
        }
      }
    }
    if (activePromos.length > 0) {
      promoEl.textContent = `Active Promos: ${activePromos.join(' | ')}`;
      promoEl.style.display = 'block';
    } else {
      promoEl.style.display = 'none';
    }
  }

  document.getElementById('chkProofFile')?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    const preview = document.getElementById('chkProofPreview');
    const label = document.getElementById('chkProofBtnLabel');
    if (file && preview) {
      const url = URL.createObjectURL(file);
      preview.innerHTML = `<img src="${url}" style="max-width:100%;max-height:160px;object-fit:contain;margin-top:10px;border:1px solid var(--gray-200)" />`;
      if (label) label.textContent = '✓ ' + file.name;
    }
  });

  refreshCheckoutPaymentHint();
  refreshCheckoutTotalsDisplay();
  refreshDeliveryEstimate();
  overlay.classList.add('open');
}

function refreshDeliveryEstimate() {
  const el = document.getElementById('chkDeliveryEstimate');
  if (!el) return;
  const gsel = document.getElementById('chkGov');
  const asel = document.getElementById('chkArea');
  const govId = gsel?.value || '';
  const areaId = asel?.value || '';
  const zones = __checkoutZonesCfg.zones || [];
  let estimate = '';
  if (govId && zones.length) {
    const zone = zones.find((z) => String(z.id) === String(govId));
    if (zone) {
      if (areaId && Array.isArray(zone.areas)) {
        const area = zone.areas.find((a) => String(a.id) === String(areaId));
        if (area?.deliveryDays) estimate = area.deliveryDays;
      }
      if (!estimate && zone.deliveryDays) estimate = zone.deliveryDays;
    }
  }
  el.textContent = estimate ? `Estimated delivery: ${estimate}` : 'Estimated delivery: 3\u20137 days';
}

function closeCheckoutModal() {
  const overlay = document.getElementById('checkoutOverlay');
  if (overlay) overlay.classList.remove('open');
}

async function submitCheckout() {
  const addr = readCheckoutAddress();
  if (!addr) {
    showToast('Please complete your delivery address');
    return;
  }
  const pay = document.getElementById('chkPayMethod')?.value || '';
  if (!pay) {
    showToast('Please select a payment method');
    return;
  }
  const user = await TrumpApi.fetchMyProfile();
  const isGuest = !user;
  const guestUsername = document.getElementById('chkGuestUsername')?.value.trim() || '';
  const guestPhone = document.getElementById('chkGuestPhone')?.value.trim() || '';
  const guestEmail = document.getElementById('chkGuestEmail')?.value.trim() || '';
  const memberPhone = document.getElementById('chkPhone')?.value.trim() || user?.phone || '';
  const phone = isGuest ? guestPhone : memberPhone;
  if (isGuest && !guestUsername) {
    showToast('Username is required');
    return;
  }
  if (!phone) {
    showToast('Phone number is required');
    return;
  }
  if (isGuest && !guestEmail) {
    showToast('Email is required for guest checkout');
    return;
  }

  const live = await TrumpApi.fetchProducts();
  const byId = Object.fromEntries(live.map((p) => [String(p.id), p]));
  for (const i of Cart.get()) {
    const p = byId[String(i.productId)];
    if (!p) {
      showToast('A product in your cart is no longer available. Update your cart.');
      return;
    }
    const st = stockForProductSize(p, i.size);
    if (!Number.isFinite(st) || st < 1 || i.qty > st) {
      showToast(`Not enough stock for ${p.name || 'an item'}`);
      return;
    }
  }

  const { subtotal, discount, shipping, total } = computeCheckoutModalTotals();
  const items = Cart.get();

  // Payment proof check and upload
  let paymentProofUrl = null;
  if (pay === 'InstaPay' || pay === 'Telda' || pay === 'Online Wallet') {
    const fileEl = document.getElementById('chkProofFile');
    const file = fileEl?.files?.[0];
    if (!file) {
      showToast('Please attach your payment screenshot');
      return;
    }
    const btn = document.getElementById('chkPlaceBtn');
    if (btn) btn.textContent = 'Uploading...';
    try {
      const up = await TrumpApi.uploadOrderProofBlob(file, file.type);
      if (!up.ok) throw new Error(up.error || 'Upload failed');
      paymentProofUrl = up.url;
    } catch (err) {
      if (btn) btn.textContent = __cartUi.checkoutPlaceLabel || 'Place Order';
      showToast('Could not upload screenshot. ' + err.message);
      return;
    }
  }

  const btn = document.getElementById('chkPlaceBtn');
  if (btn) btn.textContent = 'Processing...';

  const newOrder = {
    date: new Date().toISOString().split('T')[0],
    status: 'Pending',
    payment_method: pay,
    payment_status: 'Pending',
    items: items.map((i) => ({
      productId: i.productId,
      name: i.name,
      price: i.price,
      qty: i.qty,
      size: i.size,
      image: i.image || '',
    })),
    subtotal,
    discount,
    shipping,
    total,
    coupon_code: appliedCoupon ? appliedCoupon.code : null,
    address: `${isGuest ? `Username: ${guestUsername} | ` : ''}Phone: ${phone}${isGuest ? ` | Email: ${guestEmail}` : ''} | Address: ${addr}`,
    payment_proof_url: paymentProofUrl,
  };

  const res = await TrumpApi.saveOrder(newOrder);
  if (!res.ok) {
    const errMsg = String(res.error?.message || res.error || 'Could not place order');
    if (/Anonymous sign-ins are disabled/i.test(errMsg)) {
      showToast('Guest checkout is disabled in Supabase. Enable Anonymous sign-ins in Auth settings.');
      return;
    }
    showToast(errMsg);
    return;
  }

  // Discord webhook notification on new order
  try {
    const itemsList = items.map(i => `• ${i.name} (Size: ${i.size}) - ${i.qty} x ${formatPrice(i.price)}`).join('\n');
    const webhookData = {
      content: '@everyone 🛍️ **NEW ORDER PLACED!** 🛍️',
      embeds: [{
        title: `📦 Order Details`,
        color: 0x00ff00,
        fields: [
          { name: '👤 Customer', value: isGuest ? guestUsername || 'Guest' : user?.name || 'Member', inline: true },
          { name: '📞 Phone', value: phone || 'N/A', inline: true },
          { name: '📧 Email', value: isGuest ? guestEmail || 'N/A' : user?.email || 'N/A', inline: true },
          { name: '📍 Address', value: addr, inline: false },
          { name: '💰 Payment', value: pay, inline: true },
          { name: '📅 Date', value: newOrder.date, inline: true },
          { name: '📦 Items', value: itemsList || 'No items', inline: false },
          { name: '💵 Subtotal', value: formatPrice(subtotal), inline: true },
          { name: '🏷️ Discount', value: discount > 0 ? `-${formatPrice(discount)}` : 'None', inline: true },
          { name: '🚚 Shipping', value: shipping === 0 ? 'Free' : formatPrice(shipping), inline: true },
          { name: '🔢 TOTAL', value: formatPrice(total), inline: true },
          { name: '🎫 Coupon', value: appliedCoupon ? appliedCoupon.code : 'None', inline: true }
        ],
        footer: { text: `Order ID: ${res.orderId || 'N/A'}` },
        timestamp: new Date().toISOString()
      }]
    };

    await fetch('https://discord.com/api/webhooks/1583029771758084167/1JzcKFYjmHT-KorrRvzl1TktitIFhrhdiHeUScifOF8Vf1X0q3PNcwlEUkG8m0CWGGj2', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(webhookData)
    });
  } catch (webhookErr) {
    console.warn('Webhook notification failed:', webhookErr);
  }

  if (user) {
    const d = document.getElementById('chkDetail');
    const rawDetail = d ? d.value.trim() : document.getElementById('chkAddress')?.value.trim() || '';
    if (rawDetail && user.address !== rawDetail) {
      await TrumpApi.saveProfileRemote({ name: user.name, phone, address: rawDetail });
    }
  }

  const { data: postSess } = await TrumpApi.client.auth.getSession();
  const postUser = postSess.session?.user;
  const isAnonSession =
    postUser &&
    (postUser.is_anonymous === true ||
      (postUser.app_metadata && postUser.app_metadata.provider === 'anonymous'));
  if (isAnonSession && res.orderId && res.userId) {
    TrumpApi.savePendingOrderClaim(res.orderId, res.userId);
  }

  Cart.clear();
  appliedCoupon = null;
  closeCheckoutModal();
  showToast(
    isAnonSession
      ? 'Order placed. Sign in with the same email you used at checkout to save it to your account and track it.'
      : 'Order placed'
  );
  setTimeout(() => {
    location.href = 'orders.html';
  }, 900);
}

