// 쿠팡 어댑터 (2026년 10월 실제 페이지 구조 기준)
//  - 상품: /vp/products/{id}  → JSON-LD Product·BreadcrumbList, h1.product-title, .price-container
//  - 검색: /np/search?q=      → ul#product-list > li[class*=ProductUnit]
//  - 버튼: button.prod-buy-btn(바로구매), button.prod-cart-btn(장바구니 담기)
//  - 리뷰: /next-api/review?productId=&ratings=  (로그인 없이 응답, 설문 응답 포함)
(() => {
  const S = globalThis.SGSites;
  const T = globalThis.SGText;

  const productId = (u) => (u.pathname.match(/\/vp\/products\/(\d+)/) || [])[1] || null;
  const keyFromHref = (href) => {
    const m = String(href || '').match(/\/vp\/products\/(\d+)/);
    return m ? `coupang:${m[1]}` : null;
  };

  /**
   * 가격 영역 읽기 (2026년 쿠팡: "WOW! 와우할인가 · 57% · ~~20,500원~~ · 8,710원 (1개입당 67원) · 10% 판매됨")
   * 할인율·단위 가격·취소선 가격을 지금 가격으로 잘못 읽지 않도록 줄 단위로 '원'이 붙은 숫자만 봄
   */
  function priceInfo() {
    let box = document.querySelector('.price-container, [class*="price-container"], .prod-price, [class*="prod-price-container"]')
      || [...document.querySelectorAll('.prod-atf div, [class*="prod-atf"] div, main div')].find((d) => /와우할인가|판매가|쿠폰할인가/.test(d.textContent) && d.textContent.length < 300);
    if (!box) return {};
    // 2026-11 쿠팡: '와우할인가' 상자와 '일반할인가' 상자가 따로 있음 → 둘 다 들어 있는 가장 가까운 윗 요소에서 읽음
    if (!/일반\s?할인가/.test(box.textContent || '')) {
      const scope = box.closest('.prod-atf, [class*="prod-atf"], main') || document.body;
      const general = [...scope.querySelectorAll('span, div, p, strong, em, dt, dd, b, h3, h4')].find((el) => el.children.length <= 1 && /^일반\s?할인가$/.test(S.text(el)));
      if (general) {
        let up = box.parentElement;
        while (up && !up.contains(general)) up = up.parentElement;
        if (up && String(up.innerText || up.textContent || '').length < 900) box = up;
      }
    }
    const struck = [];
    for (const el of box.querySelectorAll('*')) {
      if (el.children.length > 2) continue;
      const deco = getComputedStyle(el).textDecorationLine || '';
      if (/^(DEL|S)$/.test(el.tagName) || deco.includes('line-through') || /origin|base-price|strike/i.test(String(el.className))) {
        const t = S.text(el);
        const v = T.findPrices(t)[0] || (/^[\d,]{3,}$/.test(t) ? T.parsePrice(t) : null);
        if (v && !struck.includes(v)) struck.push(v);
      }
    }
    return globalThis.SGPrice.parsePriceBlock(String(box.innerText || box.textContent || '').split('\n'), struck);
  }

  function quantity() {
    const input = document.querySelector('.prod-quantity__input, input[class*="quantity"], input[name*="quantity" i]');
    const n = input ? Number(input.value) : 1;
    return Number.isFinite(n) && n > 0 ? n : 1;
  }

  // 리뷰 요청이 막히면(403 등) 1시간 동안 다시 시도하지 않음 — 쇼핑몰에 부담을 주지 않기 위해
  const BACKOFF_KEY = 'sg_coupang_review_backoff';
  async function fetchReviewPage(id, extra) {
    const qs = `productId=${id}&page=1&size=${extra.size}&sortBy=ORDER_SCORE_ASC&ratingSummary=true&market=${extra.ratings ? `&ratings=${extra.ratings}` : '&ratings='}`;
    const res = await fetch(`/next-api/review?${qs}`, { credentials: 'include', headers: { accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const j = await res.json();
    if (!j || !j.rData) throw new Error('unexpected');
    return j.rData;
  }

  function mapReview(r) {
    return {
      id: r.reviewId,
      rating: Number(r.rating) || null,
      title: r.title || '',
      content: r.content || '',
      survey: (r.reviewSurveyAnswers || []).map((a) => ({ question: a.question, answer: a.answer })),
    };
  }

  S.register({
    id: 'coupang',
    name: '쿠팡',
    match: (u) => /(^|\.)coupang\.com$/.test(u.hostname),

    pageType(u = S.url()) {
      if (u.hostname.startsWith('cart.')) return 'cart';
      if (u.hostname.startsWith('checkout.')) return S.looksLikeOrderComplete(u) ? 'complete' : 'checkout';
      if (/\/vp\/products\/\d+/.test(u.pathname)) return 'product';
      if (/^\/np\/search/.test(u.pathname) || (/\/nm\/search/.test(u.pathname))) return 'search';
      if (u.hostname.startsWith('mc.') && /order/i.test(u.pathname)) return S.looksLikeOrderComplete(u) ? 'complete' : 'orders';
      if (S.looksLikeOrderComplete(u)) return 'complete';
      if (u.pathname === '/' || u.pathname === '') return 'home';
      return 'other';
    },

    searchQuery: (u = S.url()) => u.searchParams.get('q'),
    searchInputs: () => [...document.querySelectorAll('input.headerSearchKeyword, input[name="q"]')],

    extractProduct() {
      const u = S.url();
      const id = productId(u);
      if (!id) return null;
      const ld = S.productFromLd() || {};
      const title = S.text(document.querySelector('h1.product-title, h1[class*="product-title"], .prod-buy-header__title'));
      const dom = priceInfo();
      // 와우할인가와 다른 가격(판매가·쿠폰할인가)이 같이 있으면, 와우 회원이 아니어도 내는 가격을 '지금 가격'으로
      let price = dom.sale || dom.coupon || (dom.wow ? null : dom.main) || dom.wow || dom.main;
      const wowPrice = dom.wow && price && dom.wow !== price ? dom.wow : null;
      // 화면에서 읽은 값이 JSON-LD와 너무 다르면(예: 할인율 숫자) JSON-LD를 믿음
      if (ld.price && (!price || price < ld.price * 0.3 || price > ld.price * 3)) price = ld.price;
      if (!price) price = ld.price || null;
      const listPrice = dom.list || ld.listPrice;
      const crumbs = S.breadcrumbFromLd() || [...document.querySelectorAll('#breadcrumb a, [class*="breadcrumb"] a')].map((a) => S.text(a)).filter((t) => t && !/쿠팡\s?홈/.test(t));
      const summary = document.querySelector('.prod-atf, [class*="prod-atf"]') || (document.querySelector('h1.product-title') || document.body).closest('section, main') || document.body;
      return {
        site: 'coupang',
        key: `coupang:${id}`,
        id,
        url: `https://www.coupang.com/vp/products/${id}`,
        name: title || ld.name || (S.meta('og:title') || '').replace(/\s*-\s*[^-]*\|\s*쿠팡$/, ''),
        brand: ld.brand,
        price,
        listPrice: listPrice && price && listPrice > price && price > listPrice * 0.05 ? listPrice : null,
        // 할인율은 쇼핑몰 화면의 값(예: 57%)을 우선 — 계산값은 반올림 때문에 1%쯤 다를 수 있어 내림으로
        discountPct: listPrice && price && listPrice > price && price > listPrice * 0.05 ? (() => {
          // 그 가격의 할인율(일반할인가면 일반 18%)을 먼저, 없으면 첫 할인율, 둘 다 계산값과 2% 넘게 다르면 계산값(내림)
          const calc = (1 - price / listPrice) * 100;
          const shown = [price === dom.sale ? dom.rates.sale : null, price === dom.wow ? dom.rates.wow : null, dom.rate].find((r) => r != null && Math.abs(r - calc) <= 2);
          return shown != null ? shown : Math.floor(calc);
        })() : 0,
        wowPrice,
        // 와우할인가가 따로 있을 때 그 할인율·단위 가격 (회원 가격으로 볼 때 씀)
        wowRate: wowPrice && dom.rates && dom.rates.wow != null ? dom.rates.wow : null,
        wowUnitText: wowPrice && dom.units ? dom.units.wow || null : null,
        wowOnly: !!(dom.wow && price === dom.wow && !dom.sale && !dom.coupon),
        couponPrice: dom.coupon && dom.coupon !== price ? dom.coupon : null,
        // 단위 가격도 지금 가격과 같은 종류의 것 (일반할인가면 일반할인가의 '1개당')
        unitText: (dom.units && ((price === dom.sale && dom.units.sale) || (price === dom.coupon && dom.units.coupon) || (price === dom.wow && dom.units.wow))) || dom.unitText || null,
        rating: ld.rating,
        reviewCount: ld.reviewCount,
        categoryPath: crumbs,
        image: ld.image,
        qty: quantity(),
        urgency: S.urgencyCues(summary),
        // 다이나믹 프라이싱 판단용: 재고·판매량·기간 한정 할인 신호, 옵션(같은 옵션의 가격끼리만 '바뀜'으로 셈)
        signals: S.marketSignals(summary),
        variant: u.searchParams.get('vendorItemId') || u.searchParams.get('itemId') || null,
        source: Object.keys(ld).length ? 'JSON-LD + 화면' : '화면',
      };
    },

    extractSearchResults() {
      const items = [];
      for (const li of document.querySelectorAll('#product-list > li, ul[id*="product-list"] > li')) {
        const a = li.querySelector('a[href*="/vp/products/"]');
        const key = a && keyFromHref(a.getAttribute('href'));
        if (!key) continue;
        const name = S.text(li.querySelector('[class*="productName"], [class*="ProductName"], .name')) || (li.querySelector('img') || {}).alt;
        const area = li.querySelector('[class*="PriceArea"], [class*="price-area"], .price-area') || li;
        const listPrice = T.parsePrice(S.text(area.querySelector('del')));
        const prices = T.mainPrices(S.text(area)).filter((p) => p !== listPrice);
        const price = prices.length ? prices[prices.length - 1] : null;
        if (!name || !price) continue;
        const ratingBox = li.querySelector('[class*="ProductRating"], [class*="rating"]');
        const full = ratingBox ? ratingBox.querySelectorAll('[class*="fullRating"], [class*="full"]').length : 0;
        const half = ratingBox ? ratingBox.querySelectorAll('[class*="halfRating"], [class*="half"]').length : 0;
        const countMatch = S.text(ratingBox).match(/\(([\d,]+)\)/);
        items.push({
          key, site: 'coupang', name: T.truncate(name, 120),
          url: new URL(a.getAttribute('href'), 'https://www.coupang.com').href.split('&')[0],
          price, listPrice,
          rating: full ? Math.min(5, full + half * 0.5) : null,
          reviewCount: countMatch ? Number(countMatch[1].replace(/,/g, '')) : null,
          ad: /광고/.test(S.text(li).slice(-20)),
        });
      }
      return items.length ? items : S.genericCards(document, 'a[href*="/vp/products/"]', keyFromHref, 'coupang');
    },

    isBuyButton(el) {
      if (!el) return false;
      if (el.matches('.prod-buy-btn, [class*="prod-buy-btn"]')) return true;
      return /^바로\s?구매/.test(S.buttonText(el)) && this.pageType() === 'product';
    },
    isCartButton: (el) => !!el && (el.matches('.prod-cart-btn, [class*="prod-cart-btn"]') || /^장바구니\s?담기/.test(S.buttonText(el))),
    isPayButton(el) {
      if (!el) return false;
      const t = S.buttonText(el);
      const page = this.pageType();
      if (page === 'checkout') return /결제하기$|^[\d,]+원\s?결제하기/.test(t);
      if (page === 'cart') return /^(구매하기|주문하기)/.test(t) || el.id === 'btnPay';
      return false;
    },

    extractCheckout() {
      const t = S.text(document.body);
      const m = t.match(/총\s?결제\s?금액\s*([\d,]+)\s*원/) || t.match(/결제\s?금액\s*([\d,]+)\s*원/);
      const total = m ? Number(m[1].replace(/,/g, '')) : null;
      const names = [...document.querySelectorAll('a[href*="/vp/products/"], [class*="product-name"], [class*="productName"]')].map((e) => S.text(e)).filter((n) => n.length >= 4).slice(0, 5);
      return { total, names };
    },

    async fetchReviews(product) {
      const until = Number(sessionStorage.getItem(BACKOFF_KEY) || 0);
      if (Date.now() < until) return null;
      try {
        const all = await fetchReviewPage(product.id, { size: 30 });
        await new Promise((r) => setTimeout(r, 600));
        const low1 = await fetchReviewPage(product.id, { size: 20, ratings: 1 });
        const dist = {};
        for (const s of ((all.ratingSummaryTotal || {}).ratingSummaries || [])) dist[s.rating] = s.count;
        return {
          all: ((all.paging || {}).contents || []).map(mapReview),
          low: ((low1.paging || {}).contents || []).map(mapReview),
          distribution: Object.keys(dist).length ? dist : null,
        };
      } catch (e) {
        sessionStorage.setItem(BACKOFF_KEY, String(Date.now() + 60 * 60 * 1000));
        return null;
      }
    },

    /** 핵심 정보: 상품 속성 목록·'필수 표기정보' 표 + 구매 영역의 배송 안내 (로켓배송·도착 예정일) */
    extractSpecs() {
      const atf = document.querySelector('.prod-atf, [class*="prod-atf"]');
      return S.genericSpecs(['.prod-description-attribute', '.product-item__table', '#itemBrief', '.prod-essential-info', '[class*="essential-info"]'], atf || document.body);
    },

    orderHistory: () => S.genericOrders(document, 'a[href*="/vp/products/"], a[href*="productId="]', 'coupang'),
    isOrderComplete: (u = S.url()) => S.looksLikeOrderComplete(u),
  });
})();
