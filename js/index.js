function buildHeroTitleLines(lines, emIdx) {
  if (!lines || !lines.length) return '';
  return lines
    .map((line, i) => {
      const inner = i === emIdx ? `<em>${escapeHtml(line)}</em>` : escapeHtml(line);
      return i < lines.length - 1 ? inner + '<br>' : inner;
    })
    .join('');
}

function heroImageUrls(h) {
  if (!h) return [];
  if (Array.isArray(h.imageUrls) && h.imageUrls.length) return h.imageUrls.map(String).filter(Boolean);
  if (h.imageUrl) return [String(h.imageUrl)];
  return [];
}

function initHeroCarousel(mountEl) {
  const slides = mountEl.querySelectorAll('.hero-slide');
  if (slides.length <= 1) return;
  const isMobile = window.matchMedia('(max-width: 768px)').matches;
  if (isMobile) return;
  let idx = 0;
  const dots = mountEl.querySelectorAll('.hero-dot');
  const show = (j) => {
    const n = slides.length;
    idx = ((j % n) + n) % n;
    slides.forEach((s, k) => s.classList.toggle('active', k === idx));
    dots.forEach((d, k) => d.classList.toggle('active', k === idx));
  };
  dots.forEach((d, i) => {
    d.addEventListener('click', () => show(i));
  });
  setInterval(() => show(idx + 1), 6500);
}
let __homeProducts = [];
let __homeRenderToken = 0;

