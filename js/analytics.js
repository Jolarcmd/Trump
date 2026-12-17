/**
 * Trump — Behavioral & Geo Analytics Tracker (analytics.js) v3
 *
 * Tracks: page views, live heartbeats, product views, time-on-product, and IP geolocation.
 * Uses HTTPS CORS geolocation APIs (ipwho.is -> geojs.io -> freeipapi.com) with timezone fallback.
 * Saves events to Supabase `analytics_events` table (with keepalive support on page exit).
 */
const TrumpAnalytics = (function () {
  let _sessionId = null;
  let _productViewStart = null;
  let _currentProductId = null;
  let _currentProductName = null;
  let _heartbeatTimer = null;
  let _currentPage = null;
  let _ready = false;

  // Geo cache — resolve once per session (only cached when valid city/country is resolved)
  let _geoCache = null;
  let _geoPromise = null;
  let _lastGeoAttemptAt = 0;

  /* ── Session ID ────────────────────────────────────────── */
  function getSessionId() {
    if (_sessionId) return _sessionId;
    try {
      let sid = sessionStorage.getItem('Trump_sid');
      if (!sid) {
        sid = 'sid_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
        sessionStorage.setItem('Trump_sid', sid);
      }
      _sessionId = sid;
    } catch (_) {
      _sessionId = 'sid_' + Date.now().toString(36);
    }
    return _sessionId;
  }

  function isValidGeo(g) {
    return !!(g && (g.city || g.country));
  }

  function timezoneFallbackGeo() {
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
      if (!tz || !tz.includes('/')) return null;
      const parts = tz.split('/');
      const city = parts[parts.length - 1].replace(/_/g, ' ').trim();
      const tzMap = {
        'Africa/Cairo': { country: 'Egypt', country_code: 'EG', city: 'Cairo' },
        'Asia/Riyadh': { country: 'Saudi Arabia', country_code: 'SA', city: 'Riyadh' },
        'Asia/Dubai': { country: 'United Arab Emirates', country_code: 'AE', city: 'Dubai' },
        'Asia/Kuwait': { country: 'Kuwait', country_code: 'KW', city: 'Kuwait' },
        'Asia/Qatar': { country: 'Qatar', country_code: 'QA', city: 'Doha' },
        'Europe/London': { country: 'United Kingdom', country_code: 'GB', city: 'London' },
        'Europe/Paris': { country: 'France', country_code: 'FR', city: 'Paris' },
        'Europe/Berlin': { country: 'Germany', country_code: 'DE', city: 'Berlin' },
      };
      if (tzMap[tz]) {
        return { ip: null, ...tzMap[tz] };
      }
      if (city) {
        return { ip: null, city, country: parts[0].replace(/_/g, ' '), country_code: null };
      }
    } catch (_) {}
    return null;
  }

  async function fetchJsonWithTimeout(url, ms = 4500) {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), ms) : null;
    try {
      const res = await fetch(url, {
        signal: ctrl ? ctrl.signal : undefined,
        cache: 'no-store',
      });
      if (!res.ok) return null;
      return await res.json();
    } catch (_) {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /* ── Geo lookup (cached per session, HTTPS multi-provider) ─ */
  async function getGeo() {
    if (isValidGeo(_geoCache)) return _geoCache;
    if (_geoPromise) return _geoPromise;

    try {
      const cached = sessionStorage.getItem('Trump_geo');
      if (cached) {
        const parsed = JSON.parse(cached);
        if (isValidGeo(parsed)) {
          _geoCache = parsed;
          return _geoCache;
        }
        sessionStorage.removeItem('Trump_geo');
      }
    } catch (_) {}

    // Avoid hammering providers if a lookup failed within the last 20 seconds
    if (_lastGeoAttemptAt && Date.now() - _lastGeoAttemptAt < 20000) {
      return timezoneFallbackGeo() || { ip: null, city: null, country: null, country_code: null };
    }
    _lastGeoAttemptAt = Date.now();

    _geoPromise = (async () => {
      try {
        // 1) ipwho.is (HTTPS, CORS, no API key)
        const d1 = await fetchJsonWithTimeout('https://ipwho.is/');
        if (d1 && d1.success !== false && (d1.city || d1.country)) {
          const geo = {
            ip: d1.ip || null,
            city: d1.city || d1.region || null,
            country: d1.country || null,
            country_code: d1.country_code || null,
          };
          _geoCache = geo;
          try { sessionStorage.setItem('Trump_geo', JSON.stringify(geo)); } catch (_) {}
          return geo;
        }

        // 2) geojs.io (HTTPS, CORS, no API key)
        const d2 = await fetchJsonWithTimeout('https://get.geojs.io/v1/ip/geo.json');
        if (d2 && (d2.city || d2.country)) {
          const geo = {
            ip: d2.ip || null,
            city: d2.city || d2.region || null,
            country: d2.country || null,
            country_code: d2.country_code || null,
          };
          _geoCache = geo;
          try { sessionStorage.setItem('Trump_geo', JSON.stringify(geo)); } catch (_) {}
          return geo;
        }

        // 3) freeipapi.com (HTTPS, CORS, no API key)
        const d3 = await fetchJsonWithTimeout('https://freeipapi.com/api/json');
        if (d3 && (d3.cityName || d3.countryName)) {
          const geo = {
            ip: d3.ipAddress || null,
            city: d3.cityName || d3.regionName || null,
            country: d3.countryName || null,
            country_code: d3.countryCode || null,
          };
          _geoCache = geo;
          try { sessionStorage.setItem('Trump_geo', JSON.stringify(geo)); } catch (_) {}
          return geo;
        }
      } catch (_) {
        /* silent — geo must never break the page */
      } finally {
        _geoPromise = null;
      }

      return timezoneFallbackGeo() || { ip: null, city: null, country: null, country_code: null };
    })();

    return _geoPromise;
  }

  function isAdminPagePath() {
    const p = (location.pathname || '').toLowerCase();
    return p.includes('admin');
  }

  /* ── Internal save ─────────────────────────────────────── */
  async function _save(payload, opts = {}) {
    try {
      if (isAdminPagePath()) return;
      if (typeof TrumpApi === 'undefined') return;
      const ok = await TrumpApi.ensureBackend();
      if (!ok) return;

      // For keepalive exit calls, use cached/timezone geo synchronously to avoid aborting before fetch
      let geo;
      if (opts.keepalive) {
        geo = _geoCache || timezoneFallbackGeo() || { ip: null, city: null, country: null, country_code: null };
      } else {
        geo = await getGeo();
      }

      await TrumpApi.saveAnalyticsEvent(
        {
          ...payload,
          ip_address: geo.ip,
          city: geo.city,
          country: geo.country,
          country_code: geo.country_code,
          page_path: location.pathname,
        },
        opts
      );
    } catch (_) {
      /* silent — analytics must never break the page */
    }
  }

  /* ── Public API ────────────────────────────────────────── */

  /** Call once per page (pass activePage string e.g. 'home', 'shop', 'cart') */
  function trackPageView(page) {
    if (isAdminPagePath()) return;
    _currentPage = page || location.pathname;
    if (!_ready) { _ready = true; }
    _save({
      event_type: 'page_view',
      page: _currentPage,
      session_id: getSessionId(),
    });

    /* Heartbeat every 30 s — keeps session "alive" for live-visitor count */
    clearInterval(_heartbeatTimer);
    _heartbeatTimer = setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      _save({
        event_type: 'heartbeat',
        page: _currentPage || location.pathname,
        session_id: getSessionId(),
      });
    }, 30000);
  }

  /** Call when a product detail page loads */
  function trackProductView(productId, productName) {
    if (isAdminPagePath()) return;
    _currentProductId = productId ? String(productId) : null;
    _currentProductName = productName || null;
    _productViewStart = Date.now();
    _save({
      event_type: 'product_view',
      product_id: _currentProductId,
      product_name: _currentProductName,
      page: _currentPage || 'product',
      session_id: getSessionId(),
    });
  }

  /** Call on page exit / visibility hidden to save time-on-page */
  function trackProductExit(useKeepalive = true) {
    if (!_currentProductId || !_productViewStart) return;
    const durationSec = Math.round((Date.now() - _productViewStart) / 1000);
    const pid = _currentProductId;
    const pname = _currentProductName;
    _productViewStart = null;
    if (durationSec < 2) return;
    _save(
      {
        event_type: 'product_exit',
        product_id: pid,
        product_name: pname,
        duration_sec: durationSec,
        page: _currentPage || 'product',
        session_id: getSessionId(),
      },
      { keepalive: useKeepalive }
    );
  }

  /* Register exit & visibility resume handlers */
  window.addEventListener('pagehide', () => trackProductExit(true));
  window.addEventListener('beforeunload', () => trackProductExit(true));
  window.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      trackProductExit(true);
    } else if (document.visibilityState === 'visible') {
      if (_currentProductId && !_productViewStart) {
        _productViewStart = Date.now();
      }
      if (_ready) {
        _save({
          event_type: 'heartbeat',
          page: _currentPage || location.pathname,
          session_id: getSessionId(),
        });
      }
    }
  });

  return { trackPageView, trackProductView, trackProductExit, getSessionId, getGeo };
})();
