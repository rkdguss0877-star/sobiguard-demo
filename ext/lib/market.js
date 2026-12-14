// 시장가 비교: 사용자가 실제로 본 검색 결과(쿠팡·네이버 등)를 모아 두었다가
// 지금 보는 상품이 비슷한 상품들 사이에서 비싼 편인지, 더 싼 대안이 있는지 알려 준다.
globalThis.SGMarket = (() => {
  const T = globalThis.SGText;

  /** 검색용으로 상품명 다듬기: 옵션(쉼표 뒤)·괄호·모델번호 꼬리 제거 */
  function cleanName(name, maxTokens = 6) {
    let s = String(name || '')
      .replace(/\[[^\]]*\]|\([^)]*\)|【[^】]*】/g, ' ')
      .split(/[,/|]/)[0];
    s = s.replace(/\s+/g, ' ').trim();
    const words = s.split(' ').filter((w) => w && !/^\d+(개|팩|입|매|ea|p)$/i.test(w));
    return words.slice(0, maxTokens).join(' ');
  }

  /** 브랜드 추정: JSON-LD brand가 없을 때 상품명 첫 단어 */
  function guessBrand(product) {
    if (product.brand) return String(product.brand).trim();
    const first = cleanName(product.name, 1);
    return first && first.length >= 2 && !/^\d/.test(first) ? first : null;
  }

  function valueScore(item) {
    const r = Number(item.rating) || 4;
    const n = Math.max(1, Number(item.reviewCount) || 1);
    return (r - 3) * Math.log10(n + 9) / Math.max(1, item.price / 10000);
  }

  /**
   * 비교할 상품 고르기
   *  - 중간값의 1/6보다 싸거나 6배보다 비싼 것은 뺌 (옵션 시작가 '2,500원~', 부속품, 묶음 상품)
   *  - 같은 종류가 많으면 이름이 더 비슷한 절반만 씀 (3룸 텐트를 그늘막·의자와 섞어 비교하지 않도록)
   */
  function comparable(product, pool) {
    if (pool.length < 5) return pool;
    const med = T.median(pool.map((i) => i.price));
    const sane = pool.filter((i) => i.price >= med / 6 && i.price <= med * 6);
    if (sane.length < 16) return sane;
    const me = cleanName(product.name, 8);
    return sane
      .map((i) => ({ i, s: T.similarity(cleanName(i.name, 8), me) }))
      .sort((a, b) => b.s - a.s)
      .slice(0, Math.max(8, Math.ceil(sane.length / 2)))
      .map((x) => x.i);
  }

  // 같은 종류(세제) 안에서도 모양이 다른 상품을 가르는 같은 뜻 낱말 묶음 — 건조기 시트를 액체 섬유유연제·락스와 비교하지 않도록
  // (실제 11번가에서 '피죤 드라이시트'의 비교 후보로 '섬유유연제 용기 4.2L'·'락스 2L'이 들어갔던 문제)
  const SUBTYPES = [
    { in: ['드라이시트', '건조기시트', '건조기용시트', '시트형섬유유연제', '시트섬유유연제'] },
    { in: ['캡슐세제', '세탁캡슐', '캡슐형', '파드세제'] },
    { in: ['락스', '표백제', '과탄산'] },
    { in: ['주방세제', '식기세척기세제', '식세기세제'] },
    { in: ['섬유유연제'], not: ['드라이시트', '건조기시트', '건조기용시트', '시트형'] },
    { in: ['물티슈'] },
    { in: ['두루마리', '화장지', '롤화장지'], not: ['물티슈', '키친타올', '키친타월'] },
    { in: ['키친타올', '키친타월'] },
  ];
  const compact = (s) => T.normalize(s).replace(/\s+/g, '');

  /**
   * 비슷한 상품만 남기기 (같은 종류로 모은 상품 중에서)
   *  - 모양 낱말 묶음이 있는 상품(건조기 시트·캡슐세제·락스…)이면 같은 묶음끼리만
   *  - 종류가 넓으면(세제·생활용품·캠핑 장비…) 쇼핑몰 분류 이름의 낱말이 들어 있거나 이름이 어느 정도 비슷한 것만
   *  - 종류가 좁으면(헤드폰·텐트…) 그대로
   * @param {object} product {key, name}
   * @param {Array} items
   * @param {{leaf?: string, broad?: boolean}} hints  leaf: 쇼핑몰 분류의 마지막 이름 (예: '건조기시트')
   */
  function relevant(product, items, { leaf = '', broad = false } = {}) {
    const meC = compact(`${product.name} ${leaf}`);
    const group = SUBTYPES.find((g) => g.in.some((w) => meC.includes(w)) && !(g.not || []).some((w) => meC.includes(w)));
    const me = cleanName(product.name, 8);
    const leafWords = String(leaf || '').split(/[^\p{L}\p{N}]+/u).map(compact).filter((w) => w.length >= 2 && !/^(용품|기타|전체|상품|일반)$/.test(w));
    return (items || []).filter((i) => {
      if (!i || !i.name || i.key === product.key) return false;
      const c = compact(i.name);
      if (group) return group.in.some((w) => c.includes(w)) && !(group.not || []).some((w) => c.includes(w));
      if (!broad) return true;
      return leafWords.some((w) => c.includes(w)) || T.similarity(cleanName(i.name, 8), me) >= 0.1;
    });
  }

  /**
   * @param {object} product 지금 보는 상품 {key, name, price, rating, reviewCount, typeId}
   * @param {Array} items    같은 종류로 모아 둔 검색 결과 [{key, name, price, rating, reviewCount, url, site}]
   */
  /**
   * @param {object} [opt]
   * @param {{of: (item) => number|null, label: string}} [opt.unit]  단위 가격 (양이 제각각인 소모품은 총액이 아니라 '10매당' 같은 단위 가격으로 비교)
   */
  function compare(product, items, opt = {}) {
    const pool = comparable(product, (items || []).filter((i) => i.price > 0 && i.key !== product.key));
    if (pool.length < 5 || !product.price) {
      return { n: pool.length, verdict: 'unknown', message: pool.length ? `비교할 상품이 아직 ${pool.length}개뿐이에요.` : '비교할 검색 결과가 아직 없어요.', alternatives: [], sameModel: [], items: pool };
    }
    // 지금 상품과 비슷한 상품 대부분(70% 이상)의 양을 알면 단위 가격으로 비교 (40매 3,790원과 240매 22,900원을 총액으로 비교하지 않게)
    const u = opt.unit;
    const myUnit = u ? u.of(product) : null;
    const withUnit = myUnit ? pool.filter((i) => u.of(i) > 0) : [];
    const byUnit = !!myUnit && withUnit.length >= Math.max(5, pool.length * 0.7);
    const base = byUnit ? withUnit : pool;
    const valueOf = byUnit ? (i) => u.of(i) : (i) => i.price;
    const mine = byUnit ? myUnit : product.price;
    const vals = base.map(valueOf);
    const med = T.median(vals);
    const pct = T.percentile(vals, mine);
    const cheaper = base.filter((i) => valueOf(i) < mine).length;
    const what = byUnit ? `${u.label} 가격이 ` : '';
    const medText = byUnit ? `${u.label} ${T.won(med)}` : T.won(med);

    const sameModel = pool
      .filter((i) => T.similarity(cleanName(i.name, 8), cleanName(product.name, 8)) >= 0.5 && i.price < product.price * 0.97)
      .sort((a, b) => a.price - b.price)
      .slice(0, 2)
      .map((i) => ({ ...i, save: Math.round((1 - i.price / product.price) * 100), kind: 'same' }));

    const minRating = Math.max(4.0, (Number(product.rating) || 4.3) - 0.3);
    const alternatives = base
      .filter((i) => valueOf(i) <= mine * 0.85 && (Number(i.rating) || 0) >= minRating && (Number(i.reviewCount) || 0) >= 30)
      .filter((i) => !sameModel.some((s) => s.key === i.key))
      .sort((a, b) => valueScore(b) - valueScore(a))
      .slice(0, 3)
      .map((i) => ({ ...i, save: Math.round((1 - valueOf(i) / mine) * 100), kind: 'value' }));

    let verdict = 'normal';
    let message = `비슷한 상품 ${base.length}개 중 ${what}가운데쯤이에요 (중간값 ${medText}).`;
    const hi = Math.max(...vals);
    const lo = Math.min(...vals);
    if (med > 0 && ((mine > med * 3 && mine > hi * 1.5) || (mine < med / 3 && mine < lo / 1.5))) {
      // 실제 11번가: 30만 원대 이어폰의 '비슷한 상품' 중간값이 2만 9천 원 — 급이 다른 상품이 섞인 것이라 비싸다·싸다로 말하지 않음
      verdict = 'mismatch';
      message = `비슷한 상품 ${base.length}개와 ${what}가격대가 크게 달라요 (중간값 ${medText}) — 급이 다른 상품이 섞여 있어 비교하기 어려워요.`;
    } else if (pct >= 70) {
      verdict = 'expensive';
      message = cheaper >= base.length
        ? `비슷한 상품 ${base.length}개 중 ${what}가장 비싸요 (중간값 ${medText}).`
        : `비슷한 상품 ${base.length}개 중 ${what}비싼 쪽 ${Math.max(1, 100 - pct)}% 안에 들어요 (중간값 ${medText}).`;
    } else if (pct <= 30) {
      verdict = 'cheap';
      message = `비슷한 상품 ${base.length}개 중 ${what}싼 편이에요 (중간값 ${medText}).`;
    }
    return { n: base.length, median: med, min: Math.min(...vals), max: Math.max(...vals), percentile: pct, cheaperCount: cheaper, verdict, message, sameModel, alternatives, items: pool, byUnit, unitLabel: byUnit ? u.label : null, myUnit: byUnit ? myUnit : null };
  }

  const SEARCH_URL = {
    coupang: (q, cheap) => `https://www.coupang.com/np/search?q=${encodeURIComponent(q)}${cheap ? '&sorter=salePriceAsc' : ''}`,
    naver: (q, cheap) => `https://search.shopping.naver.com/search/all?query=${encodeURIComponent(q)}${cheap ? '&sort=price_asc' : ''}`,
    '11st': (q) => `https://search.11st.co.kr/pc/total-search?kwd=${encodeURIComponent(q)}`,
    moa: (q) => `/search.html?q=${encodeURIComponent(q)}`,
  };

  function siteSearchUrl(site, q, cheap = false) {
    return (SEARCH_URL[site] || SEARCH_URL.naver)(q, cheap);
  }

  /** 후기·단점 알아보기용 네이버 블로그/카페(VIEW) 검색 */
  function reviewSearchUrl(q) {
    return `https://search.naver.com/search.naver?where=view&query=${encodeURIComponent(q)}`;
  }

  /**
   * 사기 전에 해 볼 검색 칩.
   * @returns {Array<{label, query, url, kind}>}
   */
  function researchChips({ product = null, query = '', cls = null, site = 'naver', rival = null } = {}) {
    const brand = product ? guessBrand(product) : null;
    const typeLabel = cls && cls.type ? cls.type.label : null;
    let subject = product ? cleanName(product.name, 4) : T.stripResearchWords(query);
    if (!subject) return [];
    if (subject.length > 18 && brand && typeLabel) subject = `${brand} ${typeLabel}`;
    const chips = [
      { label: `${subject} 단점`, query: `${subject} 단점`, kind: 'research' },
      { label: `${subject} 실사용 후기`, query: `${subject} 실사용 후기`, kind: 'research' },
    ];
    if (brand && rival && rival !== brand) chips.push({ label: `${brand} vs ${rival}`, query: `${brand} vs ${rival} ${typeLabel || ''}`.trim(), kind: 'research' });
    if (typeLabel) chips.push({ label: `${typeLabel} 낮은 가격순`, query: typeLabel, kind: 'price' });
    return chips
      .filter((c) => c.label.length <= 28)
      .map((c) => ({ ...c, url: c.kind === 'price' ? siteSearchUrl(site, c.query, true) : reviewSearchUrl(c.query) }));
  }

  return { cleanName, guessBrand, compare, comparable, relevant, siteSearchUrl, reviewSearchUrl, researchChips, valueScore };
})();
