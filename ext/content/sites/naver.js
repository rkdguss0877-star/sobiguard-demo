// 네이버 쇼핑 어댑터 (스마트스토어·브랜드스토어·네이버 쇼핑 검색·네이버페이)
// 네이버 페이지는 화면 클래스 이름이 자주 바뀌므로 표준 데이터를 우선 사용:
//   1) JSON-LD Product  2) 스마트스토어 window.__PRELOADED_STATE__  3) Next.js __NEXT_DATA__
//   4) og:title  5) 화면 글자(가격 'N원', 버튼 '구매하기'·'결제하기')
(() => {
  const S = globalThis.SGSites;
  const T = globalThis.SGText;

  const SHOP_HOST = /(^|\.)(smartstore|brand|shopping|search\.shopping|msearch\.shopping|order\.pay|pay|m\.smartstore|m\.brand|m\.shopping)\.naver\.com$/;

  function idFrom(u) {
    const m = u.pathname.match(/\/(?:products|window-products\/[^/]+|catalog)\/(\d+)/) || u.pathname.match(/\/products\/(\d+)/);
    return m ? m[1] : u.searchParams.get('nvMid') || null;
  }
  const keyFromHref = (href) => {
    try {
      const u = new URL(href, location.origin);
      const id = idFrom(u);
      return id ? `naver:${id}` : null;
    } catch {
      return null;
    }
  };

  /** 스크립트 안의 큰 JSON(상태값) 읽기 */
  function embeddedStates() {
    const out = [];
    const next = document.getElementById('__NEXT_DATA__');
    if (next) {
      try { out.push(JSON.parse(next.textContent)); } catch { /* 무시 */ }
    }
    for (const s of document.querySelectorAll('script:not([src])')) {
      const t = s.textContent || '';
      const i = t.indexOf('__PRELOADED_STATE__');
      if (i < 0 || t.length > 3_000_000) continue;
      const start = t.indexOf('{', i);
      const end = t.lastIndexOf('}');
      if (start < 0 || end <= start) continue;
      try { out.push(JSON.parse(t.slice(start, end + 1))); } catch { /* 무시 */ }
    }
    return out;
  }

  /** 상태값 안에서 조건에 맞는 객체를 깊이 우선으로 찾기 (크기 제한) */
  function findDeep(root, test, limit = 20000) {
    const stack = [root];
    let seen = 0;
    while (stack.length && seen < limit) {
      const o = stack.pop();
      seen += 1;
      if (!o || typeof o !== 'object') continue;
      if (!Array.isArray(o) && test(o)) return o;
      for (const v of Array.isArray(o) ? o : Object.values(o)) if (v && typeof v === 'object') stack.push(v);
    }
    return null;
  }

  function findAllDeep(root, test, max = 80, limit = 30000) {
    const found = [];
    const stack = [root];
    let seen = 0;
    while (stack.length && seen < limit && found.length < max) {
      const o = stack.pop();
      seen += 1;
      if (!o || typeof o !== 'object') continue;
      if (!Array.isArray(o) && test(o)) {
        found.push(o);
        continue;
      }
      for (const v of Array.isArray(o) ? o : Object.values(o)) if (v && typeof v === 'object') stack.push(v);
    }
    return found;
  }

  // 상품정보 제공고시 항목 이름 (페이지 상태값은 영어 키)
  const NOTICE_LABELS = {
    modelName: '모델명', manufacturer: '제조사', material: '소재', color: '색상', size: '크기', weight: '무게', capacity: '용량',
    madeIn: '제조국', countryOfOrigin: '원산지', releaseDate: '출시', powerConsumption: '소비전력', ratedVoltage: '정격전압',
    displaySpecification: '화면', composition: '구성', specification: '주요 사양', warrantyPolicy: '품질보증',
  };

  function stateProduct() {
    for (const st of embeddedStates()) {
      const p = findDeep(st, (o) => typeof o.name === 'string' && (o.salePrice != null || o.discountedSalePrice != null));
      if (p) return p;
    }
    return null;
  }

  /** 화면에서 가장 크게 표시된 'N원' (가격 표기가 여러 개일 때 대표 가격) */
  function biggestPriceOnScreen() {
    let best = null;
    const nodes = document.querySelectorAll('strong, span, em, div, p');
    let checked = 0;
    for (const el of nodes) {
      if (checked > 4000) break;
      if (el.children.length > 2) continue;
      const t = S.text(el);
      if (!/^[\d,]{3,}\s?원?$/.test(t) && !/^[\d,]{3,}원$/.test(t)) continue;
      checked += 1;
      const r = el.getBoundingClientRect();
      if (!r.width || r.top > 1400 || el.closest('del, s, [data-sobiguard-ui]')) continue;
      const size = parseFloat(getComputedStyle(el).fontSize) || 0;
      const price = T.parsePrice(t);
      if (price && price >= 100 && (!best || size > best.size)) best = { price, size };
    }
    return best ? best.price : null;
  }

  /** 스마트스토어 리뷰가 화면에 보이면 읽기 ("평점 5" 같은 글자 기준) */
  function domReviews() {
    const out = [];
    for (const li of document.querySelectorAll('li')) {
      const t = S.text(li);
      if (t.length < 15 || t.length > 1500) continue;
      const m = t.match(/(?:평점|별점)\s*([1-5])(?:\.0)?(?:점)?/);
      if (!m) continue;
      const content = t.replace(m[0], '').replace(/신고|도움이 돼요|도움돼요|\d{2,4}\.\d{1,2}\.\d{1,2}\.?/g, ' ').replace(/\s+/g, ' ').trim();
      out.push({ rating: Number(m[1]), title: '', content: T.truncate(content, 400), survey: [] });
      if (out.length >= 40) break;
    }
    return out;
  }

  S.register({
    id: 'naver',
    name: '네이버 쇼핑',
    match: (u) => SHOP_HOST.test(u.hostname),

    pageType(u = S.url()) {
      const h = u.hostname;
      const p = u.pathname;
      if (/order\.pay\.naver\.com$/.test(h)) {
        if (S.looksLikeOrderComplete(u)) return 'complete';
        if (/ordersheet/i.test(p)) return 'checkout';
        return 'orders';
      }
      if (/(^|\.)pay\.naver\.com$/.test(h)) return /history|order/i.test(p) ? 'orders' : 'other';
      if (/cart/i.test(p)) return 'cart';
      if (/\/(products|window-products\/[^/]+)\/\d+/.test(p) || /\/catalog\/\d+/.test(p)) return 'product';
      if (/search/.test(h) || /\/search/.test(p)) return 'search';
      if (/^shopping\.naver\.com$/.test(h) && (p === '/' || /^\/ns\/home/.test(p))) return 'home';
      return 'other';
    },

    searchQuery: (u = S.url()) => u.searchParams.get('query') || u.searchParams.get('q'),
    searchInputs: () => [...document.querySelectorAll('input[name="query"], input[type="search"], input[title*="검색"], input[placeholder*="검색"]')],

    extractProduct() {
      const u = S.url();
      const id = idFrom(u);
      if (!id) return null;
      const ld = S.productFromLd() || {};
      const st = stateProduct() || {};
      const sale = T.parsePrice(st.discountedSalePrice ?? (st.benefitsView && st.benefitsView.discountedSalePrice));
      const base = T.parsePrice(st.salePrice);
      const price = sale || base || ld.price || biggestPriceOnScreen();
      const listPrice = base && price && base > price ? base : ld.listPrice || null;
      const whole = (st.category && (st.category.wholeCategoryName || st.category.categoryName)) || st.wholeCategoryName;
      const review = st.reviewAmount || {};
      const og = (S.meta('og:title') || '').replace(/\s*[:|]\s*[^:|]+$/, '').trim();
      const nameEl = document.querySelector('h3[class*="product"], h3._copyable, [class*="ProductName"] h3, h2[class*="product"]');
      const crumbs = whole ? String(whole).split(/\s*>\s*/) : ld.categoryPath || S.breadcrumbFromLd() || [];
      return {
        site: 'naver',
        key: `naver:${id}`,
        id,
        url: `${u.origin}${u.pathname}`,
        name: st.name || ld.name || S.text(nameEl) || og,
        brand: ld.brand || (st.naverShoppingSearchInfo && st.naverShoppingSearchInfo.brandName) || st.brandName || null,
        price,
        listPrice,
        discountPct: listPrice && price ? Math.floor((1 - price / listPrice) * 100) : 0,
        rating: Number(review.averageReviewScore) || ld.rating || null,
        reviewCount: Number(review.totalReviewCount) || ld.reviewCount || null,
        categoryPath: crumbs,
        image: ld.image || S.meta('og:image'),
        qty: 1,
        urgency: S.urgencyCues(document.querySelector('main, #content, [class*="product"]') || document.body),
        signals: S.marketSignals(document.querySelector('main, #content, [class*="product"]') || document.body),
        source: [ld.name && 'JSON-LD', st.name && '페이지 상태값', !ld.name && !st.name && '화면'].filter(Boolean).join(' + '),
      };
    },

    extractSearchResults() {
      // 1) 페이지 상태값 안의 상품 목록
      for (const st of embeddedStates()) {
        const found = findAllDeep(st, (o) => (o.productTitle || o.productName) && (o.price != null || o.lowPrice != null || o.mobileLowPrice != null));
        if (found.length >= 3) {
          return found.map((o) => {
            const id = o.nvMid || o.id || o.productId || o.catalogId;
            return {
              key: `naver:${id}`, site: 'naver',
              name: T.truncate(String(o.productTitle || o.productName).replace(/<[^>]+>/g, ''), 120),
              price: T.parsePrice(o.price ?? o.lowPrice ?? o.mobileLowPrice),
              rating: o.scoreInfo != null ? Number(o.scoreInfo) : o.reviewScore != null ? Number(o.reviewScore) : null,
              reviewCount: o.reviewCount != null ? Number(o.reviewCount) : null,
              url: o.crUrl || o.mallProductUrl || o.adcrUrl || `https://search.shopping.naver.com/catalog/${id}`,
              ad: !!o.adId,
            };
          }).filter((i) => i.price && i.name);
        }
      }
      // 2) 화면의 상품 링크 주변 글자
      return S.genericCards(document, 'a[href*="smartstore.naver.com"], a[href*="brand.naver.com"], a[href*="/catalog/"], a[href*="/products/"], a[href*="cr.shopping.naver.com"], a[href*="nvMid="]', keyFromHref, 'naver');
    },

    isBuyButton(el) {
      if (!el || this.pageType() !== 'product') return false;
      return /^(구매하기|바로\s?구매(하기)?|바로\s?결제)$/.test(S.buttonText(el)) || /^구매하기/.test(S.buttonText(el)) && el.closest('[class*="buy"], [class*="Buy"], [class*="purchase"]') != null;
    },
    isCartButton: (el) => !!el && /^장바구니(\s?담기)?$/.test(S.buttonText(el)),
    isPayButton(el) {
      if (!el) return false;
      const t = S.buttonText(el);
      const page = this.pageType();
      if (page === 'checkout') return /결제하기$|^[\d,]+\s?원\s?결제/.test(t);
      if (page === 'cart') return /^(주문하기|구매하기|선택상품\s?주문)/.test(t);
      return false;
    },

    extractCheckout() {
      const t = S.text(document.body);
      const m = t.match(/(?:최종|총)\s?결제\s?금액\s*([\d,]+)\s*원/) || t.match(/([\d,]+)\s*원\s*결제하기/);
      return { total: m ? Number(m[1].replace(/,/g, '')) : null, names: [] };
    },

    async fetchReviews() {
      const reviews = domReviews();
      if (!reviews.length) return null;
      return { all: reviews, low: reviews.filter((r) => r.rating <= 2), distribution: null };
    },

    /** 핵심 정보: 페이지 상태값(모델명·제조사·상품정보 제공고시·배송비) + 화면의 정보 표 */
    extractSpecs() {
      const st = stateProduct() || {};
      const pairs = [];
      const info = st.naverShoppingSearchInfo || {};
      if (info.modelName) pairs.push({ label: '모델명', value: String(info.modelName), src: 'state' });
      if (info.manufacturerName) pairs.push({ label: '제조사', value: String(info.manufacturerName), src: 'state' });
      for (const group of Object.values(st.productInfoProvidedNotice || {})) {
        if (!group || typeof group !== 'object') continue;
        for (const [k, v] of Object.entries(group)) {
          if (NOTICE_LABELS[k] && typeof v === 'string' && v.trim()) pairs.push({ label: NOTICE_LABELS[k], value: v.trim(), src: 'state' });
        }
      }
      const fee = st.productDeliveryInfo || st.deliveryInfo || {};
      const base = S.genericSpecs([], document.querySelector('main, #content') || document.body);
      let delivery = null;
      if (fee.deliveryFeeType === 'FREE' || (fee.deliveryFee && fee.deliveryFee.deliveryFeeType === 'FREE')) delivery = '무료배송';
      else if (Number((fee.deliveryFee || fee).baseFee) > 0) delivery = `배송비 ${Number((fee.deliveryFee || fee).baseFee).toLocaleString('ko-KR')}원`;
      const sections = [...(pairs.length ? [{ title: '상품정보 제공고시', rows: pairs.map(({ label, value }) => ({ label, value })) }] : []), ...(base.sections || [])];
      return { sections, pairs: [...pairs, ...base.pairs], delivery: delivery || base.delivery };
    },

    orderHistory: () => S.genericOrders(document, 'a[href*="/products/"], a[href*="smartstore.naver.com"], a[href*="brand.naver.com"], a[href*="shopping.naver.com"]', 'naver'),
    isOrderComplete: (u = S.url()) => S.looksLikeOrderComplete(u),
  });
})();