function renderFeaturedProgressive(list) {
  const gridEl = document.getElementById('featuredGrid');
  if (!gridEl) return;
  __homeRenderToken += 1;
  const token = __homeRenderToken;
  if (!list.length) {
    gridEl.innerHTML = '<p style="text-align:center;color:var(--gray-500);padding:40px">No products yet.</p>';
    return;
  }
  const isMobile = window.matchMedia('(max-width: 768px)').matches;
  if (isMobile) {
    gridEl.innerHTML = list.map(renderProductCard).join('');
    return;
  }
  gridEl.innerHTML = '';
  let i = 0;
  const step = () => {
    if (token !== __homeRenderToken) return;
    const end = Math.min(i + 4, list.length);
    gridEl.insertAdjacentHTML('beforeend', list.slice(i, end).map(renderProductCard).join(''));
    i = end;
    if (i < list.length) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function renderHero(h) {
  if (!h) return '';
  const urls = heroImageUrls(h);
  const pre = escapeHtml(h.pre || 'HAUTE COUTURE STREETWEAR');
  const title = buildHeroTitleLines(h.titleLines || [], h.titleEmLineIndex);
  const sub = escapeHtml(h.sub || '');
  const scroll = escapeHtml(h.scrollLabel || 'Scroll to Discover');
  const ctas = (h.ctas || [])
    .map(
      (c) =>
        `<a href="${escapeHtml(c.href || '#')}" class="btn ${c.style === 'outline' ? 'btn-outline' : 'btn-primary'}">${escapeHtml(
          c.label || ''
        )}</a>`
    )
    .join('');
  const imgs = urls.length ? urls : [];
  const slidesHtml = imgs
    .map(
      (u, i) =>
        `<div class="hero-slide${i === 0 ? ' active' : ''}"><img src="${escapeHtml(u)}" alt="" / loading="lazy"></div>`
    )
    .join('');
  const dotsHtml =
    imgs.length > 1
      ? `<div class="hero-carousel-dots" aria-hidden="true">${imgs
          .map((_, i) => `<button type="button" class="hero-dot${i === 0 ? ' active' : ''}" aria-label="Slide ${i + 1}"></button>`)
          .join('')}</div>`
      : '';
  const bgBlock =
    imgs.length > 0
      ? `<div class="hero-bg hero-bg-slides">${slidesHtml}</div>`
      : `<div class="hero-bg"></div>`;
  return `
  ${bgBlock}
  <div class="hero-overlay"></div>
  <div class="hero-content">
    <div class="hero-badge">
      <span class="hero-badge-dot"></span>
      <span>Exclusive 2026 Collection · Cairo</span>
    </div>
    <p class="hero-pre">${pre}</p>
    <h1 class="hero-title">${title}</h1>
    <p class="hero-sub">${sub}</p>
    <div class="hero-actions">${ctas}</div>
    ${dotsHtml}
  </div>
  <div class="hero-pillars">
    <div class="hero-pillar">
      <span class="pillar-num">01</span>
      <div class="pillar-text">
        <strong>Haute Streetwear</strong>
        <p>100% Egyptian Heavyweight Cotton</p>
      </div>
    </div>
    <div class="hero-pillar">
      <span class="pillar-num">02</span>
      <div class="pillar-text">
        <strong>Limited Editions</strong>
        <p>Strictly finite drops</p>
      </div>
    </div>
    <div class="hero-pillar">
      <span class="pillar-num">03</span>
      <div class="pillar-text">
        <strong>Concierge Express</strong>
        <p>Cairo same-day dispatch</p>
      </div>
    </div>
  </div>
  <div class="hero-scroll">
    <div class="hero-scroll-line"></div>
    <span>${scroll}</span>
  </div>`;
}

function renderCategoryGrid(categories) {
  const list = categories || [];
  return list
    .map((c, idx) => {
      const img = escapeHtml(c.image_url || '');
      const name = escapeHtml(c.name || '');
      const href = `shop.html?cat=${encodeURIComponent(c.id)}`;
      const num = String(idx + 1).padStart(2, '0');
      return `
    <div class="cat-item" onclick="location.href='${href}'">
      <img src="${img}" alt="${name}" loading="lazy" decoding="async" />
      <div class="cat-overlay">
        <span class="cat-num">${num} / ARCHIVE</span>
        <div class="cat-label">${name}</div>
        <a href="${href}" class="cat-link">Discover Collection <span>&rarr;</span></a>
      </div>
    </div>`;
    })
    .join('');
}

function renderProductCard(p) {
  const href = productPublicHref(p);
  const out = !productHasBuyableStock(p);
  const btnLabel = out ? 'Out of stock' : 'Add to Cart';
  const encHref = escapeHtml(href);
  const btnClick = out ? '' : `onclick="event.stopPropagation();quickAddFromCard('${encodeURIComponent(p.id)}')"`;
  const btnAttrs = out ? ' type="button" class="btn" disabled' : ` type="button" class="btn" ${btnClick}`;
  const priceHtml = p.comparePrice
    ? `<span class="product-price-old">${formatPrice(p.comparePrice)}</span><span class="product-price-new">${formatPrice(p.price)}</span>`
    : formatPrice(p.price);
  return `
    <div class="product-card" data-product-id="${p.id}" onclick="location.href='${encHref}'">
      <div class="product-img-wrap">
        ${p.badge ? `<div style="position:absolute;top:12px;left:12px;z-index:2;background:var(--white);color:var(--black);font-size:9px;letter-spacing:.15em;text-transform:uppercase;padding:4px 10px;">${escapeHtml(p.badge)}</div>` : ''}
        <img src="${escapeHtml(p.image)}" alt="${escapeHtml(p.name)}" loading="lazy" decoding="async" />
        <div class="product-overlay">
          <button${btnAttrs}>${btnLabel}</button>
        </div>
      </div>
      <div class="product-info">
        <div class="product-name">${escapeHtml(p.name)}</div>
        <div class="product-price">${priceHtml}</div>
      </div>
    </div>`;
}

async function quickAddFromCard(encodedId) {
  const id = decodeURIComponent(encodedId);
  const products = __homeProducts.length ? __homeProducts : await TrumpApi.fetchProducts();
  const p = products.find((x) => String(x.id) === String(id));
  const sz = p ? firstBuyableSize(p) : '';
  if (p && sz !== undefined && sz !== null && String(sz) !== '') Cart.add(p, sz);
}

async function handleNewsletter(e) {
  e.preventDefault();
  const input = e.target.querySelector('input[type="email"]');
  const email = input && input.value.trim();
  if (!email) return;
  const r = await TrumpApi.newsletterSubscribe(email);
  if (r.ok) showToast('Thank you for subscribing.');
  else showToast('Could not subscribe — try again later.');
  e.target.reset();
}

document.addEventListener('DOMContentLoaded', async () => {
  try {
    const isMobile = window.matchMedia('(max-width: 768px)').matches;
    const ok = await mountStandardShell('home');
    initLoader();
    if (!ok) {
      const grid = document.getElementById('featuredGrid');
      if (grid) {
        grid.innerHTML =
          '<p style="grid-column:1/-1;text-align:center;color:var(--gray-500);padding:48px 24px">Connect Supabase in <strong>js/config.js</strong> and run the SQL in <strong>supabase/</strong> to load products and content.</p>';
      }
      return;
    }

    const hpPromise = TrumpApi.fetchHomepageJson();
    const categoriesPromise = TrumpApi.fetchCategories();
    const productsPromise = TrumpApi.fetchProducts();

    // 1) Hero first.
    const hp = await hpPromise;

    const heroEl = document.getElementById('homeHeroMount');
    if (heroEl) {
      heroEl.innerHTML = renderHero(hp.hero);
      initHeroCarousel(heroEl);
    }

    // 2) Categories next.
    const categories = await categoriesPromise;
    const catHdr = document.getElementById('categorySectionHeader');
    if (catHdr) {
      const ch = hp.categories || {};
      const titleBlock = ch.titleHtml ? `<h2 class="section-title">${ch.titleHtml}</h2>` : '';
      catHdr.innerHTML = `<p class="section-label">${escapeHtml(ch.sectionLabel || '')}</p>${titleBlock}`;
    }
    const catGrid = document.getElementById('categoryGridMount');
    if (catGrid) {
      const pubCats = (categories || []).filter((c) => c.visibility !== 'private');
      catGrid.innerHTML = renderCategoryGrid(pubCats);
    }

    const feat = hp.featured || {};
    const featHdr = document.getElementById('featuredSectionHeader');
    if (featHdr) {
      featHdr.innerHTML = `
      <p class="section-label">${escapeHtml(feat.sectionLabel || '')}</p>
      <h2 class="section-title">${escapeHtml(feat.sectionTitle || '')}<em>${escapeHtml(feat.sectionTitleEm || '')}</em></h2>`;
    }
    // 3) Featured products after that.
    const products = await productsPromise;
    __homeProducts = products || [];
    const configuredLimit = Number(feat.limit) > 0 ? Number(feat.limit) : 12;
    const limit = Math.max(configuredLimit, 12);
    const featured = __homeProducts.slice(0, limit);
    renderFeaturedProgressive(featured);

    const fCta = feat.cta || { label: 'View All Products', href: 'shop.html', style: 'outline' };
    const ctaWrap = document.getElementById('featuredCtaWrap');
    if (ctaWrap) {
      ctaWrap.innerHTML = `<a href="${escapeHtml(fCta.href || 'shop.html')}" class="btn btn-outline">${escapeHtml(
        fCta.label || 'View All'
      )}</a>`;
    }

    const sp = hp.split || {};
    const splitMount = document.getElementById('splitSectionMount');
    if (splitMount) {
      const cta = sp.cta || { label: '', href: 'shop.html' };
      const splitUrls =
        Array.isArray(sp.imageUrls) && sp.imageUrls.length
          ? sp.imageUrls.map(String).filter(Boolean)
          : sp.imageUrl
            ? [String(sp.imageUrl)]
            : [];
      const splitImgs =
        splitUrls.length > 1
          ? `<div class="split-img split-img-grid" style="animation:fadeUp 1s ease both">${splitUrls
              .map((u) => `<div class="split-img-cell"><img src="${escapeHtml(u)}" alt="" loading="lazy" /></div>`)
              .join('')}</div>`
          : `<div class="split-img" style="animation:fadeUp 1s ease both">
        <img src="${escapeHtml(splitUrls[0] || '')}" alt="" loading="lazy" />
      </div>`;
      splitMount.innerHTML = `
      ${splitImgs}
      <div class="split-text">
        <p class="section-label">${escapeHtml(sp.label || '')}</p>
        <h2 class="section-title">${escapeHtml(sp.titleLine1 || '')}<br><em>${escapeHtml(sp.titleLine2Em || '')}</em></h2>
        <div class="divider"></div>
        ${(sp.paragraphs || []).map((t) => `<p>${escapeHtml(t)}</p>`).join('')}
        <a href="${escapeHtml(cta.href || '#')}" class="btn btn-primary">${escapeHtml(cta.label || '')}</a>
      </div>`;
    }


    const nl = hp.newsletter || {};
    const nlEl = document.getElementById('newsletterSectionMount');
    if (nlEl) {
      nlEl.innerHTML = `
      <p class="section-label">${escapeHtml(nl.sectionLabel || '')}</p>
      <h2 class="section-title">${escapeHtml(nl.titleLine1 || '')}<em>${escapeHtml(nl.titleEm || '')}</em></h2>
      <p>${escapeHtml(nl.body || '')}</p>
      <form class="newsletter-form" onsubmit="handleNewsletter(event)">
        <input type="email" class="newsletter-input" placeholder="${escapeHtml(nl.placeholder || '')}" required />
        <button type="submit" class="btn btn-primary" style="white-space:nowrap">${escapeHtml(nl.buttonLabel || '')}</button>
      </form>`;
    }

    if (!isMobile) {
      const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((e) => {
          if (e.isIntersecting) {
            e.target.style.opacity = '1';
            e.target.style.transform = 'translateY(0)';
          }
        });
      },
        { threshold: 0.1 }
      );
      document.querySelectorAll('.product-card, .stat-item, .split-section').forEach((el) => {
        el.style.opacity = '0';
        el.style.transform = 'translateY(30px)';
        el.style.transition = 'opacity 0.7s ease, transform 0.7s ease';
        observer.observe(el);
      });
    }
  } catch (err) {
    console.error('Trump index:', err);
    const grid = document.getElementById('featuredGrid');
    if (grid) {
      grid.innerHTML =
        '<p style="grid-column:1/-1;text-align:center;color:var(--gray-500);padding:48px">Something went wrong loading the page. Check the browser console and your Supabase configuration.</p>';
    }
  } finally {}
});

