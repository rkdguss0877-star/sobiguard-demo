// 11번가 어댑터 (2026년 10월 실제 페이지 구조 기준)
//  - 상품: www.11st.co.kr/products/{id} → 대부분 /products/pa/{id} 로 바뀌어 열림
//          JSON-LD Product (category "세제/방향/살충>섬유유연제>시트형섬유유연제", 정가는 priceSpecification), 가격 영역 .c_product_price_basic
//          ("판매가 29,900원 · 할인율 23% 22,900원 · 매당 95원"), 카테고리 .c_product_category_path
//          상세 정보 표 table.prdc_detail_table (상품 정보 / 상품정보 제공고시 / 반품·교환 / 판매자 정보)
//  - 검색: search.11st.co.kr/pc/total-search?kwd=
//  - 버튼: 구매하기(옵션을 고르면 나타남), 장바구니 — 오른쪽에 붙어 있음
//  - 리뷰: /products/{id}/review-list (상품 화면이 스스로 부르는 HTML 조각, pntVals=1 이면 1점 리뷰만)
(() => {
  const S = globalThis.SGSites;
  const T = globalThis.SGText;

  const PRODUCT_PATH = /^\/products\/(?:pa\/)?(\d+)/;
  const keyFromHref = (href) => {
    const m = String(href || '').match(/11st\.co\.kr\/products\/(?:pa\/)?(\d+)|^\/products\/(?:pa\/)?(\d+)/);
    return m ? `11st:${m[1] || m[2]}` : null;
  };

  // 리뷰 요청이 막히면 1시간 동안 다시 시도하지 않음 (쿠팡 어댑터와 같은 규칙)
  const BACKOFF_KEY = 'sg_11st_review_backoff';
  async function fetchReviewList(id, rating) {
    const qs = `pageSize=20&pageNo=1&myProduct=false&pntVals=${rating || ''}&rtype=&sortType=01&themeNm=&optNm=&kkukNo=0&martProduct=false`;
    const res = await fetch(`/products/${id}/review-list?${qs}`, { credentials: 'include' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
    return [...doc.querySelectorAll('li.review_list_element')].map((li) => {
      const dts = [...li.querySelectorAll('.cont .value dt')];
      return {
        id: li.getAttribute('data-contmapno'),
        rating: Number(S.text(li.querySelector('.grade em'))) || null,
        title: '',
        content: S.text(li.querySelector('.cont_text_wrap .cont_review_hide, .cont_text_wrap p')).replace(/ /g, ' '),
        survey: dts.map((dt) => ({ question: S.text(dt), answer: S.text(dt.nextElementSibling) })).filter((a) => a.question && a.answer),
      };
    });
  }

  /** 가격 영역 글자: "판매가 29,900원 … 할인율 23% 22,900원 … 매당 95원" */
  function priceBoxText() {
    return S.text(document.querySelector('.c_product_price_basic, .b_product_info_price, .c_prd_price, .price_wrap'));
  }

  /** 카테고리 경로 (예: 세제/방향/살충 > 섬유유연제 > 시트형섬유유연제) */
  function categoryPath(ld) {
    if (ld.categoryPath && ld.categoryPath.length) return ld.categoryPath;
    const t = S.text(document.querySelector('.c_product_category_path, .c_product_location, [class*="category_path"]'))
      .replace(/상품 카테고리 정보|카테고리 목록 열기|쇼킹딜홈|홈/g, ' ');
    return t.split(/\s*>\s*/).map((s) => s.trim()).filter((s) => s && s.length <= 30);
  }

  S.register({
    id: '11st',
    name: '11번가',
    match: (u) => /(^|\.)11st\.co\.kr$/.test(u.hostname),

    pageType(u = S.url()) {
      if (/^buy\.|^order\./.test(u.hostname) || /\/order/i.test(u.pathname)) return S.looksLikeOrderComplete(u) ? 'complete' : 'checkout';
      if (/cart/i.test(u.hostname + u.pathname)) return 'cart';
      if (PRODUCT_PATH.test(u.pathname)) return 'product';
      if (/^search\./.test(u.hostname) || /search/i.test(u.pathname)) return 'search';
      if (u.pathname === '/' || u.pathname === '') return 'home';
      return 'other';
    },

    searchQuery: (u = S.url()) => u.searchParams.get('kwd') || u.searchParams.get('keyword'),
    searchInputs: () => [...document.querySelectorAll('input[name="kwd"], input#tSearch, input[type="search"], input[title*="검색"]')],

    extractProduct() {
      const u = S.url();
      const id = (u.pathname.match(PRODUCT_PATH) || [])[1];
      if (!id) return null;
      const ld = S.productFromLd() || {};
      const desc = S.meta('og:description') || '';
      const descPrice = T.parsePrice((desc.match(/가격\s*:\s*([\d,]+)/) || [])[1]);
      const box = priceBoxText();
      // 가격 영역의 '판매가'는 할인 전 가격, '할인율 N%' 뒤가 지금 가격 (숫자 뒤에 '원'이 있는 것만 가격으로 봄)
      const regular = T.parsePrice(S.text(document.querySelector('.price_regular del, [class*="price_regular"] del'))) || T.parsePrice((box.match(/판매가\s*([\d,]+)\s*원/) || [])[1]);
      const salePrice = T.parsePrice((box.match(/할인율\s*\d+\s*%\s*([\d,]+)\s*원/) || [])[1]);
      const price = ld.price || salePrice || descPrice;
      const list = ld.listPrice || regular;
      const unit = (box.match(/((?:개|매|g|ml|kg|L|입|정|포)당\s*[\d,]+\s*원)/) || [])[1] || null;
      return {
        site: '11st',
        key: `11st:${id}`,
        id,
        url: `https://www.11st.co.kr/products/${id}`,
        name: ld.name || (S.meta('og:title') || '').replace(/^\[11번가\]\s*/, '') || document.title.replace(/\s*-\s*11번가\s*$/, ''),
        brand: ld.brand,
        price,
        listPrice: list && price && list > price ? list : null,
        discountPct: list && price && list > price ? Number((box.match(/할인율\s*(\d{1,2})\s*%/) || [])[1]) || Math.floor((1 - price / list) * 100) : 0,
        unitText: unit,
        rating: ld.rating,
        reviewCount: ld.reviewCount,
        categoryPath: categoryPath(ld),
        image: ld.image,
        qty: 1,
        urgency: S.urgencyCues(document.querySelector('.l_product_cont, .c_product_info, #layBodyWrap, main') || document.body),
        signals: S.marketSignals(document.querySelector('.l_product_cont, .c_product_info') || document.querySelector('#layBodyWrap, main') || document.body),
        source: ld.name ? 'JSON-LD + 화면' : '화면',
      };
    },

    extractSearchResults: () => S.genericCards(document, 'a[href*="11st.co.kr/products/"], a[href^="/products/"]', keyFromHref, '11st'),

    isBuyButton(el) {
      if (!el || this.pageType() !== 'product') return false;
      return el.matches('.btn_buying, [class*="btn_buying"]') || /^(구매하기|바로\s?구매)$/.test(S.buttonText(el));
    },
    isCartButton: (el) => !!el && (el.matches('.btn_cart, [class*="btn_cart"]') || /^(선택한 상품\s?)?장바구니(\s?담기)?$/.test(S.buttonText(el))),
    isPayButton(el) {
      if (!el) return false;
      const t = S.buttonText(el);
      const page = this.pageType();
      if (page === 'checkout') return /결제하기$/.test(t);
      if (page === 'cart') return /^(구매하기|주문하기|선택상품\s?구매)/.test(t);
      return false;
    },
    extractCheckout() {
      const t = S.text(document.body);
      const m = t.match(/(?:최종|총)\s?결제\s?금액\s*([\d,]+)\s*원/);
      return { total: m ? Number(m[1].replace(/,/g, '')) : null, names: [] };
    },

    /** 상세 정보: 상품정보 표들(상품 정보·제공고시·반품/교환·판매자) + 배송 안내 + 판매자 만족도 */
    extractSpecs() {
      const sections = S.detailSections(['table.prdc_detail_table', '.prdc_detail_table', '#tabpanelDetail2', '.c_product_info_notice']);
      const benefit = [...document.querySelectorAll('dl')].map((d) => S.text(d)).find((t) => /배송/.test(t) && /도착|무료배송|배송비/.test(t)) || '';
      const sellerText = S.text(document.querySelector('.c_product_seller, .b_product_seller, [class*="seller_info"]')) || S.text(document.body).slice(0, 4000);
      const satisfaction = (sellerText.match(/판매자\s?만족\s*([\d.]+)\s*%/) || [])[1];
      const response = (sellerText.match(/응답률\s*([\d.]+)\s*%/) || [])[1];
      if (satisfaction || response) {
        sections.push({ title: '판매자 평가', rows: [satisfaction && { label: '판매자 만족도', value: `${satisfaction}%` }, response && { label: '문의 응답률', value: `${response}%` }].filter(Boolean) });
      }
      return { sections, pairs: sections.flatMap((s) => s.rows.map((r) => ({ ...r, src: 'table', section: s.title }))), delivery: S.deliveryInfo(benefit ? { innerText: benefit } : document.querySelector('.l_product_side_info, .c_product_info') || document.body) };
    },

    async fetchReviews(product) {
      if (Date.now() < Number(sessionStorage.getItem(BACKOFF_KEY) || 0)) return null;
      try {
        const all = await fetchReviewList(product.id);
        await new Promise((r) => setTimeout(r, 600));
        const low = all.length >= 5 ? await fetchReviewList(product.id, 1) : all.filter((r) => r.rating && r.rating <= 2);
        return { all, low: low.filter((r) => !r.rating || r.rating <= 2), distribution: null };
      } catch {
        sessionStorage.setItem(BACKOFF_KEY, String(Date.now() + 60 * 60 * 1000));
        return null;
      }
    },
    orderHistory: () => S.genericOrders(document, 'a[href*="/products/"]', '11st'),
    isOrderComplete: (u = S.url()) => S.looksLikeOrderComplete(u),
  });
})();
