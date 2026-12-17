/**
 * Trump — data layer (Supabase only). No catalog, orders, or CMS data is embedded in the frontend.
 */
const TrumpApi = (function () {
  let supabase = null;
  let ready = false;
  // Lazy-loaded audio — only resolved on admin pages that actually need it
  let orderChimeAudio = null;
  function getChimeAudio() {
    if (!orderChimeAudio) {
      orderChimeAudio = new Audio('1.mp3');
      orderChimeAudio.preload = 'auto';
    }
    return orderChimeAudio;
  }

  const playedOrdersInMemory = new Set();
  let orderChimeBC = null;
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      orderChimeBC = new BroadcastChannel('Trump_order_chime');
      orderChimeBC.onmessage = (event) => {
        if (event.data && event.data.type === 'PLAYED_ORDER') {
          playedOrdersInMemory.add(String(event.data.orderId));
        }
      };
    }
  } catch (e) {
    console.warn('BroadcastChannel init failed:', e);
  }

  // Optimized in-memory caches to reduce network calls
  const settingsCache = {};
  const dataCache = {};
  const cacheTimes = {};
  let lastDbError = null;

  function recordDbError(fn, table, error) {
    if (!error) return;
    lastDbError = {
      fn,
      table,
      code: error.code || null,
      message: error.message || String(error),
      at: Date.now(),
    };
    console.warn(`Trump: ${fn} (${table})`, error.code || '', error.message || error);
  }

  function getLastDbError() {
    return lastDbError;
  }

  function clearLastDbError() {
    lastDbError = null;
  }

  function getCached(key, maxAgeMs = 10000) {
    const entry = dataCache[key];
    const time = cacheTimes[key];
    if (entry && time && (Date.now() - time < maxAgeMs)) {
      return entry;
    }
    return null;
  }

  function setCached(key, value) {
    dataCache[key] = value;
    cacheTimes[key] = Date.now();
  }

  function invalidateCached(key) {
    delete dataCache[key];
    delete cacheTimes[key];
  }

  function hasRemote() {
    return !!(window.Trump_SUPABASE_URL && window.Trump_SUPABASE_ANON_KEY);
  }

  const realtimeCallbacks = [];

  function onRealtimeChange(callback) {
    realtimeCallbacks.push(callback);
    return () => {
      const idx = realtimeCallbacks.indexOf(callback);
      if (idx > -1) realtimeCallbacks.splice(idx, 1);
    };
  }

  let realtimeChannel = null;
  let realtimeReconnectTimer = null;

  function invalidateProductCaches(payload) {
    invalidateCached('products');
    if (payload?.old?.id) invalidateCached(`product_${payload.old.id}`);
    if (payload?.old?.slug) invalidateCached(`product_${payload.old.slug}`);
    if (payload?.old?.product_id) invalidateCached(`product_${payload.old.product_id}`);
    if (payload?.new?.id) invalidateCached(`product_${payload.new.id}`);
    if (payload?.new?.slug) invalidateCached(`product_${payload.new.slug}`);
    if (payload?.new?.product_id) invalidateCached(`product_${payload.new.product_id}`);
  }

  function initRealtime() {
    if (!supabase || realtimeChannel) return;

    realtimeChannel = supabase
      .channel('schema-db-changes')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public' },
        (payload) => {
          const table = payload.table;

          // Invalidate caches for the changed table
          if (table === 'products') {
            invalidateProductCaches(payload);
          } else if (table === 'product_images') {
            invalidateCached('products');
            Object.keys(dataCache).forEach((k) => {
              if (k.startsWith('product_')) invalidateCached(k);
            });
          } else if (table === 'categories') {
            invalidateCached('categories');
          } else if (table === 'orders' || table === 'order_items') {
            invalidateCached('orders');

            if (table === 'orders' && payload.eventType === 'INSERT') {
              const orderId = payload.new && payload.new.id;
              const isAdminPage = !!document.getElementById('adminWrap') ||
                !!document.querySelector('.admin-sidebar') ||
                location.href.includes('admin.html') ||
                location.href.includes('admin-order.html') ||
                location.pathname.includes('/admin') ||
                location.pathname.includes('/admin-order');
              if (orderId && isAdminPage) {
                const sId = String(orderId);

                // 1. In-memory local check
                if (playedOrdersInMemory.has(sId)) return;

                // 2. Storage fallback check
                try {
                  const lastPlayed = localStorage.getItem('last_played_order_id');
                  if (lastPlayed === sId) {
                    playedOrdersInMemory.add(sId);
                    return;
                  }
                } catch (_) { }

                const isVisible = document.visibilityState === 'visible';
                const delay = isVisible ? (Math.random() * 50) : (300 + Math.random() * 200);

                setTimeout(() => {
                  // Re-check after timeout in case another tab claimed it or broadcast arrived
                  if (playedOrdersInMemory.has(sId)) return;

                  try {
                    const lastPlayed = localStorage.getItem('last_played_order_id');
                    if (lastPlayed === sId) {
                      playedOrdersInMemory.add(sId);
                      return;
                    }
                  } catch (_) { }

                  // Play claims: record in-memory first
                  playedOrdersInMemory.add(sId);

                  // Broadcast claim to all other tabs instantly
                  if (orderChimeBC) {
                    orderChimeBC.postMessage({ type: 'PLAYED_ORDER', orderId: sId });
                  }

                  // Persist to localStorage
                  try {
                    localStorage.setItem('last_played_order_id', sId);
                  } catch (_) { }

                  // Play audio
                  try {
                    const chime = getChimeAudio();
                    chime.currentTime = 0;
                    chime.play().catch(() => { });
                  } catch (e) {
                    try { getChimeAudio().play().catch(() => { }); } catch (_) { }
                  }
                }, delay);
              }
            }
          } else if (table === 'profiles') {
            invalidateCached('users');
            const changedUid = payload.new?.id || payload.old?.id;
            if (changedUid) clearAdminCache(changedUid);
          } else if (table === 'expenses') {
            invalidateCached('expenses');
          } else if (table === 'coupons') {
            invalidateCached('coupons');
          } else if (table === 'site_settings' || table === 'announcements' || table === 'navigation_links') {
            invalidateCached('announcements');
            invalidateCached('navigation_links');
            const settingKey = payload.new?.key || payload.old?.key;
            if (settingKey) {
              delete settingsCache[settingKey];
            } else if (table === 'site_settings') {
              Object.keys(settingsCache).forEach((k) => delete settingsCache[k]);
            }
          }

          // Call registered callbacks
          realtimeCallbacks.forEach(cb => {
            try { cb(table, payload); } catch (_) { }
          });
        }
      );

    realtimeChannel.subscribe((status) => {
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        const prev = realtimeChannel;
        realtimeChannel = null;
        if (prev && supabase?.removeChannel) {
          try { supabase.removeChannel(prev); } catch (_) { }
        }
        if (!realtimeReconnectTimer) {
          realtimeReconnectTimer = setTimeout(() => {
            realtimeReconnectTimer = null;
            initRealtime();
          }, 3000);
        }
      }
    });
  }

  let initPromise = null;

  async function init() {
    if (supabase) return;
    if (initPromise) return initPromise;
    if (!hasRemote()) {
      ready = true;
      return;
    }
    initPromise = (async () => {
      try {
        const mod = await import('https://esm.sh/@supabase/supabase-js@2.49.1');
        supabase = mod.createClient(window.Trump_SUPABASE_URL, window.Trump_SUPABASE_ANON_KEY, {
          auth: { persistSession: true, autoRefreshToken: true },
        });
        window.TrumpSupabase = supabase;
        supabase.auth.onAuthStateChange(() => {
          clearAdminCache();
          invalidateCached('users');
          invalidateCached('orders');
        });
        ready = true;
        initRealtime();
      } catch (e) {
        console.warn('Trump: Supabase init failed', e);
        supabase = null;
        ready = false;
      } finally {
        initPromise = null;
      }
    })();
    return initPromise;
  }

  function isRemote() {
    return !!supabase;
  }

  async function ensureBackend() {
    await init();
    return isRemote();
  }

  /** Normalize profiles.role from the DB for reliable comparisons (trim / case). */
  function normalizeDbRole(value) {
    const s = String(value == null ? '' : value).trim().toLowerCase();
    return s === 'admin' ? 'admin' : 'customer';
  }

  function parseProductJsonMap(val) {
    if (val && typeof val === 'object' && !Array.isArray(val)) return { ...val };
    if (typeof val === 'string' && val.trim()) {
      try {
        const o = JSON.parse(val);
        return o && typeof o === 'object' && !Array.isArray(o) ? { ...o } : {};
      } catch {
        return {};
      }
    }
    return {};
  }

  function mapProductRow(row, imageUrls) {
    const fallbackUrls = Array.isArray(row.images) && row.images.length
      ? row.images.filter(Boolean)
      : row.image
        ? [row.image]
        : [];
    const urls = imageUrls && imageUrls.length ? imageUrls : fallbackUrls;
    const price = Number(row.price);
    const cost = Number(row.cost ?? 0);
    const slug = row.slug != null ? String(row.slug).trim() : '';
    const sizeSpecs = parseProductJsonMap(row.size_specs_json ?? row.size_specs);
    const meta = sizeSpecs && typeof sizeSpecs.__meta === 'object' ? sizeSpecs.__meta : {};
    const comparePriceRaw = Number(meta.compare_price ?? row.compare_price);
    const comparePrice = Number.isFinite(comparePriceRaw) && comparePriceRaw > price ? comparePriceRaw : null;

    // Dynamically calculate the total stock from size_stocks_json if sizes are present
    const sizeStocks = parseProductJsonMap(row.size_stocks_json ?? row.size_stocks);
    let calculatedStock = Number(row.stock);
    if (sizeStocks && typeof sizeStocks === 'object' && Object.keys(sizeStocks).length > 0) {
      let sum = 0;
      let hasValidSizes = false;
      const sizes = row.sizes || [];
      if (sizes.length > 0) {
        sizes.forEach(sz => {
          if (sizeStocks[sz] !== undefined) {
            sum += Math.max(0, Number(sizeStocks[sz]) || 0);
            hasValidSizes = true;
          }
        });
      } else {
        Object.keys(sizeStocks).forEach(k => {
          sum += Math.max(0, Number(sizeStocks[k]) || 0);
          hasValidSizes = true;
        });
      }
      if (hasValidSizes) {
        calculatedStock = sum;
      }
    }

    return {
      id: row.id,
      name: row.name,
      slug: slug || null,
      price,
      category: row.category_id,
      sizes: row.sizes || [],
      stock: calculatedStock,
      sizeStocks,
      sizeSpecs,
      comparePrice,
      badge: row.badge || null,
      description: row.description || '',
      image: urls[0] || '',
      images: urls,
      visibility: row.visibility === 'private' ? 'private' : 'public',
      cost: Number.isFinite(cost) && cost >= 0 ? cost : 0,
      unitProfit: Number.isFinite(price) && Number.isFinite(cost) ? Math.round((price - cost) * 100) / 100 : price,
    };
  }

  async function fetchProducts() {
    const cached = getCached('products', 15000); // 15s cache
    if (cached) return cached;
    await init();
    if (!supabase) return [];
    const { data: prows, error: e1 } = await supabase.from('products').select('*').order('created_at', { ascending: false });
    if (e1) {
      recordDbError('fetchProducts', 'products', e1);
      return [];
    }
    const ids = (prows || []).map((r) => r.id);
    let imgMap = {};
    if (ids.length) {
      const { data: imgs, error: e2 } = await supabase.from('product_images').select('*').in('product_id', ids).order('sort_order');
      if (e2) recordDbError('fetchProducts', 'product_images', e2);
      (imgs || []).forEach((row) => {
        if (!imgMap[row.product_id]) imgMap[row.product_id] = [];
        imgMap[row.product_id].push(row.url);
      });
    }
    const result = (prows || []).map((row) => mapProductRow(row, imgMap[row.id] || []));
    setCached('products', result);
    return result;
  }

  async function fetchProductBySlugOrId({ slug, id }) {
    // Slugs can be cached individually for high performance
    const cacheKey = `product_${slug || id}`;
    const cached = getCached(cacheKey, 15000);
    if (cached) return cached;
    await init();
    if (!supabase) return null;
    let q = supabase.from('products').select('*').limit(1);
    if (slug) q = q.eq('slug', String(slug).trim());
    else if (id) q = q.eq('id', id);
    else return null;
    const { data: rows, error } = await q;
    if (error || !rows || !rows.length) return null;
    const row = rows[0];
    const { data: imgs } = await supabase
      .from('product_images')
      .select('*')
      .eq('product_id', row.id)
      .order('sort_order');
    const urls = (imgs || []).map((x) => x.url).filter(Boolean);
    const result = mapProductRow(row, urls);
    setCached(cacheKey, result);
    return result;
  }

  async function fetchCategories() {
    const cached = getCached('categories', 30000); // 30s cache
    if (cached) return cached;
    await init();
    if (!supabase) return [];
    const { data, error } = await supabase.from('categories').select('*').order('sort_order');
    if (error) {
      recordDbError('fetchCategories', 'categories', error);
      return [];
    }
    const result = data || [];
    setCached('categories', result);
    return result;
  }

  async function fetchAnnouncements() {
    const cached = getCached('announcements', 30000); // 30s cache
    if (cached) return cached;
    await init();
    if (!supabase) return [];
    const { data, error } = await supabase
      .from('announcements')
      .select('id,message,link_url,sort_order')
      .eq('is_active', true)
      .order('sort_order', { ascending: true });
    if (error) {
      recordDbError('fetchAnnouncements', 'announcements', error);
      return [];
    }
    const result = data || [];
    setCached('announcements', result);
    return result;
  }

  async function fetchAnnouncementsAdmin() {
    const uid = await requireAdminUid();
    if (!uid) return [];
    const { data, error } = await supabase.from('announcements').select('*').order('sort_order', { ascending: true });
    if (error) {
      recordDbError('fetchAnnouncementsAdmin', 'announcements', error);
      return [];
    }
    return data || [];
  }

  async function adminUpsertAnnouncement(row) {
    const uid = await requireAdminUid();
    if (!uid) return { ok: false, error: 'Forbidden' };
    const payload = {
      message: row.message,
      link_url: row.link_url || null,
      sort_order: Number(row.sort_order) || 0,
      is_active: row.is_active !== false,
    };
    invalidateCached('announcements');
    if (row.id) {
      const { error } = await supabase.from('announcements').update(payload).eq('id', row.id);
      if (error) recordDbError('adminUpsertAnnouncement', 'announcements', error);
      return error ? { ok: false, error } : { ok: true };
    }
    const { error } = await supabase.from('announcements').insert(payload);
    if (error) recordDbError('adminUpsertAnnouncement', 'announcements', error);
    return error ? { ok: false, error } : { ok: true };
  }

  async function adminDeleteAnnouncement(id) {
    const uid = await requireAdminUid();
    if (!uid) return { ok: false, error: 'Forbidden' };
    invalidateCached('announcements');
    const { error } = await supabase.from('announcements').delete().eq('id', id);
    if (error) recordDbError('adminDeleteAnnouncement', 'announcements', error);
    return error ? { ok: false, error } : { ok: true };
  }

  async function fetchNavigationLinks() {
    const cached = getCached('navigation_links', 30000); // 30s cache
    if (cached) return cached;
    await init();
    if (!supabase) return [];
    const { data, error } = await supabase.from('navigation_links').select('*').order('sort_order', { ascending: true });
    if (error) {
      recordDbError('fetchNavigationLinks', 'navigation_links', error);
      return [];
    }
    const result = data || [];
    setCached('navigation_links', result);
    return result;
  }

  async function adminUpsertNavigationLink(row) {
    const uid = await requireAdminUid();
    if (!uid) return { ok: false, error: 'Forbidden' };
    const payload = {
      zone: row.zone,
      label: row.label,
      href: row.href,
      sort_order: Number(row.sort_order) || 0,
    };
    invalidateCached('navigation_links');
    if (row.id) {
      const { error } = await supabase.from('navigation_links').update(payload).eq('id', row.id);
      if (error) recordDbError('adminUpsertNavigationLink', 'navigation_links', error);
      return error ? { ok: false, error } : { ok: true };
    }
    const { error } = await supabase.from('navigation_links').insert(payload);
    if (error) recordDbError('adminUpsertNavigationLink', 'navigation_links', error);
    return error ? { ok: false, error } : { ok: true };
  }

  async function adminDeleteNavigationLink(id) {
    const uid = await requireAdminUid();
    if (!uid) return { ok: false, error: 'Forbidden' };
    invalidateCached('navigation_links');
    const { error } = await supabase.from('navigation_links').delete().eq('id', id);
    if (error) recordDbError('adminDeleteNavigationLink', 'navigation_links', error);
    return error ? { ok: false, error } : { ok: true };
  }

  async function getSiteSetting(key) {
    if (settingsCache[key] !== undefined) {
      return settingsCache[key];
    }
    await init();
    if (!supabase) return '';
    const { data, error } = await supabase.from('site_settings').select('value').eq('key', key).maybeSingle();
    if (error) {
      recordDbError('getSiteSetting', 'site_settings', error);
      return '';
    }
    const val = data?.value ?? '';
    settingsCache[key] = val;
    return val;
  }

  // Always fetch fresh from Supabase - no cache. Used for maintenance check.
  async function getMaintenanceSetting() {
    await init();
    if (!supabase) return null;
    const { data, error } = await supabase.from('site_settings').select('value').eq('key', 'maintenance').maybeSingle();
    if (error || !data) return null;
    try { return JSON.parse(data.value); } catch (e) { return null; }
  }

  async function fetchMarqueeText() {
    return getSiteSetting('marquee_text');
  }

  async function setMarqueeText(text) {
    return adminSetSiteSetting('marquee_text', text);
  }

  async function adminSetSiteSetting(key, value) {
    const uid = await requireAdminUid();
    if (!uid) return { ok: false, error: 'Forbidden' };
    const { error } = await supabase
      .from('site_settings')
      .upsert({ key, value: String(value ?? ''), updated_at: new Date().toISOString() });
    if (error) {
      recordDbError('adminSetSiteSetting', 'site_settings', error);
    } else {
      settingsCache[key] = String(value ?? '');
    }
    return error ? { ok: false, error } : { ok: true };
  }

  async function fetchHomepageJson() {
    const raw = await getSiteSetting('homepage');
    if (!raw || !String(raw).trim()) return {};
    try {
      return JSON.parse(raw);
    } catch {
      return {};
    }
  }

  async function fetchLegalReturnsJson() {
    const raw = await getSiteSetting('legal_returns');
    if (!raw || !String(raw).trim()) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  async function fetchPaymentWallets() {
    const raw = await getSiteSetting('payment_wallets_json');
    if (!raw || !String(raw).trim()) return { telda: '', instapay: '', online: '', offers: {}, locks: {} };
    try {
      const o = JSON.parse(raw);
      return {
        telda: String(o.telda || ''),
        instapay: String(o.instapay || ''),
        online: String(o.online || ''),
        offers: o.offers || {},
        locks: o.locks || {}
      };
    } catch {
      return { telda: '', instapay: '', online: '', offers: {}, locks: {} };
    }
  }

  async function fetchShippingZonesConfig() {
    const raw = await getSiteSetting('shipping_zones_json');
    if (!raw || !String(raw).trim()) {
      return { zones: [], defaultShippingEgp: 150 };
    }
    try {
      const o = JSON.parse(raw);
      const zones = Array.isArray(o.zones) ? o.zones : [];
      const defaultShippingEgp = Number(o.defaultShippingEgp) >= 0 ? Number(o.defaultShippingEgp) : 150;
      return { zones, defaultShippingEgp };
    } catch {
      return { zones: [], defaultShippingEgp: 150 };
    }
  }

  async function uploadProductImageBlob(blob, contentType) {
    const uid = await requireAdminUid();
    if (!uid) return { ok: false, error: 'Admin only' };
    const ct = contentType || blob.type || 'image/jpeg';
    const ext = ct.includes('png') ? 'png' : 'jpg';
    const path = `p/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${ext}`;
    const { error } = await supabase.storage.from('product-images').upload(path, blob, {
      contentType: ct,
      upsert: false,
    });
    if (error) return { ok: false, error: error.message || error };
    const { data: pub } = supabase.storage.from('product-images').getPublicUrl(path);
    return { ok: true, url: pub.publicUrl };
  }

  /** Homepage / shop / CMS images — same bucket, path prefix <code>site/</code>. */
  async function uploadSiteImageBlob(blob, contentType) {
    const uid = await requireAdminUid();
    if (!uid) return { ok: false, error: 'Admin only' };
    const ct = contentType || blob.type || 'image/jpeg';
    const ext = ct.includes('png') ? 'png' : ct.includes('webp') ? 'webp' : 'jpg';
    const path = `site/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${ext}`;
    const { error } = await supabase.storage.from('product-images').upload(path, blob, {
      contentType: ct,
      upsert: false,
    });
    if (error) return { ok: false, error: error.message || error };
    const { data: pub } = supabase.storage.from('product-images').getPublicUrl(path);
    return { ok: true, url: pub.publicUrl };
  }

  async function fetchShippingFreeThresholdEgp() {
    const v = await getSiteSetting('shipping_free_threshold_egp');
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : 2000;
  }

  async function saveContactMessage(payload) {
    await init();
    if (!supabase) return { ok: false, error: 'Offline' };
    const row = {
      name: String(payload.name || '').trim(),
      email: String(payload.email || '').trim().toLowerCase(),
      message: String(payload.message || '').trim(),
    };
    const { error } = await supabase.from('contact_messages').insert(row);
    return error ? { ok: false, error: error.message || error } : { ok: true };
  }

  async function fetchContactMessages() {
    const uid = await requireAdminUid();
    if (!uid) return [];
    const { data, error } = await supabase
      .from('contact_messages')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(200);
    if (error) {
      recordDbError('fetchContactMessages', 'contact_messages', error);
      return [];
    }
    return data || [];
  }

  async function newsletterSubscribe(email) {
    await init();
    if (!supabase) return { ok: false, error: 'Offline' };
    const { error } = await supabase.from('newsletter_subscribers').insert({ email: String(email).trim().toLowerCase() });
    if (error && error.code !== '23505') return { ok: false, error };
    return { ok: true };
  }

  async function fetchWishlistProductIds() {
    await init();
    if (!supabase) return [];
    const { data: session } = await supabase.auth.getSession();
    const uid = session?.session?.user?.id;
    if (!uid) return [];
    const { data, error } = await supabase.from('wishlist_items').select('product_id').eq('user_id', uid);
    if (error) return [];
    return (data || []).map((r) => r.product_id);
  }

  async function wishlistAdd(productId) {
    await init();
    if (!supabase) return { ok: false };
    const { data: session } = await supabase.auth.getSession();
    const uid = session?.session?.user?.id;
    if (!uid) return { ok: false, error: 'auth' };
    const { error } = await supabase.from('wishlist_items').insert({ user_id: uid, product_id: productId });
    if (error) return { ok: false, error };
    return { ok: true };
  }

  async function wishlistRemove(productId) {
    await init();
    if (!supabase) return { ok: false };
    const { data: session } = await supabase.auth.getSession();
    const uid = session?.session?.user?.id;
    if (!uid) return { ok: false };
    const { error } = await supabase.from('wishlist_items').delete().eq('user_id', uid).eq('product_id', productId);
    return error ? { ok: false, error } : { ok: true };
  }

  function isAnonymousUser(user) {
    if (!user) return false;
    return user.is_anonymous === true || (user.app_metadata && user.app_metadata.provider === 'anonymous');
  }

  /**
   * Resolve the active Supabase Auth session, refreshing expired/near-expiry JWTs
   * and optionally verifying the user against the auth server.
   */
  async function getVerifiedSession(opts = {}) {
    const allowAnonymous = opts.allowAnonymous !== false;
    await init();
    if (!supabase) return null;

    let { data, error } = await supabase.auth.getSession();
    let session = !error ? data?.session || null : null;

    if (session) {
      const nowSec = Math.floor(Date.now() / 1000);
      const exp = Number(session.expires_at || 0);
      if (exp && exp - nowSec < 60) {
        const { data: refData, error: refErr } = await supabase.auth.refreshSession();
        if (!refErr && refData?.session) {
          session = refData.session;
        }
      }
    } else {
      const { data: refData, error: refErr } = await supabase.auth.refreshSession();
      if (!refErr && refData?.session) {
        session = refData.session;
      }
    }

    if (!session || !session.user) return null;

    if (opts.verifyUser) {
      const { data: userData, error: userErr } = await supabase.auth.getUser();
      if (userErr || !userData?.user) {
        const { data: refData, error: refErr } = await supabase.auth.refreshSession();
        if (refErr || !refData?.session?.user) return null;
        session = refData.session;
      } else if (userData.user.id !== session.user.id) {
        const { data: fresh } = await supabase.auth.getSession();
        if (fresh?.session) session = fresh.session;
      }
    }

    if (!allowAnonymous && isAnonymousUser(session.user)) {
      return null;
    }
    return session;
  }

  /** Fetch a profile row for `uid` resiliently across optional columns and `id`/`user_id` keys. */
  async function queryProfileRow(uid) {
    if (!supabase || !uid) return { row: null, matchColumn: 'id', error: null };

    const trySelect = async (col, selectCols) => {
      const { data, error } = await supabase
        .from('profiles')
        .select(selectCols)
        .eq(col, uid)
        .limit(1);
      if (error) return { row: null, error };
      const row = Array.isArray(data) ? data[0] || null : data || null;
      return { row, error: null };
    };

    let res = await trySelect('id', '*');
    if (res.error) {
      res = await trySelect('id', 'id,role');
      if (res.error) {
        res = await trySelect('id', 'role');
      }
    }
    if (res.row) {
      return { row: res.row, matchColumn: 'id', error: null };
    }

    if (!res.error) {
      const alt = await trySelect('user_id', '*');
      if (!alt.error && alt.row) {
        return { row: alt.row, matchColumn: 'user_id', error: null };
      }
    }

    return { row: null, matchColumn: 'id', error: res.error };
  }

  function mapProfileRow(prof, authUser) {
    const email = authUser?.email || prof.email || '';
    const rawName = prof.full_name || prof.name || '';
    return {
      id: prof.id || authUser?.id,
      email,
      name: rawName || (email ? email.split('@')[0] : 'Member'),
      phone: prof.phone || '',
      address: prof.address || '',
      role: normalizeDbRole(prof.role),
    };
  }

  async function getSessionUser() {
    const session = await getVerifiedSession({ allowAnonymous: true });
    const u = session?.user;
    if (!u) return null;
    return { id: u.id, email: u.email || '', isAnonymous: isAnonymousUser(u) };
  }

  async function fetchMyProfile() {
    const session = await getVerifiedSession({ allowAnonymous: false, verifyUser: true });
    const u = session?.user;
    if (!u) return null;
    const { row: prof, error } = await queryProfileRow(u.id);
    if (error) {
      console.warn('Trump: fetchMyProfile', error.message || error);
      return null;
    }
    if (!prof) return null;
    const mapped = mapProfileRow(prof, u);
    adminUidCache[u.id] = mapped.role === 'admin';
    return mapped;
  }

  /** Profile row + auth session shape for account pages (never null if a non-anonymous session exists). */
  async function fetchAccountDashboardUser() {
    const session = await getVerifiedSession({ allowAnonymous: false, verifyUser: true });
    const u = session?.user;
    if (!u) return null;
    const uid = u.id;
    const { row: prof, error } = await queryProfileRow(uid);
    if (error) console.warn('Trump: fetchAccountDashboardUser', error.message || error);
    if (prof) {
      const mapped = mapProfileRow(prof, u);
      adminUidCache[uid] = mapped.role === 'admin';
      return mapped;
    }
    const email = u.email || '';
    const metaName = u.user_metadata && typeof u.user_metadata.full_name === 'string' ? u.user_metadata.full_name : '';
    return {
      id: uid,
      email,
      name: (metaName && metaName.trim()) || (email ? email.split('@')[0] : 'Member'),
      phone: '',
      address: '',
      role: 'customer',
    };
  }

  async function saveProfileRemote(fields) {
    const session = await getVerifiedSession({ allowAnonymous: false });
    const u = session?.user;
    if (!u) return { ok: false };
    const uid = u.id;
    const email = u.email || '';
    const { row: existing, matchColumn } = await queryProfileRow(uid);
    const fullName = (fields.name && String(fields.name).trim()) || (email ? email.split('@')[0] : 'Member');
    const phone = fields.phone != null ? String(fields.phone) : '';
    const address = fields.address != null ? String(fields.address) : '';
    if (!existing) {
      const { error } = await supabase.from('profiles').insert({
        id: uid,
        email: email || null,
        full_name: fullName,
        phone,
        address,
        role: 'customer',
      });
      return error ? { ok: false, error } : { ok: true };
    }
    const { error } = await supabase
      .from('profiles')
      .update({
        full_name: fields.name,
        phone: fields.phone,
        address: fields.address,
      })
      .eq(matchColumn, uid);
    return error ? { ok: false, error } : { ok: true };
  }

  async function fetchCoupons() {
    await init();
    if (!supabase) return [];
    const { data, error } = await supabase.from('coupons').select('*');
    if (error) {
      recordDbError('fetchCoupons', 'coupons', error);
      return [];
    }
    return (data || []).map((c) => ({
      id: c.id,
      code: c.code,
      type: c.type || (c.discount_amount != null && c.discount_percent == null ? 'fixed' : 'percent'),
      value: Number(c.value ?? c.discount_percent ?? c.discount_amount ?? 0),
      expiry: c.expiry || c.expires_at || '',
      uses: c.uses ?? 0,
      maxUses: c.max_uses ?? 100,
      product_id: c.product_id || null,
    }));
  }

  async function fetchOrders() {
    const cached = getCached('orders', 15000);
    if (cached) return cached;
    const session = await getVerifiedSession({ allowAnonymous: true });
    const uid = session?.user?.id;
    if (!uid) return [];
    const isAdm = !isAnonymousUser(session.user) && (await isAdminUid(uid));
    let q = supabase.from('orders').select('*').order('created_at', { ascending: false });
    if (!isAdm) q = q.eq('user_id', uid);
    const { data, error } = await q;
    if (error) {
      recordDbError('fetchOrders', 'orders', error);
      return [];
    }
    const result = (data || []).map(mapOrderRow);
    setCached('orders', result);
    return result;
  }

  async function adminDeleteOrder(id) {
    const uid = await requireAdminUid();
    if (!uid) return { ok: false, error: 'Not admin' };

    // First, verify if the order exists to prevent unneeded logs
    const { data: existing, error: fetchErr } = await supabase.from('orders').select('id').eq('id', id).maybeSingle();
    if (fetchErr) recordDbError('adminDeleteOrder', 'orders', fetchErr);
    if (!existing || fetchErr) return { ok: false, error: fetchErr?.message || 'Order not found' };

    const { error } = await supabase.from('orders').delete().eq('id', id);
    if (error) {
      recordDbError('adminDeleteOrder', 'orders', error);
      return { ok: false, error: error.message };
    }
    invalidateCached('orders');
    writeLog('DELETE', 'order', String(id), 'Admin deleted order');
    return { ok: true };
  }

  function mapOrderRow(o) {
    let items = o.items;
    if (typeof items === 'string') {
      try {
        items = JSON.parse(items);
      } catch {
        items = [];
      }
    }
    const itemsArr = Array.isArray(items) ? items : [];
    const totalVal = Number(o.total ?? o.total_amount ?? 0);
    const shipVal = Number(o.shipping ?? o.shipping_fee ?? 0);
    return {
      id: o.id,
      userId: o.user_id,
      date: o.date,
      created_at: o.created_at,
      status: o.status,
      payment_method: o.payment_method,
      payment_status: o.payment_status || 'Pending',
      items: itemsArr.filter(Boolean).map((it) => ({
        productId: it.productId,
        name: it.name,
        price: it.price,
        qty: it.qty,
        size: it.size,
        image: it.image || it.imageUrl || '',
      })),
      total: totalVal,
      address: o.shipping_address,
      subtotal: Number(o.subtotal != null ? o.subtotal : totalVal),
      discount: Number(o.discount || 0),
      shipping: shipVal,
      coupon_code: o.coupon_code,
      payment_proof_url: o.payment_proof_url || null,
    };
  }

  const adminUidCache = {};

  function clearAdminCache(uid) {
    if (uid) {
      delete adminUidCache[uid];
    } else {
      Object.keys(adminUidCache).forEach((k) => delete adminUidCache[k]);
    }
  }

  async function requireAdminUid() {
    const session = await getVerifiedSession({ allowAnonymous: false });
    const uid = session?.user?.id;
    if (!uid) return null;
    return (await isAdminUid(uid)) ? uid : null;
  }

  async function isAdminUid(uid) {
    await init();
    if (!supabase || !uid) return false;
    if (adminUidCache[uid] !== undefined) return adminUidCache[uid];

    const session = await getVerifiedSession({ allowAnonymous: false });
    if (!session || session.user.id !== uid) {
      if (!session && isAnonymousUser((await supabase.auth.getSession()).data?.session?.user)) {
        return false;
      }
    }

    const { row, error } = await queryProfileRow(uid);
    if (error) {
      recordDbError('isAdminUid', 'profiles', error);
      return false;
    }
    const isAdm = normalizeDbRole(row?.role) === 'admin';
    if (row || session) {
      adminUidCache[uid] = isAdm;
    }
    return isAdm;
  }

  async function fetchUsers() {
    const cached = getCached('users', 30000);
    if (cached) return cached;
    const uid = await requireAdminUid();
    if (!uid) return [];
    const { data, error } = await supabase.from('profiles').select('*');
    if (error) {
      recordDbError('fetchUsers', 'profiles', error);
      return [];
    }
    const result = (data || []).map((p) => ({
      id: p.id,
      name: p.full_name || p.name || 'User',
      email: p.email || '',
      role: normalizeDbRole(p.role),
      status: 'active',
      joined: (p.created_at || '').slice(0, 10),
      phone: p.phone,
      address: p.address,
    }));
    setCached('users', result);
    return result;
  }

  async function fetchExpenses() {
    const cached = getCached('expenses', 30000);
    if (cached) return cached;
    const uid = await requireAdminUid();
    if (!uid) return [];
    const { data, error } = await supabase.from('expenses').select('*').order('expense_date', { ascending: false });
    if (error) {
      recordDbError('fetchExpenses', 'expenses', error);
      return [];
    }
    const result = (data || []).map((e) => ({
      id: e.id,
      category: e.category,
      label: e.label || e.title || '',
      amount: Number(e.amount),
      date: e.expense_date,
    }));
    setCached('expenses', result);
    return result;
  }

  async function saveOrder(orderPayload) {
    await init();
    if (!supabase) return { ok: false, error: 'Offline' };
    let { data: session } = await supabase.auth.getSession();
    let uid = session?.session?.user?.id;
    if (!uid) {
      try {
        const { data: anonData, error: anonErr } = await supabase.auth.signInAnonymously();
        if (anonErr) return { ok: false, error: anonErr.message || 'Could not start guest checkout' };
        uid = anonData?.user?.id || null;
      } catch {
        return { ok: false, error: 'Guest checkout is unavailable right now' };
      }
    }
    if (!uid) return { ok: false, error: 'Could not create guest session' };

    // 5 random digits for Order ID
    const oid = 'Trump-' + String(Math.floor(10000 + Math.random() * 90000));

    const row = {
      id: oid,
      user_id: uid,
      date: orderPayload.date,
      status: orderPayload.status || 'Pending',
      payment_method: orderPayload.payment_method,
      payment_status: orderPayload.payment_status || 'Pending',
      shipping_address: orderPayload.address,
      subtotal: orderPayload.subtotal ?? orderPayload.total,
      discount: orderPayload.discount ?? 0,
      shipping: orderPayload.shipping ?? 0,
      total: orderPayload.total,
      coupon_code: orderPayload.coupon_code || null,
      items: orderPayload.items,
      payment_proof_url: orderPayload.payment_proof_url || null,
    };
    const { error } = await supabase.from('orders').insert(row);
    if (error) return { ok: false, error };
    invalidateCached('orders');
    if (orderPayload.coupon_code) {
      const { error: rpcErr } = await supabase.rpc('increment_coupon_usage', { p_code: orderPayload.coupon_code });
      if (rpcErr) console.warn('Trump: increment_coupon_usage', rpcErr);
    }
    // Decrement per-size stock for each ordered item
    const items = Array.isArray(orderPayload.items) ? orderPayload.items : [];
    await Promise.allSettled(
      items.map((it) => decrementSizeStock(it.productId, it.size, it.qty || 1))
    );
    // Write activity log (fire-and-forget)
    writeLog('order.created', 'order', oid, `${orderPayload.payment_method} — EGP ${orderPayload.total}`).catch(() => { });
    return { ok: true, orderId: oid, userId: uid };
  }

  const PENDING_ORDER_CLAIM_KEY = 'Trump_PENDING_ORDER_CLAIM';

  function savePendingOrderClaim(orderId, userId) {
    try {
      if (!orderId || !userId) return;
      localStorage.setItem(PENDING_ORDER_CLAIM_KEY, JSON.stringify({ orderId, userId, t: Date.now() }));
    } catch (_) { }
  }

  /** After real sign-in (non-anonymous), attach last guest order if email matches order address. */
  async function claimPendingAnonymousOrder() {
    await init();
    if (!supabase) return { claimed: false, skipped: true };
    let raw;
    try {
      raw = localStorage.getItem(PENDING_ORDER_CLAIM_KEY);
    } catch (_) {
      return { claimed: false, skipped: true };
    }
    if (!raw) return { claimed: false, skipped: true };
    let payload;
    try {
      payload = JSON.parse(raw);
    } catch {
      try {
        localStorage.removeItem(PENDING_ORDER_CLAIM_KEY);
      } catch (_) { }
      return { claimed: false, skipped: true };
    }
    const orderId = payload.orderId;
    const fromUid = payload.userId;
    if (!orderId || !fromUid) {
      try {
        localStorage.removeItem(PENDING_ORDER_CLAIM_KEY);
      } catch (_) { }
      return { claimed: false, skipped: true };
    }
    const { data: session } = await supabase.auth.getSession();
    const u = session?.session?.user;
    const isAnon = u && (u.is_anonymous === true || (u.app_metadata && u.app_metadata.provider === 'anonymous'));
    if (!u || isAnon) return { claimed: false, skipped: true };
    const { data: claimed, error } = await supabase.rpc('claim_anonymous_order', {
      p_order_id: String(orderId),
      p_from_uid: String(fromUid),
    });
    if (error) {
      console.warn('Trump: claim_anonymous_order', error);
      return { claimed: false, error };
    }
    if (claimed === true) {
      try {
        localStorage.removeItem(PENDING_ORDER_CLAIM_KEY);
      } catch (_) { }
      return { claimed: true };
    }
    try {
      localStorage.removeItem(PENDING_ORDER_CLAIM_KEY);
    } catch (_) { }
    return { claimed: false, mismatch: true };
  }

  async function updateOrderStatus(id, status) {
    const session = await getVerifiedSession({ allowAnonymous: true });
    const uid = session?.user?.id;
    if (!uid) return { ok: false, error: 'Not signed in' };
    if (!(await isAdminUid(uid))) {
      const { data: row } = await supabase.from('orders').select('user_id').eq('id', id).maybeSingle();
      if (!row || row.user_id !== uid) return { ok: false, error: 'Forbidden' };
    }
    const { error } = await supabase.from('orders').update({ status }).eq('id', id);
    if (error) recordDbError('updateOrderStatus', 'orders', error);
    else invalidateCached('orders');
    return error ? { ok: false, error } : { ok: true };
  }

  async function updateOrderPayment(id, payment_status, payment_method) {
    const session = await getVerifiedSession({ allowAnonymous: true });
    const uid = session?.user?.id;
    if (!uid) return { ok: false, error: 'Not signed in' };
    if (!(await isAdminUid(uid))) {
      const { data: row } = await supabase.from('orders').select('user_id').eq('id', id).maybeSingle();
      if (!row || row.user_id !== uid) return { ok: false, error: 'Forbidden' };
    }
    const patch = {};
    if (payment_status != null) patch.payment_status = payment_status;
    if (payment_method != null) patch.payment_method = payment_method;
    const { error } = await supabase.from('orders').update(patch).eq('id', id);
    if (error) recordDbError('updateOrderPayment', 'orders', error);
    else invalidateCached('orders');
    return error ? { ok: false, error } : { ok: true };
  }

  /** Cart is kept in browser localStorage only; these are no-ops for compatibility. */
  async function loadCartFromRemote() {
    await init();
  }

  async function persistCartRemote() {
    await init();
  }

  async function adminSaveProduct(data, imageUrls) {
    const uid = await requireAdminUid();
    if (!uid) return { ok: false, error: 'Forbidden' };
    const slugIn = data.slug != null && String(data.slug).trim() ? String(data.slug).trim().toLowerCase() : null;
    const row = {
      name: data.name,
      description: data.description || '',
      price: data.price,
      stock: data.stock,
      category_id: data.category,
      badge: data.badge || null,
      sizes: data.sizes || [],
      visibility: data.visibility === 'private' ? 'private' : 'public',
      cost: Number(data.cost) >= 0 ? Number(data.cost) : 0,
      slug: slugIn,
      size_stocks_json: data.sizeStocks && typeof data.sizeStocks === 'object' ? data.sizeStocks : {},
      size_specs_json: data.sizeSpecs && typeof data.sizeSpecs === 'object' ? data.sizeSpecs : {},
    };
    let pid = data.id;
    if (pid) {
      const { error } = await supabase.from('products').update(row).eq('id', pid);
      if (error) {
        recordDbError('adminSaveProduct', 'products', error);
        return { ok: false, error };
      }
    } else {
      const { data: ins, error } = await supabase.from('products').insert(row).select('id').single();
      if (error) {
        recordDbError('adminSaveProduct', 'products', error);
        return { ok: false, error };
      }
      pid = ins.id;
    }
    await supabase.from('product_images').delete().eq('product_id', pid);
    const urls = (imageUrls || []).filter(Boolean);
    if (urls.length) {
      const imgRows = urls.map((url, i) => ({ product_id: pid, url, sort_order: i }));
      const { error: e2 } = await supabase.from('product_images').insert(imgRows);
      if (e2) {
        recordDbError('adminSaveProduct', 'product_images', e2);
        return { ok: false, error: e2 };
      }
    }
    invalidateCached('products');
    invalidateCached(`product_${pid}`);
    if (slugIn) invalidateCached(`product_${slugIn}`);
    return { ok: true, id: pid };
  }

  async function adminDeleteProduct(productId) {
    const uid = await requireAdminUid();
    if (!uid) return { ok: false, error: 'Forbidden' };
    const { error } = await supabase.from('products').delete().eq('id', productId);
    if (error) recordDbError('adminDeleteProduct', 'products', error);
    else {
      invalidateCached('products');
      invalidateCached(`product_${productId}`);
    }
    return error ? { ok: false, error } : { ok: true };
  }

  async function adminUpsertCategory(row) {
    const uid = await requireAdminUid();
    if (!uid) return { ok: false, error: 'Forbidden' };
    const payload = {
      id: row.id,
      name: row.name,
      sort_order: Number(row.sort_order) || 0,
      image_url: row.image_url || null,
      excerpt: row.excerpt || null,
      visibility: row.visibility === 'private' ? 'private' : 'public',
    };
    const { error } = await supabase.from('categories').upsert(payload);
    if (error) recordDbError('adminUpsertCategory', 'categories', error);
    else invalidateCached('categories');
    return error ? { ok: false, error } : { ok: true };
  }

  async function adminSaveCoupon(c) {
    const uid = await requireAdminUid();
    if (!uid) return { ok: false, error: 'Forbidden' };
    const row = {
      code: c.code,
      type: c.type,
      value: c.value,
      expiry: c.expiry,
      uses: c.uses ?? 0,
      max_uses: c.maxUses ?? c.max_uses ?? 100,
      product_id: c.product_id || null,
    };
    if (c.id) {
      const { error } = await supabase.from('coupons').update(row).eq('id', c.id);
      if (error) recordDbError('adminSaveCoupon', 'coupons', error);
      return error ? { ok: false, error } : { ok: true };
    }
    const { error } = await supabase.from('coupons').insert(row);
    if (error) recordDbError('adminSaveCoupon', 'coupons', error);
    return error ? { ok: false, error } : { ok: true };
  }

  async function adminDeleteCoupon(id) {
    const uid = await requireAdminUid();
    if (!uid) return { ok: false, error: 'Forbidden' };
    const { error } = await supabase.from('coupons').delete().eq('id', id);
    if (error) recordDbError('adminDeleteCoupon', 'coupons', error);
    return error ? { ok: false, error } : { ok: true };
  }

  async function adminSaveExpense(e) {
    const uid = await requireAdminUid();
    if (!uid) return { ok: false, error: 'Forbidden' };
    const row = { category: e.category, label: e.label, amount: e.amount, expense_date: e.date };
    if (e.id) {
      const { error } = await supabase.from('expenses').update(row).eq('id', e.id);
      if (error) recordDbError('adminSaveExpense', 'expenses', error);
      else invalidateCached('expenses');
      return error ? { ok: false, error } : { ok: true };
    }
    const { error } = await supabase.from('expenses').insert(row);
    if (error) recordDbError('adminSaveExpense', 'expenses', error);
    else invalidateCached('expenses');
    return error ? { ok: false, error } : { ok: true };
  }

  async function adminDeleteExpense(id) {
    const uid = await requireAdminUid();
    if (!uid) return { ok: false, error: 'Forbidden' };
    const { error } = await supabase.from('expenses').delete().eq('id', id);
    if (error) recordDbError('adminDeleteExpense', 'expenses', error);
    else invalidateCached('expenses');
    return error ? { ok: false, error } : { ok: true };
  }

  async function adminSetUserRole(userId, role) {
    const uid = await requireAdminUid();
    if (!uid) return { ok: false, error: 'Forbidden' };
    const { matchColumn } = await queryProfileRow(userId);
    const { error } = await supabase.from('profiles').update({ role }).eq(matchColumn, userId);
    if (error) {
      recordDbError('adminSetUserRole', 'profiles', error);
    } else {
      clearAdminCache(userId);
      invalidateCached('users');
    }
    return error ? { ok: false, error } : { ok: true };
  }

  /* ── Per-size stock decrement ─────────────────────────── */
  async function decrementSizeStock(productId, size, qty) {
    await init();
    if (!supabase || !productId || !size) return { ok: false };
    const qtyN = Math.max(1, Math.floor(Number(qty) || 1));
    // Try Supabase RPC first (atomic, race-condition safe)
    try {
      const { error } = await supabase.rpc('decrement_size_stock', {
        p_product_id: String(productId),
        p_size: String(size),
        p_qty: qtyN,
      });
      if (!error) return { ok: true };
      console.warn('Trump: decrement_size_stock RPC:', error.message);
    } catch (_) { }
    // Fallback: optimistic read-modify-write
    const { data: row, error: fetchErr } = await supabase
      .from('products')
      .select('size_stocks_json, stock, sizes')
      .eq('id', productId)
      .single();
    if (fetchErr || !row) return { ok: false, error: fetchErr };
    const stocks = { ...(row.size_stocks_json && typeof row.size_stocks_json === 'object' ? row.size_stocks_json : {}) };
    const cur = Math.max(0, Number(stocks[size] != null ? stocks[size] : (row.stock ?? 0)));
    stocks[size] = Math.max(0, cur - qtyN);

    // Calculate new total stock
    let calculatedStock = 0;
    const sizes = Array.isArray(row.sizes) ? row.sizes : [];
    if (sizes.length > 0) {
      sizes.forEach(sz => {
        calculatedStock += Math.max(0, Number(stocks[sz]) || 0);
      });
    } else {
      Object.keys(stocks).forEach(k => {
        calculatedStock += Math.max(0, Number(stocks[k]) || 0);
      });
    }

    const { error: upErr } = await supabase.from('products').update({
      size_stocks_json: stocks,
      stock: calculatedStock
    }).eq('id', productId);
    return upErr ? { ok: false, error: upErr } : { ok: true };
  }

  /* ── Payment Proof Upload ─────────────────────────────── */
  async function uploadOrderProofBlob(blob, contentType) {
    await init();
    if (!supabase) return { ok: false, error: 'Offline' };

    // Allow guests (uid can be null)
    let { data: session } = await supabase.auth.getSession();
    let uid = session?.session?.user?.id;
    if (!uid) {
      try {
        const { data: anonData } = await supabase.auth.signInAnonymously();
        uid = anonData?.user?.id || 'guest';
      } catch {
        uid = 'guest';
      }
    }

    const ct = contentType || blob.type || 'image/jpeg';
    const ext = ct.includes('png') ? 'png' : ct.includes('webp') ? 'webp' : 'jpg';
    const path = `${uid}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;

    const { error } = await supabase.storage.from('order-proofs').upload(path, blob, { contentType: ct, upsert: false });
    if (error) return { ok: false, error: error.message || error };

    const { data: pub } = supabase.storage.from('order-proofs').getPublicUrl(path);
    return { ok: true, url: pub.publicUrl, path };
  }

  /* ── Feedback Image Upload ─────────────────────────────── */
  async function uploadFeedbackImageBlob(blob, contentType) {
    await init();
    if (!supabase) return { ok: false, error: 'Offline' };
    const { data: session } = await supabase.auth.getSession();
    const uid = session?.session?.user?.id;
    if (!uid) return { ok: false, error: 'Not signed in' };
    const ct = contentType || blob.type || 'image/jpeg';
    const ext = ct.includes('png') ? 'png' : ct.includes('webp') ? 'webp' : 'jpg';
    const path = `fb/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const { error } = await supabase.storage.from('feedback-images').upload(path, blob, { contentType: ct, upsert: false });
    if (error) return { ok: false, error: error.message || error };
    const { data: pub } = supabase.storage.from('feedback-images').getPublicUrl(path);
    return { ok: true, url: pub.publicUrl };
  }

  /* ── Feedbacks ─────────────────────────────────────────── */
  async function fetchFeedbacks() {
    await init();
    if (!supabase) return [];
    const { data, error } = await supabase
      .from('feedbacks')
      .select('id,author_name,rating,comment,image_url,created_at')
      .eq('is_approved', true)
      .eq('is_hidden', false)
      .order('created_at', { ascending: false })
      .limit(50);
    if (error) return [];
    return data || [];
  }

  async function fetchFeedbacksAdmin() {
    const uid = await requireAdminUid();
    if (!uid) return [];
    const { data, error } = await supabase
      .from('feedbacks')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) {
      recordDbError('fetchFeedbacksAdmin', 'feedbacks', error);
      return [];
    }
    return data || [];
  }

  async function submitFeedback(payload) {
    await init();
    if (!supabase) return { ok: false, error: 'Offline' };
    const { data: session } = await supabase.auth.getSession();
    const uid = session?.session?.user?.id;
    if (!uid) return { ok: false, error: 'Not signed in' };
    const row = {
      user_id: uid,
      author_name: String(payload.author_name || 'Anonymous').trim(),
      rating: Math.min(5, Math.max(1, Number(payload.rating) || 5)),
      comment: String(payload.comment || '').trim(),
      image_url: payload.image_url || null,
      is_approved: false,
      is_hidden: false,
    };
    const { error } = await supabase.from('feedbacks').insert(row);
    return error ? { ok: false, error: error.message || error } : { ok: true };
  }

  async function adminSaveFeedback(row) {
    const uid = await requireAdminUid();
    if (!uid) return { ok: false, error: 'Forbidden' };
    const payload = {
      author_name: row.author_name,
      rating: Number(row.rating) || 5,
      comment: row.comment || '',
      image_url: row.image_url || null,
      is_approved: row.is_approved !== false,
      is_hidden: row.is_hidden === true,
      updated_at: new Date().toISOString(),
    };
    if (row.id) {
      const { error } = await supabase.from('feedbacks').update(payload).eq('id', row.id);
      if (error) recordDbError('adminSaveFeedback', 'feedbacks', error);
      return error ? { ok: false, error } : { ok: true };
    }
    payload.user_id = null;
    const { error } = await supabase.from('feedbacks').insert(payload);
    if (error) recordDbError('adminSaveFeedback', 'feedbacks', error);
    return error ? { ok: false, error } : { ok: true };
  }

  async function adminDeleteFeedback(id) {
    const uid = await requireAdminUid();
    if (!uid) return { ok: false, error: 'Forbidden' };
    const { error } = await supabase.from('feedbacks').delete().eq('id', id);
    if (error) recordDbError('adminDeleteFeedback', 'feedbacks', error);
    return error ? { ok: false, error } : { ok: true };
  }

  async function adminToggleFeedbackApproval(id, approved) {
    const uid = await requireAdminUid();
    if (!uid) return { ok: false, error: 'Forbidden' };
    const { error } = await supabase.from('feedbacks').update({
      is_approved: !!approved,
      updated_at: new Date().toISOString(),
    }).eq('id', id);
    if (error) recordDbError('adminToggleFeedbackApproval', 'feedbacks', error);
    return error ? { ok: false, error } : { ok: true };
  }

  async function adminToggleFeedbackHidden(id, hidden) {
    const uid = await requireAdminUid();
    if (!uid) return { ok: false, error: 'Forbidden' };
    const { error } = await supabase.from('feedbacks').update({
      is_hidden: !!hidden,
      updated_at: new Date().toISOString(),
    }).eq('id', id);
    if (error) recordDbError('adminToggleFeedbackHidden', 'feedbacks', error);
    return error ? { ok: false, error } : { ok: true };
  }

  /* ── Activity Logs ─────────────────────────────────────── */
  async function writeLog(action, entity, entityId, detail) {
    await init();
    if (!supabase) return;
    try {
      const { data: session } = await supabase.auth.getSession();
      const uid = session?.session?.user?.id || null;
      await supabase.from('activity_logs').insert({
        actor_id: uid,
        action: String(action),
        entity: entity || null,
        entity_id: entityId ? String(entityId) : null,
        detail: detail || null,
      });
    } catch (_) { }
  }

  async function fetchLogs(limit = 200, filter = '') {
    const uid = await requireAdminUid();
    if (!uid) return [];
    let q = supabase.from('activity_logs').select('*, profiles(full_name)').order('created_at', { ascending: false }).limit(limit);
    if (filter && filter !== 'all') q = q.ilike('action', `${filter}%`);
    let { data, error } = await q;
    if (error) {
      // Fallback without relational join if FK or profiles.full_name is missing in DB
      let qPlain = supabase.from('activity_logs').select('*').order('created_at', { ascending: false }).limit(limit);
      if (filter && filter !== 'all') qPlain = qPlain.ilike('action', `${filter}%`);
      const plain = await qPlain;
      if (plain.error) {
        recordDbError('fetchLogs', 'activity_logs', plain.error);
        return [];
      }
      data = plain.data;
    }
    return data || [];
  }

  /* ── Behavioral Analytics ─────────────────────────────── */
  function getCairoHour(dateInput) {
    const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
    try {
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Africa/Cairo',
        hour: '2-digit',
        hour12: false,
      }).formatToParts(d);
      const h = Number(parts.find((p) => p.type === 'hour')?.value);
      if (Number.isFinite(h)) return h % 24;
    } catch (_) {}
    return (d.getUTCHours() + 2) % 24;
  }

  function getTodayStartIso() {
    const now = new Date();
    try {
      const ymd = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Africa/Cairo',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(now);
      const offsetStr = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Africa/Cairo',
        timeZoneName: 'shortOffset',
      })
        .formatToParts(now)
        .find((p) => p.type === 'timeZoneName')?.value || 'GMT+2';
      const m = offsetStr.match(/GMT([+-]\d{1,2})(?::(\d{2}))?/i);
      const signH = m ? Number(m[1]) : 2;
      const mins = m && m[2] ? Number(m[2]) : 0;
      const sign = signH >= 0 ? '+' : '-';
      const absH = String(Math.abs(signH)).padStart(2, '0');
      const absM = String(mins).padStart(2, '0');
      return new Date(`${ymd}T00:00:00${sign}${absH}:${absM}`).toISOString();
    } catch (_) {
      const t = new Date(now);
      t.setHours(0, 0, 0, 0);
      return t.toISOString();
    }
  }

  async function saveAnalyticsEvent(event, opts = {}) {
    await init();
    if (!supabase) return { ok: false };

    const row = {
      event_type: String(event.event_type || 'page_view'),
      product_id: event.product_id || null,
      product_name: event.product_name || null,
      session_id: event.session_id || null,
      duration_sec: event.duration_sec != null ? Math.floor(Number(event.duration_sec)) : null,
      page: event.page || null,
      ip_address: event.ip_address || null,
      city: event.city || null,
      country: event.country || null,
      country_code: event.country_code || null,
      page_path: event.page_path || null,
    };

    if (opts && opts.keepalive && window.Trump_SUPABASE_URL && window.Trump_SUPABASE_ANON_KEY && typeof fetch === 'function') {
      try {
        const { data: session } = await supabase.auth.getSession();
        const token = session?.session?.access_token || window.Trump_SUPABASE_ANON_KEY;
        const res = await fetch(`${window.Trump_SUPABASE_URL}/rest/v1/analytics_events`, {
          method: 'POST',
          keepalive: true,
          headers: {
            apikey: window.Trump_SUPABASE_ANON_KEY,
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
            Prefer: 'return=minimal',
          },
          body: JSON.stringify(row),
        });
        if (res.ok) return { ok: true };
      } catch (_) {}
    }

    const { error } = await supabase.from('analytics_events').insert(row);
    if (error) console.warn('Trump Analytics save:', error.message);
    return error ? { ok: false } : { ok: true };
  }

  async function fetchAnalyticsData() {
    const uid = await requireAdminUid();
    if (!uid) return null;

    const fiveMinAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    const todayISO = getTodayStartIso();

    const [liveRes, viewsRes, durRes, todayRes, geoRes, hourlyRes, pageRes] = await Promise.all([
      // Live visitors (last 5 min — full context for live feed & count)
      supabase
        .from('analytics_events')
        .select('session_id,page,page_path,city,country,country_code,ip_address,event_type,created_at')
        .gte('created_at', fiveMinAgo)
        .order('created_at', { ascending: false })
        .limit(5000),
      // All product views (all time)
      supabase
        .from('analytics_events')
        .select('product_id,product_name')
        .eq('event_type', 'product_view')
        .limit(10000),
      // Product exit durations (all time)
      supabase
        .from('analytics_events')
        .select('product_id,product_name,duration_sec')
        .eq('event_type', 'product_exit')
        .not('duration_sec', 'is', null)
        .limit(10000),
      // Today's unique sessions across all events
      supabase
        .from('analytics_events')
        .select('session_id')
        .gte('created_at', todayISO)
        .limit(10000),
      // Geo breakdown today (city, country, or IP)
      supabase
        .from('analytics_events')
        .select('session_id,city,country,country_code,ip_address')
        .gte('created_at', todayISO)
        .or('city.not.is.null,country.not.is.null,ip_address.not.is.null')
        .limit(10000),
      // Hourly traffic today
      supabase
        .from('analytics_events')
        .select('created_at,session_id')
        .gte('created_at', todayISO)
        .limit(10000),
      // Page path breakdown today
      supabase
        .from('analytics_events')
        .select('page_path,page,session_id,event_type')
        .in('event_type', ['page_view', 'heartbeat', 'product_view'])
        .gte('created_at', todayISO)
        .limit(10000),
    ]);

    const firstErr = [liveRes, viewsRes, durRes, todayRes, geoRes, hourlyRes, pageRes].find((r) => r.error)?.error;
    if (firstErr) {
      recordDbError('fetchAnalyticsData', 'analytics_events', firstErr);
    }

    // Live visitors & active session breakdown
    const liveSessionMap = {};
    (liveRes.data || []).forEach((r) => {
      if (!r.session_id) return;
      if (!liveSessionMap[r.session_id]) {
        liveSessionMap[r.session_id] = {
          session_id: r.session_id,
          page: r.page_path || r.page || '/',
          city: r.city || null,
          country: r.country || null,
          country_code: r.country_code || null,
          ip_address: r.ip_address || null,
          last_seen: r.created_at,
          event_type: r.event_type,
        };
      } else {
        const cur = liveSessionMap[r.session_id];
        if (!cur.city && r.city) cur.city = r.city;
        if (!cur.country && r.country) cur.country = r.country;
        if (!cur.country_code && r.country_code) cur.country_code = r.country_code;
        if (!cur.ip_address && r.ip_address) cur.ip_address = r.ip_address;
      }
    });
    const liveSessions = Object.values(liveSessionMap)
      .sort((a, b) => new Date(b.last_seen) - new Date(a.last_seen))
      .slice(0, 25);
    const liveVisitors = Object.keys(liveSessionMap).length;
    const todayVisitors = new Set((todayRes.data || []).map((r) => r.session_id).filter(Boolean)).size;

    // Product stats (merge views + exit durations)
    const viewCounts = {};
    const viewNames = {};
    (viewsRes.data || []).forEach((r) => {
      if (!r.product_id) return;
      viewCounts[r.product_id] = (viewCounts[r.product_id] || 0) + 1;
      if (r.product_name) viewNames[r.product_id] = r.product_name;
    });
    const durTotals = {};
    const durCounts = {};
    (durRes.data || []).forEach((r) => {
      if (!r.product_id || r.duration_sec == null) return;
      durTotals[r.product_id] = (durTotals[r.product_id] || 0) + Number(r.duration_sec);
      durCounts[r.product_id] = (durCounts[r.product_id] || 0) + 1;
      if (!viewNames[r.product_id] && r.product_name) viewNames[r.product_id] = r.product_name;
      if (!viewCounts[r.product_id]) viewCounts[r.product_id] = 1;
    });
    const productStats = Object.keys(viewCounts)
      .map((id) => ({
        id,
        name: viewNames[id] || id,
        views: viewCounts[id],
        avgDuration: durCounts[id] ? Math.round(durTotals[id] / durCounts[id]) : 0,
      }))
      .sort((a, b) => b.views - a.views);

    // Geo stats: group by city+country, count unique sessions
    const geoMap = {};
    (geoRes.data || []).forEach((r) => {
      const city = r.city || 'Unknown';
      const country = r.country || 'Unknown';
      const cc = r.country_code || '??';
      const key = `${city}||${country}||${cc}`;
      if (!geoMap[key]) geoMap[key] = { city, country, country_code: cc, sessions: new Set(), ips: new Set() };
      if (r.session_id) geoMap[key].sessions.add(r.session_id);
      if (r.ip_address) geoMap[key].ips.add(r.ip_address);
    });
    const geoStats = Object.values(geoMap)
      .map((g) => ({
        city: g.city,
        country: g.country,
        country_code: g.country_code,
        sessions: g.sessions.size || g.ips.size || 1,
        unique_ips: g.ips.size,
      }))
      .sort((a, b) => b.sessions - a.sessions)
      .slice(0, 20);

    // Hourly traffic: count unique sessions per hour in Cairo time
    const hourlyMap = {};
    for (let h = 0; h < 24; h++) hourlyMap[h] = { sessions: new Set(), events: 0 };
    (hourlyRes.data || []).forEach((r) => {
      const cairoHour = getCairoHour(r.created_at);
      hourlyMap[cairoHour].events++;
      if (r.session_id) hourlyMap[cairoHour].sessions.add(r.session_id);
    });
    const hourlyStats = Array.from({ length: 24 }, (_, h) => ({
      hour: h,
      label: `${String(h).padStart(2, '0')}:00`,
      sessions: hourlyMap[h].sessions.size,
      events: hourlyMap[h].events,
    }));

    // Page breakdown today
    const pageMap = {};
    (pageRes.data || []).forEach((r) => {
      const p = r.page_path || r.page || 'unknown';
      if (!pageMap[p]) pageMap[p] = { sessions: new Set() };
      if (r.session_id) pageMap[p].sessions.add(r.session_id);
    });
    const pageStats = Object.entries(pageMap)
      .map(([page, v]) => ({ page, sessions: v.sessions.size }))
      .sort((a, b) => b.sessions - a.sessions)
      .slice(0, 10);

    return { liveVisitors, todayVisitors, liveSessions, productStats, geoStats, hourlyStats, pageStats };
  }

  async function adminClearTodayAnalytics() {
    const uid = await requireAdminUid();
    if (!uid) return { ok: false, error: 'Not admin' };

    const todayISO = getTodayStartIso();

    const { error } = await supabase
      .from('analytics_events')
      .delete()
      .gte('created_at', todayISO);

    if (error) return { ok: false, error: error.message };
    writeLog('DELETE', 'analytics', 'today', 'Admin cleared today analytics');
    return { ok: true };
  }

  return {
    onRealtimeChange,
    init,
    hasRemote,
    isRemote,
    ensureBackend,
    getLastDbError,
    clearLastDbError,
    get client() {
      return supabase;
    },
    fetchProducts,
    fetchProductBySlugOrId,
    fetchCategories,
    fetchAnnouncements,
    fetchAnnouncementsAdmin,
    adminUpsertAnnouncement,
    adminDeleteAnnouncement,
    fetchNavigationLinks,
    adminUpsertNavigationLink,
    adminDeleteNavigationLink,
    getSiteSetting,
    getMaintenanceSetting,
    fetchMarqueeText,
    setMarqueeText,
    adminSetSiteSetting,
    fetchHomepageJson,
    fetchLegalReturnsJson,
    fetchShippingFreeThresholdEgp,
    saveContactMessage,
    fetchContactMessages,
    fetchPaymentWallets,
    fetchShippingZonesConfig,
    uploadProductImageBlob,
    uploadSiteImageBlob,
    uploadOrderProofBlob,
    newsletterSubscribe,
    fetchWishlistProductIds,
    wishlistAdd,
    wishlistRemove,
    getSessionUser,
    getVerifiedSession,
    isAnonymousUser,
    clearAdminCache,
    fetchMyProfile,
    fetchAccountDashboardUser,
    saveProfileRemote,
    fetchCoupons,
    fetchOrders,
    fetchUsers,
    fetchExpenses,
    saveOrder,
    savePendingOrderClaim,
    claimPendingAnonymousOrder,
    updateOrderStatus,
    updateOrderPayment,
    loadCartFromRemote,
    persistCartRemote,
    isAdminUid,
    adminSaveProduct,
    adminDeleteProduct,
    adminUpsertCategory,
    adminSaveCoupon,
    adminDeleteCoupon,
    adminSaveExpense,
    adminDeleteExpense,
    adminSetUserRole,
    decrementSizeStock,
    saveAnalyticsEvent,
    fetchAnalyticsData,
    uploadOrderProofBlob,
    uploadFeedbackImageBlob,
    fetchFeedbacks,
    fetchFeedbacksAdmin,
    submitFeedback,
    adminSaveFeedback,
    adminDeleteFeedback,
    adminToggleFeedbackApproval,
    adminToggleFeedbackHidden,
    writeLog,
    fetchLogs,
    adminDeleteOrder,
    adminClearTodayAnalytics,
  };
})();
