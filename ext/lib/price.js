// 가격 판단: 상품별 가격 기록 + 다른 쇼핑몰의 같은 상품 찾기 (화면·크롬 API에 의존하지 않는 순수 함수)
//  - 가격 기록: 상품 화면·검색 결과에서 본 가격을 날짜별로 모아 "지금이 최근 30일 중 비싼 때인지", "정가가 부풀려졌는지" 판단
//  - 같은 상품 찾기: 모델명(예: WH-1000XM5, TAH8000)이 같으면 같은 상품, 없으면 이름이 충분히 비슷한지로 판단
globalThis.SGPrice = (() => {
  const T = globalThis.SGText;
  const DAY = T.DAY;

  /** 상품명에서 모델명 후보 뽑기: 영문+숫자가 섞인 4글자 이상 덩어리 */
  function modelCodes(name) {
    const s = String(name || '').toUpperCase().replace(/[[\](){}【】]/g, ' ');
    const out = new Set();
    for (const m of s.matchAll(/\b[A-Z]{1,6}[- ]?\d{2,5}[A-Z0-9]*(?:[- ][A-Z0-9]{1,4})?\b/g)) {
      const code = m[0].replace(/[\s-]/g, '');
      if (code.length >= 4 && /\d/.test(code) && /[A-Z]/.test(code) && !/^\d+(GB|TB|MB|ML|L|G|KG|MM|CM|M|W|V|EA|P|매|개|입)$/.test(code)) out.add(code);
    }
    return [...out];
  }

  /** 검색용으로 상품명 다듬기 (대괄호·옵션 제거) */
  function cleanName(name, maxTokens = 6) {
    let s = String(name || '').replace(/\[[^\]]*\]|\([^)]*\)|【[^】]*】/g, ' ').split(/[,/|]/)[0];
    s = s.replace(/\s+/g, ' ').trim();
    return s.split(' ').filter((w) => w && !/^\d+(개|팩|입|매|ea|p)$/i.test(w)).slice(0, maxTokens).join(' ');
  }

  // 같은 이름 뒤에 붙어 다른 모델이 되는 말 (예: H3 / H3 PRO, 버즈2 / 버즈2 프로)
  const VARIANT_RE = /(^|[\s([\-/])(pro|max|plus|lite|mini|ultra|se|air|neo|프로|맥스|플러스|라이트|미니|울트라|\d+\s?세대)(?=$|[\s)\],\-/])/gi;
  const variants = (name) => [...new Set([...String(name || '').toLowerCase().matchAll(VARIANT_RE)].map((m) => m[2].replace(/\s/g, '')))].sort().join('|');

  /** 짧은 모델 표기 (예: H3, K8, X1, H3S) — 4글자가 안 돼서 modelCodes로는 못 잡는 것 */
  function shortCodes(name) {
    return [...new Set(cleanName(name, 10).toLowerCase().split(/[\s,]+/).filter((w) => /^[a-z]{1,3}\d{1,2}[a-z]?$/.test(w)))];
  }

  /**
   * 두 상품이 같은 상품일 가능성 (0~1)
   * 모델명이 둘 다 있으면 모델명으로, 짧은 모델 표기·'프로/맥스/미니/세대' 같은 말이 다르면 다른 상품, 나머지는 이름 유사도
   */
  function sameProductScore(a, b) {
    const sameVariant = variants(a) === variants(b);
    const ca = modelCodes(a);
    const cb = modelCodes(b);
    if (ca.length && cb.length) return ca.some((c) => cb.includes(c)) && sameVariant ? 0.95 : 0.1;
    const sa = shortCodes(a);
    const sb = shortCodes(b);
    if (sa.length && sb.length && !sa.some((c) => sb.includes(c))) return 0.1;
    if (!sameVariant) return 0.2;
    return T.similarity(cleanName(a, 8), cleanName(b, 8));
  }

  const SAME_THRESHOLD = 0.45;

  /**
   * 다른 쇼핑몰 상품 중 같은 상품만 골라 싼 순으로
   * @param {object} product {key, name, price, site}
   * @param {Array} items    [{key, site, name, price, url, ad}]
   */
  function matchOffers(product, items) {
    const seen = new Set();
    return (items || [])
      .filter((i) => i && i.price > 0 && i.key !== product.key && i.name)
      .map((i) => ({ ...i, match: sameProductScore(product.name, i.name) }))
      .filter((i) => i.match >= SAME_THRESHOLD)
      // 옵션 시작가('2,500원~')·부속품 같은 터무니없이 싼 값은 같은 상품 가격으로 보지 않음
      .filter((i) => !product.price || (i.price >= product.price * 0.35 && i.price <= product.price * 3))
      .sort((a, b) => a.price - b.price)
      .filter((i) => {
        const k = `${i.site}|${i.price}|${T.normalize(i.name).slice(0, 20)}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      })
      .slice(0, 8);
  }

  /**
   * 가격 기록에 한 점 추가 — 하루에 한 칸(주식의 일봉처럼 시가·고가·저가·종가), 최대 120일치·1년
   * {d: 날짜, t: 마지막으로 본 때, p: 종가(마지막 가격), o: 시가, h: 고가, l: 저가, n: 그날 본 횟수}
   */
  function addPoint(points, price, now = Date.now()) {
    const day = new Date(now - new Date(now).getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    const v = Math.round(price);
    const list = (points || []).filter((p) => now - p.t < 365 * DAY);
    const today = list.find((p) => p.d === day);
    if (today) {
      today.o = today.o ?? today.p;
      today.h = Math.max(today.h ?? today.p, v);
      today.l = Math.min(today.l ?? today.p, v);
      today.p = v;
      today.t = now;
      today.n = (today.n || 1) + 1;
    } else list.push({ d: day, t: now, p: v, o: v, h: v, l: v, n: 1 });
    return list.sort((a, b) => a.t - b.t).slice(-120);
  }

  /**
   * 가격 영역의 글자에서 가격 읽기 — '57%'(할인율)·'(1개입당 67원)'(단위 가격)·취소선 가격(정가)을 지금 가격으로 잘못 읽지 않음
   * 쿠팡처럼 '와우할인가'(와우 회원 가격)·'쿠폰할인가'·'판매가'가 함께 있으면 따로 알려 줌
   * @param {string[]} lines  가격 영역의 줄들
   * @param {number[]} struck 취소선으로 그어진 가격들 (할인 전 가격)
   * @returns {{main, wow, coupon, sale, list, unitText}}
   */
  function parsePriceBlock(lines, struck = []) {
    // units: 가격 종류별 단위 가격 (2026-11 쿠팡: 와우할인가 '1개당 44,160원' · 일반할인가 '1개당 45,810원')
    // rates: 가격 종류별 할인율 (와우 21% · 일반 18%)
    const out = { main: null, wow: null, coupon: null, sale: null, list: struck.length ? Math.max(...struck) : null, unitText: null, rate: null, units: {}, rates: {} };
    let label = null;
    for (const raw of lines || []) {
      const line = String(raw || '').replace(/\s+/g, ' ').trim();
      if (!line) continue;
      if (/와우|WOW/i.test(line)) label = 'wow';
      else if (/쿠폰\s?(할인|적용)?가/.test(line)) label = 'coupon';
      // '일반할인가'(2026-11 쿠팡: 와우 회원이 아니면 내는 가격)·판매가·정상가
      else if (/판매가|일반\s?(구매|판매|할인)?\s?가|정상가|즉시\s?할인가/.test(line)) label = 'sale';
      // 쇼핑몰이 적어 둔 할인율 (예: '57%') — 계산하면 반올림 차이로 58%가 되기도 해서 화면 값을 그대로 씀
      const rate = line.match(/^(\d{1,2})\s?%(?:\s|$)/);
      if (rate && !/판매됨|적립|카드|쿠폰|포인트/.test(line)) {
        if (out.rate == null) out.rate = Number(rate[1]);
        if (out.rates[label || 'main'] == null) out.rates[label || 'main'] = Number(rate[1]);
      }
      const unit = line.match(/([^\s()]*당\s*[\d,]+\s*원)/);
      if (unit && !out.unitText) out.unitText = unit[1];
      if (unit && !out.units[label || 'main']) out.units[label || 'main'] = unit[1];
      // 괄호 안(단위 가격 등)과 'N당 N원'은 빼고, 숫자 뒤에 '원'이 붙은 것만 가격으로
      const rest = line.replace(/\([^)]*\)/g, ' ').replace(/[^\s()]*당\s*[\d,]+\s*원/g, ' ');
      for (const m of rest.matchAll(/(\d{1,3}(?:,\d{3})+|\d{3,9})\s*원/g)) {
        const v = Number(m[1].replace(/,/g, ''));
        if (!v || struck.includes(v)) continue;
        if (label === 'wow' && !out.wow) out.wow = v;
        else if (label === 'coupon' && !out.coupon) out.coupon = v;
        else if (label === 'sale' && !out.sale) out.sale = v;
        if (!out.main) out.main = v;
        break;
      }
    }
    return out;
  }

  /**
   * 가격 판단
   * @param {object} o
   * @param {number} o.price      지금 가격
   * @param {number} [o.listPrice] 쇼핑몰이 보여 주는 정가(할인 전 가격)
   * @param {Array}  [o.points]    이 상품의 가격 기록 [{d, t, p}]
   * @param {Array}  [o.offers]    matchOffers 결과 (다른 쇼핑몰 같은 상품)
   * @param {string} [o.site]
   */
  function analyze({ price, listPrice = null, points = [], offers = [], site = null, now = Date.now() } = {}) {
    const recent = (points || []).filter((p) => now - p.t <= 30 * DAY);
    const prices = recent.map((p) => p.p);
    const spanDays = recent.length ? Math.round((now - recent[0].t) / DAY) : 0;
    const out = { price, points: recent.length, spanDays, lowest30: null, highest30: null, position: 'unknown', fakeDiscount: false, cheaper: null, offers: [], notes: [] };
    if (prices.length >= 2 && spanDays >= 3) {
      out.lowest30 = Math.min(...prices);
      out.highest30 = Math.max(...prices);
      if (price <= out.lowest30) out.position = 'lowest';
      else if (out.highest30 > out.lowest30 && price >= out.highest30) out.position = 'highest';
      else out.position = 'normal';
      if (out.position === 'lowest') out.notes.push(`최근 ${spanDays}일 중 가장 싼 가격이에요`);
      if (out.position === 'highest') out.notes.push(`최근 ${spanDays}일 중 가장 비싼 가격이에요 (가장 쌀 때 ${T.won(out.lowest30)})`);
      // 할인 전 가격이 지금까지 본 가장 높은 가격보다 훨씬 높으면 '부풀린 정가'일 수 있음
      if (listPrice && spanDays >= 7 && listPrice > out.highest30 * 1.15) {
        out.fakeDiscount = true;
        out.notes.push(`할인 전 가격 ${T.won(listPrice)}에 판 기록이 없어요. 할인율이 부풀려졌을 수 있어요`);
      }
    }
    const others = (offers || []).filter((o) => o.site !== site || !site);
    out.offers = others;
    const best = others[0];
    if (best && price && best.price < price * 0.97) {
      out.cheaper = { site: best.site, mall: best.mall || null, name: best.name, price: best.price, url: best.url || null, diff: price - best.price, pct: Math.round((1 - best.price / price) * 100) };
      out.notes.push(`${best.mall || siteName(best.site)}에서 같은 상품이 ${T.won(out.cheaper.diff)} (${out.cheaper.pct}%) 싸요`);
    } else if (others.length && price && others.every((o) => o.price >= price * 0.99)) {
      out.notes.push(`찾아본 다른 쇼핑몰 ${others.length}곳보다 싸거나 같아요`);
    }
    return out;
  }

  // ---------------------------------------------------------------- 다이나믹 프라이싱 (가격이 수시로 바뀌는 쇼핑몰)
  //  쿠팡은 경쟁사 가격·재고·판매량에 따라 가격을 자주 바꾸는 것으로 알려져 있음 → '가격이 바뀐 때'를 따로 기록하고,
  //  바뀌는 정도 + 경쟁사 가격·재고·판매량 신호를 함께 보고 '기다리면 내릴 가능성'을 판단 (AI 없이도 되는 규칙 판단)
  const dayOf = (now) => new Date(now - new Date(now).getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const UNIT = { 만: 10000, 천: 1000 };
  const num = (s, u) => Math.round(parseFloat(String(s).replace(/,/g, '')) * (UNIT[u] || 1));

  /**
   * 상품 화면 글에서 재고·판매량·기간 한정 할인 신호 읽기
   * @param {string} text 상품 요약 영역(가격·구매 버튼 근처)의 글
   * @param {{availability?: string}} o JSON-LD availability (InStock·LimitedAvailability·OutOfStock)
   * @returns {{stock: {level: 'out'|'low'|'some', left?: number, text: string}|null, sold: {n: number, text: string}|null, progress: number|null, deal: string|null}}
   */
  function parseSignals(text, { availability = null } = {}) {
    const t = String(text || '').replace(/\s+/g, ' ');
    const av = String(availability || '');
    const out = { stock: null, sold: null, progress: null, deal: null };
    let m;
    if (/일시\s?품절|품절되었|재고\s?없음|SOLD\s?OUT/i.test(t) || /OutOfStock|SoldOut/i.test(av)) out.stock = { level: 'out', text: '품절' };
    else if ((m = t.match(/(?:남은\s?수량|재고)\s?:?\s?(\d{1,4})\s?개/) || t.match(/(\d{1,4})\s?개\s?(?:남음|남았)/))) {
      const n = Number(m[1]);
      out.stock = { level: n <= 10 ? 'low' : 'some', left: n, text: `${n}개 남음` };
    } else if ((m = t.match(/품절\s?임박|곧\s?품절|재고\s?부족|소량\s?남/)) || /LimitedAvailability/i.test(av)) out.stock = { level: 'low', text: m ? m[0].replace(/\s+/g, ' ') : '재고 적음' };
    // 판매량: 'N명이 구매' · '한 달간 1천개 이상 판매' · '누적 판매 3만개' ('10개 구매 시 할인' 같은 묶음 할인 문구는 아님)
    if ((m = t.match(/([\d,.]+)\s?(만|천)?\s?명\s?(?:이상\s?)?(?:이|가)?\s?(?:[가-힣]{1,4}\s?){0,3}(?:재?구매|샀)/))
      || (m = t.match(/(?:한\s?달|최근\s?\d+\s?(?:일|주|개월)|이번\s?주|오늘|어제)\s?(?:간|동안)?\s?([\d,.]+)\s?(만|천)?\s?(?:명|개|건)\s?(?:이상\s?)?(?:이|가)?\s?(?:구매|판매)/))
      || (m = t.match(/(?:누적\s?(?:판매|구매)(?:량|수)?|(?:판매|구매)\s?(?:량|수|건수))\s?:?\s?([\d,]+)\s?(만|천)?(?!\s?원)/))) {
      const n = num(m[1], m[2]);
      if (n >= 10) out.sold = { n, text: m[0].trim().slice(0, 40) };
    }
    if ((m = t.match(/(\d{1,3})\s?%\s?판매(?:됨|완료)/))) out.progress = Number(m[1]);
    if ((m = t.match(/타임\s?딜|골드\s?박스|오늘의\s?(?:딜|특가)|타임\s?특가|번개\s?딜|쇼킹\s?딜|라이브\s?특가|특가\s?마감|마감\s?임박|\d{1,2}:\d{2}:\d{2}\s?남/))) out.deal = m[0].replace(/\s+/g, ' ');
    return out;
  }

  /** 가격이 바뀐 때 기록 {t, f: 전 가격, p: 새 가격} — 최대 80개·180일 */
  function addEvent(events, from, to, now = Date.now()) {
    const list = (events || []).filter((e) => e && now - e.t < 180 * DAY);
    list.push({ t: now, f: Math.round(from), p: Math.round(to) });
    return list.slice(-80);
  }

  /** 리뷰 수 기록 (하루 한 칸, 최대 60칸) — 리뷰가 늘어나는 속도로 잘 팔리는지 짐작 */
  function addReviews(list, n, now = Date.now()) {
    const day = dayOf(now);
    const out = (list || []).filter((x) => x && now - x.t < 120 * DAY);
    const today = out.find((x) => x.d === day);
    if (today) {
      today.n = Math.round(n);
      today.t = now;
    } else out.push({ d: day, t: now, n: Math.round(n) });
    return out.slice(-60);
  }

  /**
   * 한 번 본 가격을 기록에 반영 (일봉 + 바뀐 때 + 리뷰 수). 같은 옵션·같은 곳(상품 화면/검색 목록)에서 본 가격끼리만 '바뀜'으로 셈
   *  (쿠팡 검색 목록의 대표 가격과 상품 화면의 옵션 가격이 달라서 생기는 가짜 변동을 막음)
   * @param {object} prev 저장된 기록 {points, ev, last, rv}
   * @param {{price, variant?, reviewCount?}} item
   */
  function observe(prev, item, now = Date.now()) {
    const rec = { ...(prev || {}), points: addPoint((prev && prev.points) || [], item.price, now) };
    const v = String(item.variant || 'list').slice(0, 40);
    const last = { ...((prev && prev.last) || {}) };
    const before = last[v];
    const price = Math.round(item.price);
    if (before && before.p !== price) rec.ev = addEvent((prev && prev.ev) || [], before.p, price, now);
    last[v] = { p: price, t: now };
    // 옵션이 많아도 최근 6가지만
    rec.last = Object.fromEntries(Object.entries(last).sort((a, b) => b[1].t - a[1].t).slice(0, 6));
    if (Number(item.reviewCount) > 0) rec.rv = addReviews((prev && prev.rv) || [], Number(item.reviewCount), now);
    return rec;
  }

  /** 일봉만 있는 예전 기록에서 바뀐 횟수 짐작 (전날 마지막 가격과 다르게 시작했거나, 하루 안에 고가≠저가면 1번씩) */
  function candleChanges(list) {
    let n = 0;
    list.forEach((x, i) => {
      if ((x.h ?? x.p) !== (x.l ?? x.p)) n += 1;
      if (i && (x.o ?? x.p) !== list[i - 1].p) n += 1;
    });
    return n;
  }

  /**
   * 다이나믹 프라이싱 판단: 가격이 얼마나 자주·크게 바뀌는지 + 경쟁사 가격·재고·판매량 → 기다리면 내릴 가능성
   * @param {object} o
   * @param {number} o.price  지금 가격
   * @param {Array}  o.points 일봉 기록 [{d,t,p,o,h,l,n}]
   * @param {Array}  o.events 가격이 바뀐 때 [{t,f,p}]
   * @param {Array}  o.offers 다른 쇼핑몰 같은 상품 [{site, mall, price}]
   * @param {object} o.signals parseSignals 결과
   * @param {Array}  o.reviews 리뷰 수 기록 [{d,t,n}]
   * @returns {{level, changes7, changes30, span, days, swing, lo, hi, belowShare, cheaperDays, target, factors, drop, advice, events, coupang}}
   *   level: 변동 정도 high·mid·low·unknown · drop: 기다리면 내릴 가능성 high·mid·low·unknown
   *   factors: [{id: history·competitor·stock·demand·deal, tone: down(내릴 신호)·up(안 내리거나 오를 신호)·flat, text}]
   */
  function dynamics({ price, points = [], events = [], offers = [], signals = null, reviews = [], site = null, now = Date.now() } = {}) {
    const recent = (points || []).filter((p) => p && p.p > 0 && now - p.t <= 30 * DAY).sort((a, b) => a.t - b.t);
    const ev30 = (events || []).filter((e) => e && now - e.t <= 30 * DAY);
    const ev7 = ev30.filter((e) => now - e.t <= 7 * DAY);
    const days = recent.length;
    const startT = days ? new Date(`${recent[0].d || dayOf(recent[0].t)}T00:00:00`).getTime() : now;
    const span = Math.max(1, Math.round((now - startT) / DAY));
    const seen = [...recent.flatMap((p) => [p.l ?? p.p, p.h ?? p.p, p.p]), ...(price > 0 ? [price] : [])];
    const lo = seen.length ? Math.min(...seen) : null;
    const hi = seen.length ? Math.max(...seen) : null;
    const swing = lo && hi > lo ? Math.round(((hi - lo) / lo) * 1000) / 10 : 0;
    const changes30 = Math.max(ev30.length, candleChanges(recent));
    const changes7 = Math.max(ev7.length, candleChanges(recent.filter((p) => now - p.t <= 7 * DAY)));
    let level = 'unknown';
    if (changes7 >= 3 || (changes30 >= 4 && swing >= 3)) level = 'high';
    else if (changes30 >= 1) level = 'mid';
    else if (days >= 4) level = 'low';
    const dayLows = recent.map((p) => p.l ?? p.p);
    const cheaperDays = price > 0 ? dayLows.filter((v) => v < price * 0.995).length : 0;
    const belowShare = dayLows.length ? Math.round((cheaperDays / dayLows.length) * 100) : null;
    const sortedLows = [...dayLows].sort((a, b) => a - b);
    const target = sortedLows.length >= 3 && sortedLows[0] < (price || Infinity) ? sortedLows[Math.floor((sortedLows.length - 1) * 0.25)] : null;

    const factors = [];
    let score = 0;
    // 1) 이 상품의 가격 기록
    if (changes30 >= 1 && lo != null && price > 0) {
      if (price > lo * 1.005) {
        factors.push({ id: 'history', tone: 'down', text: `최근 ${span}일 동안 ${changes30}번 바뀌었고, 기록한 ${days}일 중 ${cheaperDays}일은 지금보다 쌌어요 (가장 쌀 때 ${T.won(lo)})` });
        score += belowShare >= 50 ? 1.5 : 1;
      } else {
        factors.push({ id: 'history', tone: 'up', text: `최근 ${span}일 동안 ${changes30}번 바뀌었는데, 지금이 그중 가장 싼 가격이에요` });
        score -= 1;
      }
    } else if (days >= 4) {
      factors.push({ id: 'history', tone: 'flat', text: `기록한 ${days}일 동안 가격이 그대로였어요` });
      score -= 0.5;
    }
    // 2) 경쟁사(다른 쇼핑몰) 가격 — 쿠팡은 경쟁사 가격을 따라 가격을 바꾸는 것으로 알려져 있음
    const others = (offers || []).filter((o) => o && o.price > 0 && (!site || o.site !== site));
    if (others.length && price > 0) {
      const best = others.reduce((a, b) => (b.price < a.price ? b : a));
      const mall = best.mall || siteName(best.site);
      if (best.price < price * 0.97) {
        factors.push({ id: 'competitor', tone: 'down', text: `${mall}에서 ${T.won(price - best.price)} 더 싸요 — 경쟁사 가격을 따라 내려갈 수 있어요` });
        score += 1.5;
      } else if (best.price > price * 1.03) {
        factors.push({ id: 'competitor', tone: 'up', text: `다른 쇼핑몰(가장 싼 곳 ${T.won(best.price)})보다 이미 싸요 — 더 내려갈 여지는 작아요` });
        score -= 1;
      } else factors.push({ id: 'competitor', tone: 'flat', text: `다른 쇼핑몰과 거의 같은 가격이에요 (가장 싼 곳 ${T.won(best.price)})` });
    }
    // 3) 재고
    const st = signals && signals.stock;
    if (st && st.level === 'out') factors.push({ id: 'stock', tone: 'flat', text: '지금은 품절로 나와요' });
    else if (st && st.level === 'low') {
      factors.push({ id: 'stock', tone: 'up', text: `재고가 적다고 나와요 (${st.text}) — 재고가 줄면 할인이 끝날 수 있어요. 다만 '곧 품절'은 서두르게 만드는 문구일 수도 있어요` });
      score -= 0.5;
    }
    // 4) 판매량 — 리뷰가 늘어나는 속도, 화면의 'N명 구매'
    const rv = (reviews || []).filter((x) => x && x.n >= 0).sort((a, b) => a.t - b.t);
    const growth = rv.length >= 2 ? rv[rv.length - 1].n - rv[0].n : null;
    const rvDays = rv.length >= 2 ? Math.max(1, Math.round((rv[rv.length - 1].t - rv[0].t) / DAY)) : null;
    const sold = signals && signals.sold;
    if (growth != null && growth >= 5) {
      factors.push({ id: 'demand', tone: 'up', text: `리뷰가 ${rvDays}일 동안 ${growth.toLocaleString('ko-KR')}개 늘었어요 — 잘 팔리는 동안에는 크게 내리지 않을 수 있어요` });
      score -= 0.5;
    } else if (sold && sold.n >= 100) {
      factors.push({ id: 'demand', tone: 'up', text: `'${sold.text}' — 잘 팔리는 상품은 할인 폭이 작은 편이에요` });
      score -= 0.5;
    }
    // 5) 기간 한정 할인
    if (signals && signals.deal) {
      factors.push({ id: 'deal', tone: 'up', text: `기간 한정 할인 중이에요 (${signals.deal}) — 끝나면 오를 수 있지만, 비슷한 할인이 다시 오기도 해요` });
      score -= 0.5;
    }
    let drop = 'unknown';
    if (factors.length) drop = score >= 1.5 ? 'high' : score >= 0.5 ? 'mid' : 'low';
    // 자주 바뀌는데 지금이 최저가 아니면 '낮음'까지는 아님
    if (drop === 'low' && level === 'high' && price > (lo || 0) * 1.005) drop = 'mid';
    const advice = drop === 'high' ? '꼭 오늘 필요한 게 아니라면 장바구니에 담아 두고 며칠 지켜보세요. 비슷하거나 더 싼 가격이 다시 올 가능성이 커요.'
      : drop === 'mid' ? '급하지 않다면 하루이틀 지켜볼 만해요. 그래도 가격보다 정말 필요한지가 먼저예요.'
        : drop === 'low' ? '기다린다고 크게 싸질 신호는 적어요. 가격보다 정말 필요한지만 확인하세요.'
          : '기록이 쌓이면 이 상품 가격이 얼마나 자주 바뀌는지 알려 드려요.';
    return {
      level, changes7, changes30, span, days, swing, lo, hi, belowShare, cheaperDays, target, factors, drop, score, advice,
      events: (events || []).slice(-8).reverse(), coupang: site === 'coupang',
    };
  }

  /** AI에게 보낼 한 줄 요약 */
  function dynamicsText(d) {
    if (!d) return null;
    const lv = { high: '자주 바뀜', mid: '가끔 바뀜', low: '거의 안 바뀜', unknown: '아직 모름' }[d.level];
    const parts = [`변동 정도 ${lv}`, `최근 7일 ${d.changes7}번·30일 ${d.changes30}번 바뀜`];
    if (d.swing) parts.push(`변동 폭 ${d.swing}%`);
    if (d.belowShare != null && d.days >= 2) parts.push(`기록한 ${d.days}일 중 ${d.cheaperDays}일은 지금보다 쌌음`);
    if (d.target) parts.push(`기록 중 낮은 쪽 가격 ${T.won(d.target)}`);
    return parts.join(' · ');
  }

  const SITE_NAMES = { coupang: '쿠팡', naver: '네이버 쇼핑', '11st': '11번가', moa: '모아마켓', web: '웹' };
  function siteName(id) {
    return SITE_NAMES[id] || id || '';
  }

  /** 아주 작은 가격 추이 그래프 (SVG 문자열) */
  function sparkline(points, w = 120, h = 28) {
    const ps = (points || []).slice(-30);
    if (ps.length < 2) return '';
    const vs = ps.map((p) => p.p);
    const min = Math.min(...vs);
    const max = Math.max(...vs);
    const span = max - min || 1;
    const xy = ps.map((p, i) => `${Math.round((i / (ps.length - 1)) * (w - 4)) + 2},${Math.round(h - 3 - ((p.p - min) / span) * (h - 6))}`);
    return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline fill="none" stroke="currentColor" stroke-width="1.6" points="${xy.join(' ')}"/></svg>`;
  }

  return {
    modelCodes, cleanName, sameProductScore, matchOffers, addPoint, parsePriceBlock, analyze, siteName, sparkline, SAME_THRESHOLD,
    parseSignals, addEvent, addReviews, observe, candleChanges, dynamics, dynamicsText,
  };
})();