/* ── Feedback Slider ─────────────────────────────────── */
function renderFeedbackCard(f) {
  const imgBlock = f.image_url
    ? `<img src="${escapeHtml(f.image_url)}" class="feedback-card-img" alt="" loading="lazy" decoding="async" />`
    : '';
  const initial = (f.author_name || 'A').charAt(0).toUpperCase();
  const dateStr = f.created_at
    ? new Date(f.created_at).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })
    : '';
  return `
    <div class="feedback-card">
      ${imgBlock}
      <div class="feedback-stars">
        ${'x'.repeat(f.rating).split('').map(() => '<span class="star">\u2605</span>').join('')}
        ${'x'.repeat(5 - f.rating).split('').map(() => '<span class="star empty">\u2606</span>').join('')}
      </div>
      <p class="feedback-comment">${escapeHtml(f.comment || '')}</p>
      <div class="feedback-meta">
        <div class="feedback-avatar">${escapeHtml(initial)}</div>
        <div>
          <div class="feedback-name">${escapeHtml(f.author_name || 'Customer')}</div>
          <div class="feedback-date">${dateStr}</div>
        </div>
      </div>
    </div>`;
}

async function initFeedbackSlider() {
  const slider = document.getElementById('feedbackSlider');
  const dotsEl = document.getElementById('feedbackDots');
  if (!slider) return;

  let feedbacks = [];
  try { feedbacks = await TrumpApi.fetchFeedbacks(); } catch (_) {}
  if (!feedbacks || !feedbacks.length) {
    slider.innerHTML = '<div style="padding:40px 0;color:var(--gray-500);font-size:14px;text-align:center;width:100%">No reviews yet \u2014 be the first!</div>';
    return;
  }

  slider.innerHTML = feedbacks.map(renderFeedbackCard).join('');

  // Dot indicators
  if (dotsEl && feedbacks.length > 1) {
    dotsEl.innerHTML = feedbacks.map((_, i) =>
      `<button class="feedback-dot${i === 0 ? ' active' : ''}" aria-label="Slide ${i + 1}"></button>`
    ).join('');
    const dots = dotsEl.querySelectorAll('.feedback-dot');
    const cards = slider.querySelectorAll('.feedback-card');
    const updateDots = () => {
      const sl = slider.scrollLeft;
      const cardW = cards[0] ? cards[0].offsetWidth + 24 : 1;
      const idx = Math.round(sl / cardW);
      dots.forEach((d, i) => d.classList.toggle('active', i === idx));
    };
    slider.addEventListener('scroll', updateDots, { passive: true });
    dots.forEach((dot, i) => {
      dot.addEventListener('click', () => {
        const cardW = cards[0] ? cards[0].offsetWidth + 24 : 0;
        slider.scrollTo({ left: i * cardW, behavior: 'smooth' });
      });
    });
  }

  // Drag-to-scroll (desktop)
  let isDown = false, startX = 0, scrollL = 0;
  slider.addEventListener('mousedown', (e) => {
    isDown = true;
    slider.classList.add('is-dragging');
    startX = e.pageX - slider.offsetLeft;
    scrollL = slider.scrollLeft;
  });
  slider.addEventListener('mouseleave', () => { isDown = false; slider.classList.remove('is-dragging'); });
  slider.addEventListener('mouseup', () => { isDown = false; slider.classList.remove('is-dragging'); });
  slider.addEventListener('mousemove', (e) => {
    if (!isDown) return;
    e.preventDefault();
    const x = e.pageX - slider.offsetLeft;
    slider.scrollLeft = scrollL - (x - startX) * 1.2;
  });
}

