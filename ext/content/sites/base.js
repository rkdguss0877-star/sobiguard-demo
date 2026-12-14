// 쇼핑몰 어댑터 공통 도구
// 각 쇼핑몰(쿠팡·네이버·11번가·모아마켓)은 이 도구로 '상품 정보', '검색 결과', '구매 버튼'을 읽는다.
// 테스트용 복제 페이지에서도 돌 수 있도록 주소는 location 대신 SGSites.url()로 얻는다.
globalThis.SGSites = (() => {
  const T = globalThis.SGText;
  const adapters = [];

  function register(adapter) {
    adapters.push(adapter);
  }

  /** 현재 주소. 복제 페이지(<html data-sg-url="...">)에서는 그 주소를 흉내 냄 */
  function url() {
    const fake = document.documentElement && document.documentElement.dataset.sgUrl;
    return new URL(fake || location.href);
  }

  function current() {
    const forced = document.documentElement && document.documentElement.dataset.sgSite;
    if (forced) return adapters.find((a) => a.id === forced) || null;
    const u = url();
    return adapters.find((a) => a.match(u)) || null;
  }

  // ------------------------------------------------------------------ 읽기 도구
  function jsonLd(doc = document) {
    const out = [];
    for (const s of doc.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const j = JSON.parse(s.textContent);
        const list = Array.isArray(j) ? j : j['@graph'] ? j['@graph'] : [j];
        out.push(...list.filter(Boolean));
      } catch {
        // 잘못된 JSON-LD는 무시
      }
    }
    return out;
  }

  function isType(obj, type) {
    const t = obj && obj['@type'];
    return Array.isArray(t) ? t.includes(type) : t === type;
  }

  /** JSON-LD 값 → 이름 글자 (배열이면 첫 번째, 객체면 name) */
  const nameOf = (v) => {
    if (!v) return null;
    if (Array.isArray(v)) return nameOf(v[0]);
    if (typeof v === 'object') return nameOf(v.name || v['@value'] || null);
    const s = String(v).trim();
    return s && s !== '[object Object]' ? s : null;
  };

  /** JSON-LD Product → 공통 형식 일부 */
  function productFromLd(doc = document) {
    const p = jsonLd(doc).find((o) => isType(o, 'Product'));
    if (!p) return null;
    const offers = Array.isArray(p.offers) ? p.offers[0] : p.offers || {};
    // 할인 전 가격: 쇼핑몰에 따라 priceType 또는 availability에 StrikethroughPrice를 적음 (11번가는 availability)
    const strike = [].concat(offers.priceSpecification || []).find((s) => /Strikethrough/i.test(`${s.priceType || ''} ${s.availability || ''}`));
    const agg = p.aggregateRating || {};
    const image = Array.isArray(p.image) ? p.image[0] : p.image;
    return {
      name: p.name ? String(p.name).trim() : null,
      // 브랜드가 [{name}]·{name: {…}}처럼 와도 이름만 (실제 11번가: '[object Object]'가 제조자 칸에 들어갔음)
      brand: nameOf(p.brand),
      price: T.parsePrice(offers.price || offers.lowPrice),
      listPrice: strike ? T.parsePrice(strike.price) : null,
      rating: agg.ratingValue ? Number(agg.ratingValue) : null,
      reviewCount: agg.ratingCount || agg.reviewCount ? Number(agg.ratingCount || agg.reviewCount) : null,
      // '세제/방향/살충>섬유유연제>건조기시트'처럼 '>'가 있으면 '>'로만 나눔 ('세제/방향/살충'은 한 칸)
      categoryPath: typeof p.category === 'string' ? p.category.split(p.category.includes('>') ? /\s*>\s*/ : /\s*\/\s*/).map((c) => c.trim()).filter(Boolean) : null,
      image: image || null,
      sku: p.sku || p.productID || null,
      availability: offers.availability || null,
      // 검색엔진용 상품 데이터에 들어 있는 사양 ('상세페이지 참조'로만 적힌 항목을 채울 때 씀)
      facts: [
        ['모델', p.model && (p.model.name || p.model)], ['모델', p.mpn], ['색상', p.color], ['소재', p.material],
        ['원산지', p.countryOfOrigin && (p.countryOfOrigin.name || p.countryOfOrigin)], ['제조사', p.manufacturer && (p.manufacturer.name || p.manufacturer)],
        ['무게', p.weight && (p.weight.value ? `${p.weight.value}${p.weight.unitText || ''}` : p.weight)], ['출시', p.releaseDate],
      ].filter(([, v]) => v && typeof v !== 'object').map(([label, value]) => ({ label, value: String(value).trim() })),
    };
  }

  // 상품 상세 설명(판매자가 올린 글·이미지)이 들어 있는 영역 — 쇼핑몰마다 흔히 쓰는 이름
  const DETAIL_ROOTS = ['#productDetail', '.product-detail-content', '.product-detail-content-inside', '.prod-description', '#btfTab', '#tabpanelDetail1', '.c_product_detail', '#prdDetail', '#INTRODUCE', '.se-main-container', '[class*="detail_content"]', '[class*="DetailContent"]', '[class*="productDetail"]', '[class*="product_detail"]'];

  // 상세 설명을 페이지 안의 작은 창(같은 사이트 iframe)에 넣는 쇼핑몰이 있음 — 11번가 #prdDescIfrm (리뷰·문의·공지 창은 빼고)
  //  창 이름(id·name)이나 주소로만 가름: 실제 11번가는 상세 설명 창도 class가 'ifrm_bbs'라 class로 가르면 통째로 빠짐 (2026-11-05 확인)
  function detailFrames(doc = document) {
    const out = [];
    for (const f of doc.querySelectorAll('iframe')) {
      const name = `${f.id} ${f.name}`;
      const src = f.getAttribute('src') || '';
      if (!/desc|detail/i.test(`${name} ${src}`) || /review|bbs|qna|notice/i.test(name) || /review|qna|notice/i.test(src)) continue;
      try {
        if (f.contentDocument && f.contentDocument.body) out.push({ frame: f, doc: f.contentDocument });
      } catch {
        // 다른 사이트의 창은 읽을 수 없음
      }
    }
    return out;
  }

  function detailRoots(doc = document) {
    const own = DETAIL_ROOTS.map((s) => doc.querySelector(s)).filter((el) => el && !el.closest('[data-sobiguard-ui]'));
    // 판매자가 올린 상세 설명 창이 있으면 그것부터 (쇼핑몰 자체 배너·추천 상품 이미지보다 먼저)
    const roots = [...new Set([...detailFrames(doc).map((f) => f.doc.body), ...own])];
    if (roots.length) return roots;
    // 알려진 이름이 하나도 없으면(쇼핑몰이 화면을 새로 만든 경우) 넓은 이미지가 모인 곳을 상세 영역으로 짐작
    const guess = guessDetailRoot(doc);
    return guess ? [guess] : [];
  }

  /** 상품 화면의 재고·판매량·기간 한정 할인 신호 (다이나믹 프라이싱 판단에 씀) */
  function marketSignals(root, doc = document) {
    const ld = productFromLd(doc) || {};
    return globalThis.SGPrice.parseSignals(text(root || doc.body).slice(0, 8000), { availability: ld.availability });
  }

  /** 상품 설명 글 (상세 영역 안의 글자만 — 추천 상품·리뷰 영역의 다른 상품 정보가 섞이지 않게) */
  function detailText(doc = document) {
    return detailRoots(doc).map((el) => el.innerText || el.textContent || '').join('\n').slice(0, 30000);
  }

  // 지연 로딩 이미지의 '진짜 주소'가 들어 있는 속성들 (쇼핑몰·판매자마다 이름이 다름)
  const LAZY_ATTRS = ['data-src', 'data-original', 'data-lazy-src', 'data-img-src', 'data-lazy', 'data-url', 'data-echo', 'data-ks-lazyload', 'lazy-src', 'data-origin'];
  // 진짜 이미지가 오기 전에 잠깐 넣어 두는 빈 그림 (1×1 투명 그림, '불러오는 중' 그림)
  const PLACEHOLDER_RE = /blank|spacer|loading|placeholder|pixel|transparent|dummy|1x1|empty|lazy[_-]?img|no[_-]?image|grey\.|gray\./i;
  const largestInSrcset = (v) => {
    const c = String(v || '').split(',').map((s) => s.trim().split(/\s+/)).filter((x) => x[0]);
    c.sort((a, b) => (parseFloat(b[1]) || 1) - (parseFloat(a[1]) || 1));
    return c.length ? c[0][0] : '';
  };
  const lazyOf = (img) => {
    for (const a of LAZY_ATTRS) {
      const v = img.getAttribute(a);
      if (v && /^(https?:)?\/\/|^\//.test(v.trim())) return v.trim();
    }
    return largestInSrcset(img.getAttribute('data-srcset') || img.getAttribute('data-lazy-srcset'));
  };
  /** 이미지가 지금 보여 주는 것이 '빈 그림'인지 (진짜 이미지는 지연 로딩 속성에 있음) */
  const isPlaceholder = (img) => {
    const s = img.currentSrc || img.getAttribute('src') || '';
    if (!s || /^data:/.test(s) || PLACEHOLDER_RE.test(s)) return true;
    // 이미 받아 온 그림이 아주 작으면(1×1 등) 자리만 채운 그림
    return !!(img.complete && img.naturalWidth && img.naturalWidth < 50 && img.naturalHeight < 50 && lazyOf(img));
  };
  const imgSrc = (img) => {
    const s = img.currentSrc || img.getAttribute('src') || largestInSrcset(img.getAttribute('srcset')) || '';
    const lazy = lazyOf(img);
    const pick = lazy && isPlaceholder(img) ? lazy : /^(https?:)?\/\//.test(s) && !isPlaceholder(img) ? s : lazy;
    try {
      return pick ? new URL(pick, img.ownerDocument.baseURI || location.href).href : '';
    } catch {
      return '';
    }
  };
  /** 화면에 보이는(또는 보일) 넓은 이미지인지 — 상세 설명 영역을 짐작할 때 씀 */
  const wideImage = (img) => {
    const w = !isPlaceholder(img) && img.naturalWidth ? img.naturalWidth : 0;
    if (w) return w >= 400;
    const box = img.getBoundingClientRect ? img.getBoundingClientRect().width : 0;
    return box >= 360 || Number(img.getAttribute('width')) >= 400;
  };

  /**
   * 상세 설명 영역 짐작: 알려진 이름(DETAIL_ROOTS)이 없을 때(쇼핑몰이 화면을 새로 만들면 이름이 바뀜),
   *  넓은 이미지가 3장 넘게 세로로 모인 가장 안쪽 상자를 고름. 상품 이름(h1)이 든 위쪽 영역(사진 갤러리)은 빼고
   */
  function guessDetailRoot(doc = document) {
    const title = doc.querySelector('h1');
    const counts = new Map();
    for (const img of doc.querySelectorAll('img')) {
      if (img.closest('[data-sobiguard-ui], header, nav, footer') || !wideImage(img)) continue;
      let el = img.parentElement;
      for (let d = 0; el && d < 8 && el !== doc.body && el !== doc.documentElement; d += 1, el = el.parentElement) {
        if (title && el.contains(title)) break;
        counts.set(el, (counts.get(el) || 0) + 1);
      }
    }
    let best = null;
    for (const [el, n] of counts) {
      if (n < 3) continue;
      const b = best ? counts.get(best) : 0;
      if (n > b || (n === b && best.contains(el))) best = el;
    }
    return best;
  }

  /** 상품 대표 사진 주소들 (상세 이미지에서 뺌 — 실제 쿠팡: 상세 영역을 못 찾으면 대표 사진 1장만 읽고 '못 찾았어요'가 됐음) */
  function heroImages(doc = document) {
    const ld = productFromLd(doc) || {};
    const name = (u) => String(u || '').split('?')[0].split('/').pop();
    return new Set([meta('og:image', doc), ld.image].filter(Boolean).map(name).filter((n) => n.length > 6));
  }

  /**
   * 상세 이미지 (판매자가 상품 정보를 그림으로 올린 것) — 위에서부터 차례로, 아이콘·썸네일·배너·대표 사진은 빼고
   *  판매자의 상세 설명 창(iframe)이 있으면 그 안의 이미지만 씀 (실제 11번가: 창 밖 상세 영역에는 11번가 배너·추천 상품 이미지가 섞여 있음)
   *  상세 설명은 위아래로 길어서(사양 표는 보통 맨 아래) 넉넉히 모으고, 어느 것을 읽을지는 백그라운드가 고름
   * @returns {Array<{el, src, w, h, frame, lazy}>} frame: 이미지가 들어 있는 작은 창 (화면을 내릴 때 기준)
   */
  function detailImages(doc = document, max = 40) {
    const hero = heroImages(doc);
    const pick = (imgs, inRoot, frameOf) => {
      const out = [];
      const seen = new Set();
      for (const img of imgs) {
        if (img.closest('[data-sobiguard-ui], header, nav, footer')) continue;
        const src = imgSrc(img);
        if (!/^https?:/.test(src) || seen.has(src) || /icon|logo|btn|button|badge|banner_s|sprite|\/banner\//i.test(src)) continue;
        if (hero.has(src.split('?')[0].split('/').pop())) continue;
        const placeholder = isPlaceholder(img);
        const w = (!placeholder && img.naturalWidth) || Number(img.getAttribute('width')) || 0;
        const h = (!placeholder && img.naturalHeight) || Number(img.getAttribute('height')) || 0;
        // 크기를 아직 모르는 지연 로딩 이미지는 상세 영역 안에 있을 때만
        if (w || h ? w < 400 || h < 200 : !inRoot) continue;
        seen.add(src);
        out.push({ el: img, src, w, h, frame: frameOf(img), lazy: placeholder || !img.complete });
        if (out.length >= max) break;
      }
      return out;
    };
    const frames = detailFrames(doc);
    const inFrames = pick(frames.flatMap((f) => [...f.doc.querySelectorAll('img')]), true, (img) => (frames.find((f) => f.doc === img.ownerDocument) || {}).frame || null);
    if (inFrames.length) return inFrames;
    const own = DETAIL_ROOTS.map((s) => doc.querySelector(s)).filter((el) => el && !el.closest('[data-sobiguard-ui]'));
    const fromOwn = own.length ? pick([...new Set(own.flatMap((r) => [...r.querySelectorAll('img')]))], true, () => null) : [];
    if (fromOwn.length) return fromOwn;
    // 알려진 상세 영역이 없거나 비어 있으면: 넓은 이미지가 모인 곳을 짐작 → 그래도 없으면 화면 전체에서 크기를 아는 큰 이미지만
    const guess = guessDetailRoot(doc);
    if (guess) {
      const got = pick([...guess.querySelectorAll('img')], true, () => null);
      if (got.length) return got;
    }
    return pick([...doc.querySelectorAll('main img, #content img, body img')], false, () => null);
  }

  /** 상세 이미지를 어떻게 찾았는지 (진단 파일용 — 주소는 사이트 이름만) */
  function detailImageReport(doc = document) {
    const own = DETAIL_ROOTS.filter((s) => doc.querySelector(s));
    const guess = guessDetailRoot(doc);
    const imgs = detailImages(doc);
    const host = (u) => {
      try {
        return new URL(u).hostname;
      } catch {
        return '';
      }
    };
    return {
      roots: own,
      guessed: guess ? `${guess.tagName.toLowerCase()}${guess.id ? `#${guess.id}` : ''}${typeof guess.className === 'string' && guess.className ? `.${guess.className.trim().split(/\s+/).slice(0, 3).join('.')}` : ''}`.slice(0, 120) : null,
      frames: detailFrames(doc).length,
      found: imgs.length,
      images: imgs.slice(0, 40).map((i) => `${i.w || '?'}x${i.h || '?'}${i.lazy ? ' 지연' : ''} @${host(i.src)}`),
      allImgs: doc.querySelectorAll('img').length,
    };
  }

  function breadcrumbFromLd(doc = document) {
    const b = jsonLd(doc).find((o) => isType(o, 'BreadcrumbList'));
    if (!b || !Array.isArray(b.itemListElement)) return null;
    return b.itemListElement
      .slice()
      .sort((x, y) => (x.position || 0) - (y.position || 0))
      .map((i) => (i.name || (i.item && i.item.name) || '').trim())
      .filter((n) => n && !/홈$|^home$/i.test(n));
  }

  function meta(name, doc = document) {
    const el = doc.querySelector(`meta[property="${name}"], meta[name="${name}"]`);
    return el ? el.getAttribute('content') : null;
  }

  function text(el) {
    return el ? String(el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim() : '';
  }

  /** 클릭된 요소에서 실제 버튼/링크 찾기 (그림자 DOM 안의 우리 UI는 제외) */
  function clickable(target) {
    if (!(target instanceof Element)) return null;
    if (target.closest('[data-sobiguard-ui]')) return null;
    return target.closest('button, a, [role="button"], input[type="submit"], input[type="button"]');
  }

  function buttonText(el) {
    if (!el) return '';
    return String(el.innerText || el.value || el.getAttribute('aria-label') || el.textContent || '').replace(/\s+/g, ' ').trim();
  }

  // 서두르게 만드는 문구 (마감·한정·실시간 구매자 수 등)
  const URGENCY_RE = /(오늘만|오늘 하루만|마감\s?임박|마감까지|종료까지|남은\s?시간|타임\s?딜|타임\s?세일|번개\s?딜|한정\s?수량|선착순|품절\s?임박|곧\s?품절|재고\s?\d+\s?개\s?남|\d+\s?개\s?남았|\d+명이?\s?(?:보고|구매|장바구니)|라스트\s?찬스|지금\s?아니면|\d{1,2}:\d{2}:\d{2}\s*남|특가\s?마감|오늘\s?마감)/g;

  function urgencyCues(root) {
    const t = text(root || document.body).slice(0, 6000);
    const found = new Set();
    let m;
    URGENCY_RE.lastIndex = 0;
    while ((m = URGENCY_RE.exec(t)) && found.size < 4) found.add(m[1].replace(/\s+/g, ' '));
    return [...found];
  }

  /** 상품 카드 목록 일반 추출: 상품 링크 주변에서 이름·가격·별점·리뷰 수 */
  function genericCards(doc, linkSelector, keyFromHref, site) {
    const out = new Map();
    for (const a of doc.querySelectorAll(linkSelector)) {
      const href = a.href || a.getAttribute('href');
      const key = keyFromHref(href);
      if (!key || out.has(key)) continue;
      let box = a;
      for (let i = 0; i < 6 && box.parentElement; i++) {
        if (T.mainPrices(text(box)).length) break;
        box = box.parentElement;
      }
      const boxText = text(box);
      const prices = T.mainPrices(boxText);
      if (!prices.length) continue;
      const name = (a.getAttribute('title') || (a.querySelector('img') && a.querySelector('img').alt) || text(a)).replace(/\s+/g, ' ').trim();
      if (!name || name.length < 4) continue;
      const rating = (boxText.match(/(?:별점|평점|★)\s*([1-5](?:\.\d)?)/) || [])[1];
      const reviews = (boxText.match(/(?:리뷰|후기|상품평)\s*\(?([\d,]+)/) || [])[1];
      out.set(key, {
        key, site, name: T.truncate(name, 120), url: href,
        price: Math.min(...prices.filter((p) => p >= 100)),
        rating: rating ? Number(rating) : null,
        reviewCount: reviews ? Number(reviews.replace(/,/g, '')) : null,
        ad: /광고|AD\b/.test(boxText.slice(-30)),
      });
    }
    return [...out.values()];
  }

  /**
   * 주문내역 페이지 일반 추출 (쿠팡 '주문목록', 네이버페이 '구매내역' 등).
   * 화면 구조가 자주 바뀌므로 '상품 링크 + 가까운 날짜 + 가까운 가격' 규칙으로 찾고, 사용자가 확인한 뒤 저장한다.
   */
  function genericOrders(doc, linkSelector, site) {
    const out = [];
    const seen = new Set();
    const now = Date.now();
    for (const a of doc.querySelectorAll(linkSelector)) {
      const name = (a.getAttribute('title') || (a.querySelector('img') && a.querySelector('img').alt) || text(a)).replace(/\s+/g, ' ').trim();
      if (!name || name.length < 4 || /주문|배송|리뷰|문의|교환|반품|조회/.test(name)) continue;
      let box = a;
      let price = null;
      let date = null;
      for (let i = 0; i < 9 && box.parentElement; i++) {
        box = box.parentElement;
        const t = text(box);
        if (price == null) {
          const ps = T.findPrices(t);
          if (ps.length) price = ps[0];
        }
        if (date == null) date = T.parseKoreanDate(t, now);
        if (price != null && date != null) break;
      }
      if (price == null) continue;
      const k = `${name}|${price}|${date}`;
      if (seen.has(k)) continue;
      seen.add(k);
      const qty = Number((text(box).match(/(\d+)\s*개/) || [])[1]) || 1;
      out.push({ name: T.truncate(name, 100), price: qty > 1 && price > 0 ? Math.round(price / qty) : price, qty, orderedAt: date || now, url: a.href || null, site });
    }
    return out;
  }

  // ------------------------------------------------------------------ 상품 상세 정보 (핵심 정보)
  /**
   * '항목: 값' 모으기 — JSON-LD additionalProperty, 표(th·td), 정의 목록(dt·dd), "항목 : 값" 목록
   * @param {Array<Element|string>} roots 찾아볼 영역(요소 또는 선택자). 없으면 화면 전체의 표·정의 목록만
   */
  function specPairs(roots = [], doc = document) {
    const out = [];
    const seen = new Set();
    const add = (label, value, src) => {
      const l = String(label || '').replace(/\s+/g, ' ').replace(/[:：]\s*$/, '').trim();
      const v = String(value || '').replace(/\s+/g, ' ').trim();
      if (!l || !v || l.length > 20 || v.length > 200 || /^\d+$/.test(l) || l === v || seen.has(l)) return;
      seen.add(l);
      out.push({ label: l, value: v, src });
    };
    for (const o of jsonLd(doc).filter((x) => isType(x, 'Product'))) {
      for (const p of [].concat(o.additionalProperty || [])) if (p && p.name) add(p.name, p.value, 'ld');
    }
    const scopes = roots.map((r) => (typeof r === 'string' ? [...doc.querySelectorAll(r)] : [r])).flat().filter(Boolean);
    const lists = scopes.length ? scopes : [doc.body];
    for (const root of lists) {
      if (!root || (root.closest && root.closest('[data-sobiguard-ui]'))) continue;
      for (const tr of root.querySelectorAll('tr')) {
        const cells = [...tr.children].filter((c) => c.tagName === 'TH' || c.tagName === 'TD');
        for (let i = 0; i + 1 < cells.length; i += 2) add(text(cells[i]), text(cells[i + 1]), 'table');
      }
      for (const dt of root.querySelectorAll('dt')) {
        const dd = dt.nextElementSibling;
        if (dd && dd.tagName === 'DD') add(text(dt), text(dd), 'dl');
      }
      // "모델명 : WH-1000XM5" 같은 목록은 쇼핑몰이 알려 준 영역 안에서만 (메뉴 글자를 잘못 읽지 않도록)
      if (scopes.length) {
        for (const li of root.querySelectorAll('li, p')) {
          const m = text(li).match(/^([^:：]{1,15})\s*[:：]\s*(.{1,80})$/);
          if (m) add(m[1], m[2], 'list');
        }
      }
      if (out.length >= 60) break;
    }
    return out.slice(0, 60);
  }

  // ------------------------------------------------------------------ 상세 정보를 제목별로 (필수 표기정보·상품정보 제공고시·반품/교환 …)
  /** 표의 제목: caption → 바로 앞(또는 부모의 앞)에 있는 제목 글자 */
  function tableTitle(table) {
    const cap = text(table.caption);
    if (cap) return cap;
    let node = table;
    for (let depth = 0; depth < 4 && node; depth += 1) {
      let prev = node.previousElementSibling;
      for (let i = 0; i < 3 && prev; i += 1) {
        const t = text(prev);
        if (t && t.length <= 30 && (/^H[1-6]$/.test(prev.tagName) || /title|tit|heading|head|subject/i.test(String(prev.className)) || prev.tagName === 'STRONG')) return t;
        prev = prev.previousElementSibling;
      }
      node = node.parentElement;
    }
    return '';
  }

  /**
   * 상세 정보 표를 제목별로 모으기: [{title, rows: [{label, value}]}]
   * 한 줄에 '항목 | 값 | 항목 | 값'처럼 두 쌍이 있는 표도 나눠 읽음. 화면 전체를 볼 때는 쌍이 2개 이상인 표만.
   */
  function detailSections(roots = [], doc = document) {
    const found = roots.map((r) => (typeof r === 'string' ? [...doc.querySelectorAll(r)] : [r])).flat().filter(Boolean);
    const tables = [...new Set((found.length ? found : [doc.body]).flatMap((el) => (el.tagName === 'TABLE' ? [el] : [...el.querySelectorAll('table')])))];
    const sections = [];
    for (const table of tables) {
      if (table.closest('[data-sobiguard-ui]')) continue;
      const rows = [];
      for (const tr of table.querySelectorAll('tr')) {
        const cells = [...tr.children].filter((c) => c.tagName === 'TH' || c.tagName === 'TD');
        for (let i = 0; i + 1 < cells.length; i += 2) {
          const label = text(cells[i]);
          const value = text(cells[i + 1]);
          if (label && value && label !== value && label.length <= 80 && !/^\d+$/.test(label)) rows.push({ label, value });
        }
      }
      if (!rows.length || (!found.length && rows.length < 2)) continue;
      const title = tableTitle(table) || '상품 정보';
      const same = sections.find((s) => s.title === title && s.rows.length && rows.length && s.rows[0].label !== rows[0].label);
      if (same) same.rows.push(...rows);
      else sections.push({ title, rows });
    }
    // "모델명 : WH-1000XM5" 같은 속성 목록 (쇼핑몰이 알려 준 영역 안에서만)
    for (const root of found) {
      if (root.tagName === 'TABLE') continue;
      const rows = [];
      for (const li of root.querySelectorAll('li')) {
        const m = text(li).match(/^([^:：]{1,15})\s*[:：]\s*(.{1,80})$/);
        if (m) rows.push({ label: m[1].trim(), value: m[2].trim() });
      }
      if (rows.length) sections.unshift({ title: '상품 속성', rows });
    }
    return sections;
  }

  // 배송 안내 (로켓배송, 내일 도착, 무료배송, 배송비 3,000원 …)
  const DELIVERY_RE = /(로켓와우|로켓배송|로켓직구|판매자로켓|슈팅배송|오늘\s?도착\s?보장|내일\s?도착\s?보장|새벽\s?도착|오늘\s?출발|오늘\s?도착|내일\s?(?:\([^)]{1,3}\)\s?)?(?:새벽\s?)?도착(?:\s?(?:보장|예정))?|\d{1,2}\/\d{1,2}\s?\([^)]{1,3}\)\s?(?:이내\s?)?도착(?:\s?(?:보장|예정))?|무료\s?배송|배송비\s?무료|배송비\s?[\d,]+\s?원)/g;

  function deliveryInfo(root) {
    const t = text(root || document.body).slice(0, 8000);
    const found = [];
    for (const m of t.matchAll(DELIVERY_RE)) {
      // '배송비 무료'와 '무료배송'은 같은 뜻이라 하나만
      const v = m[1].replace(/\s+/g, ' ').replace(/^(배송비 무료|무료 배송)$/, '무료배송');
      if (!found.includes(v)) found.push(v);
      if (found.length >= 3) break;
    }
    return found.length ? found.join(' · ') : null;
  }

  /** 쇼핑몰마다 따로 정하지 않았을 때 쓰는 기본 상세 정보 읽기 */
  function genericSpecs(roots, deliveryRoot) {
    const sections = detailSections(roots || []);
    const pairs = sections.length ? sections.flatMap((s) => s.rows.map((r) => ({ ...r, src: 'table', section: s.title }))) : specPairs(roots);
    return { sections, pairs, delivery: deliveryInfo(deliveryRoot) };
  }

  /** 주문 완료 화면인지 (주소·문구로 판단) */
  function looksLikeOrderComplete(u, doc = document) {
    if (/complete|orderComplete|order-complete|thank|result\/?\d*/i.test(u.pathname + u.search)) {
      const t = text(doc.body).slice(0, 3000);
      if (/주문(이|을)?\s*완료|결제(가|를)?\s*완료|주문해\s?주셔서\s?감사|주문\s?번호/.test(t)) return true;
    }
    const head = text(doc.body).slice(0, 1500);
    return /주문이\s?완료되었습니다|결제가\s?완료되었습니다|주문\s?완료|결제\s?완료/.test(head) && /주문\s?번호|주문번호/.test(text(doc.body).slice(0, 4000));
  }

  return {
    register, current, url, adapters, jsonLd, productFromLd, breadcrumbFromLd, meta, text, clickable, buttonText,
    urgencyCues, genericCards, genericOrders, looksLikeOrderComplete, specPairs, deliveryInfo, genericSpecs, detailSections, detailRoots, detailText, detailImages,
    detailImageReport, marketSignals,
  };
})();
