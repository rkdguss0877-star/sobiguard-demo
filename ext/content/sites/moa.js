// 모아마켓(시연용 가상 쇼핑몰, localhost:8787) 어댑터
// 실제 쇼핑몰과 같은 방식으로 동작하되, 상품 정보는 쇼핑몰의 상품 API에서 읽는다.
(() => {
  const S = globalThis.SGSites;
  const T = globalThis.SGText;

  let catalogPromise = null;
  function catalog() {
    catalogPromise ||= fetch(`${globalThis.SG_WEB_BASE}data/products.json`, { cache: 'no-store' }).then((r) => r.json()).catch(() => []);
    return catalogPromise;
  }

  function toProduct(p, from) {
    return {
      site: 'moa',
      key: `moa:${p.id}`,
      id: p.id,
      url: `${globalThis.SG_WEB_BASE}product.html?id=${p.id}`,
      name: p.name,
      brand: p.brand,
      price: p.price,
      listPrice: p.originalPrice > p.price ? p.originalPrice : null,
      discountPct: p.originalPrice > p.price ? Math.round((1 - p.price / p.originalPrice) * 100) : 0,
      rating: p.rating,
      reviewCount: (p.reviews || []).length * 37,
      categoryPath: [p.category, p.subcategory].filter(Boolean),
      image: null,
      emoji: p.emoji,
      qty: 1,
      urgency: p.timedeal || from === 'timedeal' ? ['타임딜', '오늘만'] : [],
      signals: globalThis.SGPrice.parseSignals([p.timedeal || from === 'timedeal' ? '타임딜' : '', p.stockText || ''].join(' ')),
      source: '모아마켓 상품 API',
      raw: p,
    };
  }

  S.register({
    id: 'moa',
    name: '모아마켓(시연용)',
    researchInSite: true,
    match: (u) => u.href.startsWith(globalThis.SG_WEB_BASE) && !u.href.startsWith(globalThis.SG_WEB_BASE + 'ext/'),

    pageType(u = S.url()) {
      const p = '/' + u.pathname.slice(new URL(globalThis.SG_WEB_BASE).pathname.length);
      if (p === '/' || p === '/index.html') return 'home';
      if (p.startsWith('/search')) return 'search';
      if (p.startsWith('/product')) return 'product';
      if (p.startsWith('/checkout')) return 'checkout';
      if (p.startsWith('/complete')) return 'complete';
      if (p.startsWith('/orders')) return 'orders';
      return 'other';
    },

    searchQuery: (u = S.url()) => u.searchParams.get('q'),
    searchInputs: () => [...document.querySelectorAll('#search-input')],

    async extractProduct() {
      const u = S.url();
      const id = u.searchParams.get('id');
      const p = (await catalog()).find((x) => x.id === id);
      return p ? toProduct(p, u.searchParams.get('from')) : null;
    },

    /** 결제 화면의 상품 (모아마켓은 결제 화면에 상품 번호가 있음) */
    async checkoutProduct() {
      const root = document.querySelector('#checkout-root[data-product-id]');
      if (!root) return null;
      const p = (await catalog()).find((x) => x.id === root.dataset.productId);
      if (!p) return null;
      const prod = toProduct(p, S.url().searchParams.get('from'));
      prod.qty = Number(root.dataset.qty || 1);
      return prod;
    },

    async extractSearchResults() {
      const cat = await catalog();
      return [...document.querySelectorAll('.card[data-product-id]')]
        .map((c) => cat.find((x) => x.id === c.dataset.productId))
        .filter(Boolean)
        .map((p) => ({ key: `moa:${p.id}`, site: 'moa', name: p.name, price: p.price, rating: p.rating, reviewCount: (p.reviews || []).length * 37, url: `${globalThis.SG_WEB_BASE}product.html?id=${p.id}` }));
    },

    /** 시장가 비교용: 모아마켓은 전체 상품 목록을 바로 쓸 수 있음 */
    async allItems() {
      return (await catalog()).map((p) => ({ key: `moa:${p.id}`, site: 'moa', name: p.name, price: p.price, rating: p.rating, reviewCount: (p.reviews || []).length * 37, url: `${globalThis.SG_WEB_BASE}product.html?id=${p.id}`, specs: Object.entries(p.specs || {}).map(([label, value]) => ({ label, value: String(value) })), delivery: p.price >= 19800 ? '무료배송' : '배송비 3,000원' }));
    },

    /** 시연용: 쇼핑몰이 가진 지난 가격 기록 (실제 쇼핑몰에서는 소비가드가 직접 모은 기록만 씀) */
    priceHistory: (product) => ((product && product.raw && product.raw.priceHistory) || []).map(({ daysAgo, price }) => ({ t: Date.now() - daysAgo * 24 * 60 * 60 * 1000, p: price })),

    /** 검증 검색('단점'·'후기')일 때 보여 줄 단점 요약 */
    async researchSummary(q) {
      const words = T.tokens(T.stripResearchWords(q));
      if (!words.length) return [];
      return (await catalog())
        .filter((p) => words.some((w) => T.normalize([p.name, p.brand, p.subcategory, ...(p.keywords || [])].join(' ')).includes(w)))
        .slice(0, 3)
        .map((p) => ({ name: p.name, drawbacks: (p.drawbacks || []).map((d) => d.text), lowReviews: (p.reviews || []).filter((r) => r.rating <= 3).map((r) => r.text) }));
    },

    isBuyButton: (el) => !!el && el.matches('#buy-now'),
    isCartButton: () => false,
    isPayButton: (el) => !!el && el.matches('#pay-btn'),

    extractCheckout() {
      const root = document.querySelector('#checkout-root');
      return { total: root ? Number(root.dataset.total) || null : null, names: [S.text(document.querySelector('#order-item strong'))].filter(Boolean) };
    },

    async fetchReviews(product) {
      const p = product.raw;
      if (!p || !p.reviews) return null;
      const reviews = p.reviews.map((r, i) => ({ id: `${p.id}-${i}`, rating: r.rating, title: '', content: r.text, survey: [] }));
      const dist = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
      for (const r of reviews) dist[r.rating] += 37;
      return { all: reviews, low: reviews.filter((r) => r.rating <= 3), distribution: dist };
    },

    /** 핵심 정보: 상품 API의 사양 + 화면의 배송 안내 */
    extractSpecs(product) {
      const p = product && product.raw;
      const pairs = p && p.specs ? Object.entries(p.specs).map(([label, value]) => ({ label, value: String(value), src: 'api' })) : [];
      const sections = pairs.length ? [{ title: '상품 정보', rows: pairs.map(({ label, value }) => ({ label, value })) }] : [];
      return { sections, pairs, delivery: S.deliveryInfo(document.querySelector('#product-detail, #checkout-root')) };
    },

    orderHistory() {
      return [...document.querySelectorAll('#orders-body tr')].map((tr) => {
        const td = tr.querySelectorAll('td');
        if (td.length < 5) return null;
        const name = S.text(td[2]).replace(/\s*×\s*\d+$/, '');
        const qty = Number((S.text(td[2]).match(/×\s*(\d+)/) || [])[1]) || 1;
        const total = T.parsePrice(S.text(td[4]));
        return { name, qty, price: total ? Math.round(total / qty) : null, orderedAt: T.parseKoreanDate(S.text(td[0])) || Date.now(), site: 'moa' };
      }).filter((o) => o && o.price);
    },
    isOrderComplete: (u = S.url()) => u.pathname.includes('/complete'),
  });
})();