// Auto-init feedback slider & Realtime updates when page loads
document.addEventListener('DOMContentLoaded', () => {
  const isMobile = window.matchMedia('(max-width: 768px)').matches;
  const delay = isMobile ? 2000 : 500;
  setTimeout(() => initFeedbackSlider(), delay);

  if (typeof TrumpApi !== 'undefined' && typeof TrumpApi.onRealtimeChange === 'function') {
    TrumpApi.onRealtimeChange(async (table, payload) => {
      if (table === 'products' || table === 'product_images') {
        const [products, hp] = await Promise.all([TrumpApi.fetchProducts(), TrumpApi.fetchHomepageJson()]);
        __homeProducts = products || [];
        const feat = hp.featured || {};
        const configuredLimit = Number(feat.limit) > 0 ? Number(feat.limit) : 12;
        renderFeaturedProgressive(__homeProducts.slice(0, Math.max(configuredLimit, 12)));
      } else if (table === 'categories') {
        const categories = await TrumpApi.fetchCategories();
        const catGrid = document.getElementById('categoryGridMount');
        if (catGrid) {
          catGrid.innerHTML = renderCategoryGrid((categories || []).filter((c) => c.visibility !== 'private'));
        }
      } else if (table === 'feedbacks') {
        initFeedbackSlider();
      } else if (table === 'site_settings' && (payload?.new?.key || payload?.old?.key) === 'homepage') {
        const [hp, products] = await Promise.all([TrumpApi.fetchHomepageJson(), TrumpApi.fetchProducts()]);
        const heroEl = document.getElementById('homeHeroMount');
        if (heroEl) {
          heroEl.innerHTML = renderHero(hp.hero);
          initHeroCarousel(heroEl);
        }
        const feat = hp.featured || {};
        const featHdr = document.getElementById('featuredSectionHeader');
        if (featHdr) {
          featHdr.innerHTML = `
          <p class="section-label">${escapeHtml(feat.sectionLabel || '')}</p>
          <h2 class="section-title">${escapeHtml(feat.sectionTitle || '')}<em>${escapeHtml(feat.sectionTitleEm || '')}</em></h2>`;
        }
        __homeProducts = products || [];
        const configuredLimit = Number(feat.limit) > 0 ? Number(feat.limit) : 12;
        renderFeaturedProgressive(__homeProducts.slice(0, Math.max(configuredLimit, 12)));
      }
    });
  }
});
