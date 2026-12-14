// 화면별 동작 + 결제 가드의 판단
//  상품 화면: 상품 인식 → 조회 기록 → 위험도 미리보기 → 탭 4개
//    한눈에: 상품·위험도·핵심 정보(가격·단위 가격·최저가·배송·평점·사양)
//    리뷰: 좋은 리뷰 vs 나쁜 리뷰(별점 분포·대표 리뷰·항목별 비교·자주 나온 불만), 사기 전에 알아보기
//    비교: 같은 상품 다른 쇼핑몰(막대 그래프), 가격 추세(선 그래프), 비슷한 상품 비교표(직접 찾아 넣기)
//    AI 상담: 한눈에 분석 + 질문하기 (Gemini → 이 컴퓨터의 AI → Claude → 기본 분석)
//    Gemini를 켜면: 상품 학습(상세페이지·상세 이미지·웹 검색) · AI 리뷰 분석 · AI 가격 판단
//  검색 화면: 검색 기록(사전 탐색) → 검색 결과를 가격 비교용·가격 기록용으로 모음 → 단점·후기 검색 추천
//  홈 화면: 다시 살 때가 된 소모품, 예산
//  결제 화면: 상품 화면에서 확인한 구매인지 확인, 아니면 결제 금액으로 다시 판단
//  주문 완료: 구매 기록에 추가(3일 뒤 만족도 확인 예약) / 주문내역: 확인 후 구매 기록으로 가져오기
globalThis.SGPages = (() => {
  const T = globalThis.SGText;
  const K = globalThis.SGKB;
  const E = globalThis.SGEngine;
  const R = globalThis.SGReviews;
  const M = globalThis.SGMarket;
  const PR = globalThis.SGPrice;
  const SP = globalThis.SGSpecs;
  const C = globalThis.SGCharts;
  const A = globalThis.SGAssistant;
  const PF = globalThis.SGProfile;
  const S = globalThis.SGSites;
  const U = globalThis.SGUI;
  const P = globalThis.SGPanel;
  const D = globalThis.SGDecision;
  const PENDING_MS = 60 * 60 * 1000;
  const I = (name, o) => globalThis.SGIcons.svg(name, o);
  const PRODUCT_TABS = [{ id: 'summary', label: '요약' }, { id: 'reviews', label: '리뷰' }, { id: 'compare', label: '가격 비교' }, { id: 'ask', label: '묻기' }];

  const freshCtx = () => ({
    site: null, state: null, page: null, product: null, cls: null, prof: null, risk: null, insight: null, insightStatus: 'idle', market: null, ai: null, aiStatus: 'idle',
    specs: [], delivery: null, specsStatus: 'idle',
    cmp: { picks: [], results: [], shown: [], query: '', status: 'idle', touched: false, sources: null },
    chat: [], askBusy: false, askDraft: '', askFocus: false, aiSum: null, aiSumStatus: 'idle', aiInfo: null,
    // Gemini로 강화한 분석: 상품 학습 · AI 리뷰 분석 · AI 가격 판단 (status: idle · waiting · loading · done · error · skipped · none)
    learn: { status: 'idle' }, aiRev: { status: 'idle' }, aiPriceJ: { status: 'idle' },
  });
  const ctx = freshCtx();

  /** 쇼핑몰이 화면을 늦게 그려도 기다렸다가 읽기 (어댑터가 동기·비동기 어느 쪽이든). 끝까지 못 찾으면 마지막 값 */
  async function poll(fn, ok, timeout, every = 400) {
    const until = Date.now() + timeout;
    let last = null;
    for (;;) {
      last = await Promise.resolve().then(fn).catch(() => null);
      if (ok(last) || Date.now() >= until) return last;
      await new Promise((r) => setTimeout(r, every));
    }
  }

  function init(site, state) {
    ctx.site = site;
    ctx.state = state;
    ctx.page = site.pageType();
    P.setAvoid(guardedButtonRects);
    globalThis.SGWidget.setAvoid(guardedButtonRects);
  }

  // 패널·떠 있는 버튼이 가리면 안 되는 쇼핑몰 버튼 (구매·결제 먼저, 그다음 장바구니). 화면이 바뀌므로 3초마다 다시 찾음
  let buttonCache = { at: 0, list: [] };
  function guardedButtonRects() {
    if (Date.now() - buttonCache.at > 3000) {
      const all = document.querySelectorAll('button, a[role="button"], a[class*="btn"], a[href*="checkout"], a[id], input[type="submit"]');
      const main = [];
      const cart = [];
      for (const b of all) {
        if (main.length >= 8) break;
        if (b.closest('[data-sobiguard-ui]')) continue;
        const kind = globalThis.SGGuard.kindOf(b);
        if (kind === 'cart') {
          if (cart.length < 6) cart.push(b);
        } else if (kind) main.push(b);
      }
      buttonCache = { at: Date.now(), list: [...main, ...cart] };
    }
    return buttonCache.list.map((b) => b.getBoundingClientRect());
  }

  async function refreshState() {
    try {
      ctx.state = await U.send('GET_STATE');
    } catch {
      // 이전 상태 유지
    }
    return ctx.state;
  }

  // ================================================================== 상품 화면
  async function runProduct() {
    const site = ctx.site;
    const p = await poll(() => site.extractProduct(), (r) => r && r.name && r.price, 6000);
    if (!p || !p.name) {
      await P.show({ title: '상품 확인', badge: { label: '인식 실패' }, sections: [{ id: 'none', html: '<p class="sg-sub">이 화면에서 상품 정보를 읽지 못했어요. 결제 버튼을 누르면 결제 금액으로 확인해 드려요.</p>' }] });
      return;
    }
    ctx.product = p;
    applyMembership(p);
    ctx.cls = K.classify({ name: p.name, categoryPath: p.categoryPath });
    ctx.prof = K.profile(ctx.cls);
    ctx.cmp.query = compareQuery(p, ctx.cls);

    const view = await U.send('LOG_VIEW', { view: { key: p.key, site: p.site, name: p.name, price: p.price, typeId: ctx.cls.typeId, group: ctx.cls.group, url: p.url } }).catch(() => null);
    if (view) ctx.state.db.views[p.key] = view;

    computeRisk();
    const meta = ctx.state.meta || {};
    const autoOpen = ctx.state.db.settings.panel.autoOpen !== false && (ctx.risk.score >= E.CONFIG.CAUTION_MIN || !meta.panelIntro);
    if (!meta.panelIntro) U.send('SET_META', { meta: { panelIntro: true } }).catch(() => {});
    await P.show({ title: '이 상품 확인', badge: badge(), autoOpen, tabs: PRODUCT_TABS, sections: productSections(), onTab, menu: panelMenu() });

    loadSpecs();
    loadReviews();
    loadMarket();
    loadAiInfo();
    watchChanges();
    keepFresh();
  }

  /** 탭을 처음 열 때 필요한 것만 불러옴 (비교: 상품 찾기, AI 상담: 한눈에 분석) */
  function onTab(id) {
    if (id === 'compare' && ctx.cmp.status === 'idle' && ctx.product) findCompare(ctx.cmp.query);
    if (id === 'ask' && ctx.product) ensureAiSummary();
    if (id === 'reviews' || id === 'compare') setTimeout(() => C.bind(P.body(id === 'reviews' ? 'reviews' : 'market')), 0);
  }

  // SNS·블로그 추천 글을 보고 들어왔는지 (리퍼러·광고 추적 값)
  const SNS_RE = /instagram|youtube|youtu\.be|facebook|tiktok|twitter|threads|x\.com|blog\.naver|cafe\.naver|post\.naver|band\.us|kakao|pinterest/i;
  function entryFrom() {
    const u = new URL(location.href);
    const from = T.normalize(u.searchParams.get('from') || '');
    if (from) return from;
    const src = `${u.searchParams.get('utm_source') || ''} ${u.searchParams.get('utm_medium') || ''}`;
    let ref = '';
    try {
      ref = document.referrer ? new URL(document.referrer).hostname : '';
    } catch {
      ref = '';
    }
    return SNS_RE.test(ref) || /instagram|youtube|facebook|tiktok|influencer|blog|sns/i.test(src) ? 'sns' : '';
  }

  function computeRisk(preview = true) {
    ctx.risk = E.computeRisk({ product: ctx.product, cls: ctx.cls, qty: ctx.product.qty, db: ctx.state.db, insight: ctx.insight, from: entryFrom(), preview, priceInfo: ctx.priceInfo || null });
    return ctx.risk;
  }

  /** 결정 기록·만족도 학습에 쓰는 위험도 항목 (가중치 곱하기 전 점수) */
  const riskItems = (risk) => (risk.items || []).filter((i) => i.points || i.base).map((i) => ({ key: i.key, points: i.base ?? i.points }));

  /** 패널이 열려 있는 동안 시간에 따라 바뀌는 신호(결제 속도 등)를 다시 계산 */
  let freshTimer = null;
  function keepFresh() {
    if (freshTimer) return;
    freshTimer = setInterval(() => {
      if (!ctx.product || document.hidden) return;
      const before = ctx.risk && ctx.risk.score;
      computeRisk();
      if (ctx.risk.score !== before || P.isOpen()) {
        P.update('risk', riskHtml(), bindRisk);
        P.setBadge(badge());
      }
    }, 15000);
  }

  function badge() {
    return ctx.risk ? { score: ctx.risk.score, levelKey: ctx.risk.level.key, label: ctx.risk.level.label } : { label: '확인' };
  }

  function productSections() {
    return [
      { id: 'risk', tab: 'summary', title: '지금 결제하면', html: riskHtml(), onMount: bindRisk },
      { id: 'product', tab: 'summary', html: productHtml(), onMount: bindProduct },
      { id: 'specs', tab: 'summary', title: '핵심 정보', html: specsHtml(), onMount: bindSpecs },
      ...(geminiOn() ? [{ id: 'learn', tab: 'summary', title: '상세페이지 요약', icon: 'sparkle', badge: 'Gemini', html: learnHtml(), onMount: bindLearn }] : []),
      { id: 'details', tab: 'summary', title: '상세 정보 정리', html: detailsHtml(), onMount: bindDetails },
      ...(geminiOn() ? [{ id: 'aireviews', tab: 'reviews', title: '리뷰 전체 읽기', icon: 'sparkle', badge: 'Gemini', html: aiReviewsHtml(), onMount: bindAiReviews }] : []),
      { id: 'reviews', tab: 'reviews', title: '좋은 리뷰 vs 나쁜 리뷰', html: reviewsHtml(), onMount: bindCharts },
      { id: 'research', tab: 'reviews', title: '사기 전에 알아보기', html: researchHtml(), onMount: bindResearch },
      ...(geminiOn() ? [{ id: 'aiprice', tab: 'compare', title: '지금 살 때인가요', icon: 'sparkle', badge: 'Gemini', html: aiPriceHtml(), onMount: bindAiPrice }] : []),
      { id: 'market', tab: 'compare', title: '같은 상품, 다른 쇼핑몰', html: marketHtml(), onMount: bindMarket },
      { id: 'trend', tab: 'compare', title: '가격 추세', html: trendHtml(), onMount: bindTrend },
      { id: 'compare', tab: 'compare', title: '비슷한 상품과 비교표', html: compareHtml(), onMount: bindCompare },
      { id: 'ask', tab: 'ask', title: '이 상품에 대해 묻기', html: askHtml(), onMount: bindAsk },
      ...(ctx.state.ai && ctx.state.ai.enabled ? [{ id: 'ai', tab: 'ask', title: `${ctx.state.ai.gemini ? 'Gemini' : 'Claude'} 결제 질문 준비`, html: aiHtml(), onMount: bindAi }] : []),
    ];
  }

  /** 쇼핑몰의 카테고리 경로 (예: 생활용품 › 세탁세제 › 섬유유연제 › 시트섬유유연제) */
  const categoryTrail = (p) => (p.categoryPath || []).map((c) => String(c).trim()).filter((c) => c && !/^(쿠팡\s?홈|홈|home|쇼킹딜홈|전체|네이버\s?쇼핑)$/i.test(c));

  // ---- 쿠팡 로켓와우 회원 여부: 회원이면 와우할인가를 '내 가격'으로 계산 (설정에 기억)
  const wowSetting = () => ((ctx.state.db && ctx.state.db.settings && ctx.state.db.settings.shop) || {}).coupangWow;

  function applyMembership(p) {
    if (!p || p.site !== 'coupang') return;
    if (p.wowPrice && !p.memberPriced && wowSetting() === true) {
      p.regularPrice = p.price;
      p.regularUnitText = p.unitText;
      p.price = p.wowPrice;
      p.unitText = p.wowUnitText || p.unitText;
      if (p.listPrice) p.discountPct = p.wowRate != null && Math.abs(p.wowRate - (1 - p.price / p.listPrice) * 100) <= 2 ? p.wowRate : Math.floor((1 - p.price / p.listPrice) * 100);
      p.memberPriced = true;
    } else if (p.memberPriced && wowSetting() !== true) {
      p.price = p.regularPrice;
      p.unitText = p.regularUnitText;
      if (p.listPrice) p.discountPct = Math.floor((1 - p.price / p.listPrice) * 100);
      p.memberPriced = false;
    }
  }

  async function setWow(v) {
    const value = v === 'reset' ? null : v === '1';
    await U.send('SET_SETTINGS', { settings: { shop: { coupangWow: value } } }).catch(() => {});
    ctx.state.db.settings.shop = { ...(ctx.state.db.settings.shop || {}), coupangWow: value };
    applyMembership(ctx.product);
    computeRisk();
    P.update('product', productHtml(), bindProduct);
    P.update('risk', riskHtml(), bindRisk);
    P.update('specs', specsHtml(), bindSpecs);
    P.setBadge(badge());
  }

  function wowHtml(p) {
    if (p.memberPriced) {
      return `<div class="sg-wow"><b>와우할인가</b>로 계산해요 (로켓와우 회원) <span class="sg-sub">· 일반할인가 ${T.won(p.regularPrice)} (회원이 아니면)</span> <span class="sg-wowq"><button type="button" data-wow="reset">바꾸기</button></span></div>`;
    }
    if (!p.wowPrice) return '';
    const diff = p.price - p.wowPrice;
    const ask = wowSetting() === false
      ? '<span class="sg-sub">· 회원이 아니라고 하셔서 위 가격으로 계산해요</span> <span class="sg-wowq"><button type="button" data-wow="reset">바꾸기</button></span>'
      : '<span class="sg-wowq">로켓와우 회원이세요? <button type="button" data-wow="1">네</button><button type="button" data-wow="0">아니요</button></span>';
    return `<div class="sg-wow">와우할인가 <b>${T.won(p.wowPrice)}</b> <span class="sg-sub">(로켓와우 회원${diff > 0 ? `이면 ${T.won(diff)} 더 싸요` : ' 가격'} · 위의 가격은 회원이 아니어도 내는 일반할인가)</span> ${ask}</div>`;
  }

  function productHtml() {
    const p = ctx.product;
    const cls = ctx.cls;
    const trail = categoryTrail(p);
    // 쿠팡: '와우할인가'(로켓와우 회원 가격)와 일반할인가를 나눠서 보여 주고, 회원 여부를 물어 내 가격을 정함
    const wow = wowHtml(p);
    const wowOnly = p.wowOnly ? '<div class="sg-wow">쿠팡이 보여 주는 <b>와우할인가</b>예요 <span class="sg-sub">로켓와우 회원이 아니면 결제 금액이 다를 수 있어요</span></div>' : '';
    const coupon = p.couponPrice ? `<div class="sg-sub">쿠폰 적용가 ${T.won(p.couponPrice)}</div>` : '';
    return `
      ${trail.length ? `<nav class="sg-path" aria-label="카테고리 경로">${trail.map((c) => `<span>${T.esc(c)}</span>`).join('<i>›</i>')}</nav>` : ''}
      <div class="sg-prod-name">${T.esc(p.name)}</div>
      <div class="sg-price-row"><span class="sg-price">${p.price ? T.won(p.price) : '가격 모름'}</span>${p.discountPct ? `<span class="sg-tag sale">${p.discountPct}%</span>` : ''}${p.listPrice ? `<span class="sg-strike">${T.won(p.listPrice)}</span>` : ''}</div>
      ${p.unitText ? `<div class="sg-sub">${T.esc(p.unitText)}</div>` : ''}
      ${wow}${wowOnly}${coupon}
      <div class="sg-prod-meta" title="소비가드가 알아본 상품 종류"><span>${T.esc(cls.label)}</span><i class="sep"></i><span>${T.esc(cls.group)}</span>${p.rating ? `<i class="sep"></i><span><span class="star">★</span> ${p.rating}${p.reviewCount ? ` (${Number(p.reviewCount).toLocaleString('ko-KR')})` : ''}</span>` : ''}</div>`;
  }

  /** 패널 머리 '더 보기' 메뉴 */
  function panelMenu() {
    return [
      { label: '화면 정보가 이상해요 (진단 파일)', icon: 'alert', attr: 'data-diag', run: saveDiagnostics },
      { label: '소비가드 설정', icon: 'sliders', run: () => U.send('OPEN_OPTIONS', {}).catch(() => {}) },
    ];
  }

  function bindProduct(sec) {
    const b = sec.querySelector('[data-diag]');
    if (b) b.addEventListener('click', saveDiagnostics);
    sec.querySelectorAll('[data-wow]').forEach((w) => w.addEventListener('click', () => setWow(w.dataset.wow)));
  }

  // ---- 진단 정보 (쿠팡·네이버처럼 자동 점검이 막힌 곳의 화면 구조를 사용자가 직접 저장해 보내 주도록) — 개인 정보는 담지 않음
  function saveDiagnostics() {
    const p = ctx.product || {};
    const clean = (s, n) => T.truncate(String(s || '').replace(/https?:\/\/\S+/g, '[주소]').replace(/\s+/g, ' '), n);
    const priceBox = document.querySelector('.price-container, [class*="price-container"], .prod-price, .c_product_price_basic, .b_product_info_price, [class*="price_area"], [class*="ProductPrice"]');
    const data = {
      at: new Date().toISOString(),
      version: chrome.runtime.getManifest().version,
      site: ctx.site && ctx.site.id,
      page: ctx.page,
      url: location.origin + location.pathname,
      product: { name: p.name, price: p.price, listPrice: p.listPrice, wowPrice: p.wowPrice, wowOnly: p.wowOnly, couponPrice: p.couponPrice, unitText: p.unitText, rating: p.rating, reviewCount: p.reviewCount, categoryPath: p.categoryPath, source: p.source },
      priceBox: priceBox ? { cls: clean(priceBox.className, 160), lines: String(priceBox.innerText || '').split('\n').map((l) => clean(l, 90)).filter(Boolean).slice(0, 40), html: clean(priceBox.outerHTML, 6000) } : null,
      jsonLd: [...document.querySelectorAll('script[type="application/ld+json"]')].map((s) => clean(s.textContent, 3000)),
      breadcrumb: [...document.querySelectorAll('#breadcrumb, [class*="breadcrumb"], [class*="category_path"], [class*="location"]')].slice(0, 4).map((e) => clean(e.innerText, 300)),
      tables: [...document.querySelectorAll('table')].slice(0, 20).map((t) => ({ cls: clean(t.className, 80), caption: clean(t.caption && t.caption.textContent, 60), rows: [...t.querySelectorAll('tr')].slice(0, 30).map((r) => clean(r.innerText, 200)) })),
      extracted: { specs: ctx.specs, details: ctx.details, delivery: ctx.delivery },
      detailImages: (() => { try { return S.detailImageReport(); } catch (e) { return String(e && e.message); } })(),
      imageRead: ctx.imgRead ? { status: ctx.imgRead.status, read: ctx.imgRead.read, total: ctx.imgRead.total, source: ctx.imgRead.source, filled: ctx.imgRead.filled } : null,
      signals: p.signals || null,
      dynamics: ctx.dyn ? { level: ctx.dyn.level, drop: ctx.dyn.drop, changes7: ctx.dyn.changes7, changes30: ctx.dyn.changes30, days: ctx.dyn.days } : null,
      reviews: ctx.insight ? { sample: ctx.insight.sampleSize, verdict: ctx.insight.compare && ctx.insight.compare.verdict, dist: ctx.insight.compare && ctx.insight.compare.dist, survey: ctx.insight.surveySummary } : ctx.insightStatus,
      risk: ctx.risk ? { score: ctx.risk.score, level: ctx.risk.level.key, items: ctx.risk.items.filter((i) => i.points).map((i) => `${i.label} ${i.points}`) } : null,
    };
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    a.download = `sobiguard-diagnostics-${data.site}-${Date.now()}.json`;
    document.documentElement.append(a);
    a.click();
    setTimeout(() => {
      URL.revokeObjectURL(a.href);
      a.remove();
    }, 2000);
    U.toast('진단 정보를 파일로 저장했어요 (다운로드 폴더). 개인 정보는 들어 있지 않아요. 이 파일을 보내 주시면 고쳐 드릴게요.', 5000);
  }

  function riskHtml() {
    const r = ctx.risk;
    const hold = ctx.state.db.holds[ctx.product.key];
    const lv = r.level.key;
    const rows = r.items.map((i) => `<tr><td><b>${T.esc(i.label)}</b><br><span class="sg-sub">${T.esc(i.detail)}</span>${i.weight ? `<br><span class="sg-sub">나에게 맞춘 가중치 ×${i.weight} (기본 ${i.base}점)</span>` : ''}</td><td class="${i.points < 0 ? 'neg' : ''}">${i.points > 0 ? '+' : ''}${i.points}</td></tr>`).join('');
    const personal = r.personal
      ? `<p class="sg-sub" style="margin-top:8px">산 물건 만족도 답변 ${r.personal.n}건으로 나에게 맞춘 점수예요${r.personal.regretProb != null ? ` · 비슷한 구매를 후회할 가능성 약 ${r.personal.regretProb}%` : ''}</p>`
      : '';
    const profile = ctx.state.db.profile;
    const ap = profile.aiProfile;
    const who = ap && ap.summary ? ap.summary : profile.traits ? PF.summaryOf(profile.traits, profile.goal) : '';
    const noTraits = !profile.traits ? '<p class="sg-sub" style="margin-top:8px"><button type="button" class="sg-link" data-traits>나에 대해 알려 주면</button> AI가 프로필을 만들어 나에게 맞게 계산해요.</p>' : '';
    return `
      ${U.verdict(r.score, r.level)}
      ${U.receipt(r, { limit: 4 })}
      ${hold && hold > Date.now() ? `<div class="sg-hold">${I('pause')}${Math.ceil((hold - Date.now()) / 60000)}분 동안 결제를 보류해 두었어요</div>` : ''}
      <details class="sg-more"><summary>판단 근거 ${T.esc(r.confidence.level)} · 줄마다 자세히</summary>
        <table class="sg-breakdown">${rows}</table>
        ${r.confidence.missing.length ? `<p class="sg-sub" style="margin-top:8px">더 정확해지려면: ${T.esc(r.confidence.missing.join(', '))}</p>` : ''}
        ${who ? `<p class="sg-sub" style="margin-top:8px">내 프로필: ${T.esc(T.truncate(who, 90))}</p>` : ''}
        ${personal}
        <p class="sg-sub" style="margin-top:8px">결제 버튼을 누르면 이 점수로 한 번 더 확인해요</p>
      </details>${noTraits}`;
  }

  function bindRisk(sec) {
    const b = sec.querySelector('[data-traits]');
    if (b) b.addEventListener('click', () => globalThis.SGOnboarding.open({ startAt: 'traits' }));
  }

  // ---- 핵심 정보 한눈에
  function specsHtml() {
    const p = ctx.product;
    const pi = ctx.priceInfo;
    const ins = ctx.insight;
    const rows = [];
    const unit = SP.unitPrice(p.name, p.price);
    // 단위 가격은 쇼핑몰이 적어 준 것(예: 1개입당 67원)을 먼저, 없으면 상품명으로 계산
    const unitLine = p.unitText ? T.esc(p.unitText) : unit ? `${T.esc(unit.label)} ${T.won(unit.value)}` : '';
    rows.push(['가격', `<b>${p.price ? T.won(p.price) : '모름'}</b>${p.listPrice ? ` <s class="sg-sub">${T.won(p.listPrice)}</s>` : ''}${unitLine ? `<div class="sg-sub">${unitLine}</div>` : ''}`]);
    if (p.memberPriced) rows.push(['일반할인가', `${T.won(p.regularPrice)} <span class="sg-sub">(와우 회원이 아니면)</span>`]);
    else if (p.wowPrice) rows.push(['와우할인가', `${T.won(p.wowPrice)} <span class="sg-sub">(로켓와우 회원)</span>`]);
    if (p.wowOnly) rows.push(['가격 종류', '와우할인가 <span class="sg-sub">(회원이 아니면 다를 수 있어요)</span>']);
    if (p.couponPrice) rows.push(['쿠폰 적용가', T.won(p.couponPrice)]);
    if (pi && pi.cheaper) rows.push(['최저가', `<span class="sg-down">${T.esc(pi.cheaper.mall || PR.siteName(pi.cheaper.site))} ${T.won(pi.cheaper.price)}</span> <span class="sg-sub">(${pi.cheaper.pct}% 쌈)</span>`]);
    else if (pi && pi.offers.length) rows.push(['최저가', `지금 보는 곳이 가장 싸요 <span class="sg-sub">(${pi.offers.length}곳 비교)</span>`]);
    else if (ctx.priceStatus === 'loading') rows.push(['최저가', '<span class="sg-loading">다른 쇼핑몰 찾는 중</span>']);
    if (ctx.delivery) rows.push(['배송', T.esc(ctx.delivery)]);
    if (p.rating) rows.push(['평점', `★${p.rating}${p.reviewCount ? ` <span class="sg-sub">(${Number(p.reviewCount).toLocaleString('ko-KR')}개)</span>` : ''}`]);
    const c = ins && ins.compare;
    if (c && (c.praises.length || c.complaints.length)) {
      rows.push(['리뷰', [c.praises[0] && `칭찬 <b>${T.esc(c.praises[0].label)}</b>`, c.complaints[0] && `불만 <b>${T.esc(c.complaints[0].label)}</b>`].filter(Boolean).join(' · ')]);
    } else if (ins && ins.concerns && ins.concerns[0]) rows.push(['리뷰', `불만 <b>${T.esc(ins.concerns[0].label)}</b>`]);
    const m = ctx.market;
    // 비슷한 상품과 비교한 결과 — 누르면 비교 탭에서 그 상품들을 바로 볼 수 있음
    if (m && m.verdict && m.verdict !== 'unknown') rows.push(['비슷한 상품', `${T.esc(T.truncate(m.message, 70))} <button type="button" class="sg-link" data-goto="compare">상품 보기 ›</button>`]);
    const specs = ctx.specs || [];
    const top = specs.slice(0, 7);
    const kv = (list) => list.map(([k, v]) => `<tr><th>${T.esc(k)}</th><td>${v}</td></tr>`).join('');
    const specKv = (list) => kv(list.map((s) => [s.label, `${T.esc(s.value)}${s.src === 'title' ? ' <span class="sg-sub">(상품명)</span>' : s.via ? ` <span class="sg-sub">(${T.esc(s.via)})</span>` : ''}`]));
    const all = (ctx.details && ctx.details.count) || 0;
    const empty = !specs.length
      ? `<p class="sg-sub" style="margin-top:6px">${ctx.specsStatus === 'loading' ? '상품 상세 정보를 읽는 중…' : '이 화면에서 세부 사양을 아직 찾지 못했어요. 상세 설명을 아래로 내려 보면 다시 읽어 봐요.'}</p>`
      : '';
    return `<table class="sg-kv">${kv(rows)}${top.length ? `<tr class="sep"><th colspan="2">세부사항</th></tr>${specKv(top)}` : ''}</table>
      ${all > top.length ? `<button type="button" class="sg-link" data-details>상세 정보 ${all}개 모두 보기</button>` : ''}${empty}
      <div class="sg-chips" style="margin-top:10px"><button type="button" class="sg-chip" data-goto="compare">${I('columns', { size: 14 })}비슷한 상품 비교</button><button type="button" class="sg-chip" data-goto="reviews">${I('chart', { size: 14 })}리뷰 비교</button><button type="button" class="sg-chip" data-goto="ask">${I('chat', { size: 14 })}AI에게 물어보기</button></div>`;
  }

  function bindSpecs(sec) {
    sec.querySelectorAll('[data-goto]').forEach((b) => b.addEventListener('click', () => P.setTab(b.dataset.goto)));
    const d = sec.querySelector('[data-details]');
    if (d) d.addEventListener('click', () => {
      const box = P.body('details');
      if (!box) return;
      box.querySelectorAll('details').forEach((x) => { x.open = true; });
      box.scrollIntoView({ block: 'start', behavior: 'smooth' });
    });
  }

  // ---- 상세 정보 정리 (쇼핑몰의 상품정보·필수 표기정보·반품/교환·판매자 표를 묶어서, 일일이 찾아 들어가지 않게)
  //  판매자가 '상세페이지 참조'라고만 적은 항목은 다른 표·상품 데이터·상품 설명 글·상품명·브랜드에서 찾아 채우고,
  //  그래도 없는 항목은 한데 묶어 '상세 이미지 보기'(그 위치로 이동)와 'AI로 읽어 오기'(AI가 상세 이미지를 직접 읽음)를 보여 줌
  function detailsHtml() {
    const d = ctx.details;
    if (!d || !d.groups.length) {
      return `<p class="sg-sub">${ctx.specsStatus === 'loading' ? '상세 정보를 읽는 중…' : '이 화면에서 상세 정보 표를 아직 찾지 못했어요. 쇼핑몰의 상세 설명 부분이 그려지면 다시 읽어요.'}</p>`;
    }
    // '내용없음'처럼 판매자가 아예 안 적은 항목은 그 글자 대신 '판매자가 적지 않음'으로 (다른 곳에서도 못 찾은 것)
    //  브랜드·제조자를 '기타'로만 적은 것도 같은 뜻으로 (그 글자는 괄호로 남김)
    const value = (r) => (r.none ? '<span class="sg-sub">해당 없음</span>'
      : r.missing ? '<span class="sg-sub">판매자가 적지 않음</span>'
      : r.generic ? `<span class="sg-sub">판매자가 적지 않음 ('${T.esc(r.value)}')</span>`
      : T.esc(r.value));
    const row = (r) => `<tr><th>${T.esc(r.label)}</th><td>${value(r)}${r.inferred ? `<span class="sg-src${/^(AI|Gemini|웹)/.test(r.inferred) ? ' ai' : ''}">${T.esc(r.inferred)}</span>` : ''}</td></tr>`;
    const left = SP.refLabels(d);
    const groups = d.groups.map((g, i) => {
      const shown = g.rows.filter((r) => !r.ref);
      const refs = g.rows.filter((r) => r.ref);
      const found = shown.filter((r) => r.inferred).length;
      const sub = [`${shown.length}개`, found ? `${found}개는 다른 곳에서 찾음` : '', refs.length ? `${refs.length}개는 이미지에만` : ''].filter(Boolean).join(' · ');
      return `<details class="sg-group"${i === 0 ? ' open' : ''}><summary><b>${T.esc(g.title)}</b> <span class="sg-sub">${sub}</span></summary>${shown.length ? `<table class="sg-kv">${shown.map(row).join('')}</table>` : `<p class="sg-refs">모든 항목이 이미지로만 적혀 있어요. 위의 '상세 이미지 보기'나 'AI로 읽어 오기'를 눌러 보세요.</p>`}</details>`;
    }).join('');
    const filled = d.filled || 0;
    const note = filled
      ? `판매자가 '상세페이지 참조'라고만 적은 항목 중 ${filled}개는 상품명·브랜드·상품 설명 글 등에서 찾아 채웠어요 (회색 꼬리표가 출처).`
      : '쇼핑몰 화면의 표를 그대로 모았어요.';
    return `${left.length || (ctx.imgRead && ctx.imgRead.status !== 'idle') ? imageBoxHtml(left) : ''}${groups}<p class="sg-sub" style="margin-top:6px">${note}</p>`;
  }

  const AI_SRC = { gemini: 'Gemini', local: '내 컴퓨터 AI', claude: 'Claude' };

  function imageBoxHtml(left) {
    const st = ctx.imgRead || { status: 'idle' };
    let status = '';
    if (st.status === 'loading') status = `<p class="sg-loading">AI가 상세 이미지${st.count ? ` ${st.count}장` : ''}을 맨 아래(사양 표가 있는 곳)부터 읽는 중${st.slow ? ' (내 컴퓨터 AI는 1~3분 걸려요)' : ' (최대 1분)'}</p>`;
    else if (st.status === 'error') {
      const got = st.read ? ` <span class="sg-sub">(상세 이미지 ${st.read}장은 받아 뒀어요${st.skipped ? ` · 쇼핑몰이 막은 ${st.skipped}장 제외` : ''})</span>` : '';
      status = `<p class="sg-sub sg-err">${T.esc(st.message)}${got}</p>`;
    }
    else if (st.status === 'perm' || st.status === 'granting') {
      // 판매자가 상세 이미지를 다른 이미지 서버에 올림 → 그 사이트만 한 번 허락받기
      const hosts = (st.hosts || []).map((h) => `<b>${T.esc(h)}</b>`).join(', ');
      status = `<div class="sg-perm"><p>이 상품의 상세 이미지 ${st.blocked || ''}장은 쇼핑몰이 아닌 다른 이미지 서버(${hosts})에 올려져 있어요. 소비가드가 <b>그 이미지만</b> 받아 읽을 수 있게 한 번 허락해 주세요.</p>
        ${st.denied ? '<p class="sg-sub sg-err">아직 허락되지 않았어요. 다시 누르거나, 받을 수 있는 이미지만 읽어 보세요.</p>' : ''}
        ${st.status === 'granting' ? `<p class="sg-loading">새로 열린 창에서 '허락하고 읽기'를 눌러 주세요</p>` : `<div class="btns${st.readable ? '' : ' one'}"><button type="button" class="sg-btn sm" data-grant>허락하고 읽기</button>${st.readable ? '<button type="button" class="sg-btn ghost sm" data-skipgrant>이 사이트 빼고 읽기</button>' : ''}</div>`}</div>`;
    } else if (st.status === 'done') {
      const out = [st.skipped ? `쇼핑몰이 막은 ${st.skipped}장` : '', st.blocked ? `허락 안 한 사이트의 ${st.blocked}장` : ''].filter(Boolean).join('·');
      const scope = st.total && st.total > (st.read || 0) ? `상세 이미지 ${st.total}장 중 ${st.read || 0}장(맨 위 조금 + 아래쪽)` : `상세 이미지 ${st.read || 0}장`;
      status = st.filled
        ? `<p class="sg-sub">${T.esc(AI_SRC[st.source] || 'AI')}가 ${scope}을 읽어 ${st.filled}개 항목을 채웠어요${out ? ` (${out} 빼고)` : ''}. AI가 읽은 값은 틀릴 수 있어요.</p>`
        : `<p class="sg-sub">${T.esc(AI_SRC[st.source] || 'AI')}가 ${scope}을 읽었지만 이 항목들은 없었어요${out ? ` (${out} 빼고)` : ''}. 판매자가 이미지에도 적지 않았을 수 있어요 — '상세 이미지 보기'로 직접 확인해 보세요.</p>`;
    }
    const head = left.length
      ? `<b>판매자가 이미지로만 적은 항목 ${left.length}개</b><span>${left.map((l) => T.esc(l)).join(' · ')}</span>`
      : '<b>이미지로만 적힌 항목을 모두 채웠어요</b>';
    return `<div class="sg-imgbox">
      <div class="h"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"></rect><circle cx="9" cy="10" r="2"></circle><path d="m21 16-5-5-9 9"></path></svg><div>${head}</div></div>
      ${left.length ? (st.status === 'perm' || st.status === 'granting'
        // 허락을 기다리는 동안은 아래 허락 상자가 할 일 — 위에는 '상세 이미지 보기'만
        ? '<div class="btns one"><button type="button" class="sg-btn ghost sm" data-showimg>상세 이미지 보기</button></div>'
        : `<div class="btns"><button type="button" class="sg-btn ghost sm" data-showimg>상세 이미지 보기</button><button type="button" class="sg-btn sm" data-aiimg ${st.status === 'loading' ? 'disabled' : ''}>AI로 읽어 오기</button></div>`) : ''}
      ${status}</div>`;
  }

  function bindDetails(sec) {
    const show = sec.querySelector('[data-showimg]');
    if (show) show.addEventListener('click', scrollToDetailImages);
    const ai = sec.querySelector('[data-aiimg]');
    if (ai) ai.addEventListener('click', () => readDetailImages());
    const grant = sec.querySelector('[data-grant]');
    if (grant) grant.addEventListener('click', askImageGrant);
    const skip = sec.querySelector('[data-skipgrant]');
    if (skip) skip.addEventListener('click', () => readDetailImages({ skipPermission: true }));
  }

  /** 다른 이미지 서버를 허락받는 창을 열고, 허락되면 바로 다시 읽음 */
  async function askImageGrant() {
    const st = ctx.imgRead;
    if (!st || st.status !== 'perm') return;
    ctx.imgRead = { ...st, status: 'granting', denied: false };
    P.update('details', detailsHtml(), bindDetails);
    const g = await U.send('OPEN_GRANT', { origins: st.origins }).catch(() => null);
    if (g && g.granted === false) {
      ctx.imgRead = { ...st, status: 'perm', denied: true };
      P.update('details', detailsHtml(), bindDetails);
      return;
    }
    // 허락됨 (또는 백그라운드가 잠깐 꺼져 답을 못 받음 → 다시 읽으면서 허락됐는지 다시 확인)
    ctx.imgRead = { status: 'idle' };
    readDetailImages();
  }

  /** 쇼핑몰 화면을 상세 이미지가 있는 곳으로 내리고 잠깐 테두리로 표시 */
  function scrollToDetailImages() {
    const imgs = S.detailImages();
    const first = imgs[0];
    // 상세 설명이 작은 창(iframe) 안에 있으면 그 창까지 내린 뒤 이미지 표시
    const target = (first && first.el) || S.detailRoots()[0];
    if (!target) {
      U.toast('상세 이미지를 찾지 못했어요. 상품 화면을 상세 설명까지 내려 보세요.', 3500);
      return;
    }
    (first && first.frame ? first.frame : target).scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (first && first.frame) setTimeout(() => target.scrollIntoView({ behavior: 'smooth', block: 'start' }), 600);
    const prev = [target.style.outline, target.style.outlineOffset];
    target.style.outline = '3px solid #4F46E5';
    target.style.outlineOffset = '4px';
    setTimeout(() => {
      [target.style.outline, target.style.outlineOffset] = prev;
    }, 2400);
  }

  /** AI가 상세 이미지를 읽어 '이미지로만 적힌 항목'을 채움 (버튼을 눌렀을 때만 — 시간과 사용료가 들 수 있어서) */
  async function readDetailImages(opts = {}) {
    const p = ctx.product;
    if (!p || (ctx.imgRead && (ctx.imgRead.status === 'loading' || ctx.imgRead.status === 'granting'))) return;
    const fields = SP.refLabels(ctx.details);
    const imgs = S.detailImages();
    if (!imgs.length) {
      ctx.imgRead = { status: 'error', message: '상세 이미지를 찾지 못했어요. 쇼핑몰 화면을 상세 설명까지 내려 이미지가 보이게 한 뒤 다시 눌러 주세요.' };
      P.update('details', detailsHtml(), bindDetails);
      return;
    }
    ctx.imgRead = { status: 'loading', count: imgs.length, slow: !!(ctx.aiInfo && ctx.aiInfo.active === 'local') };
    P.update('details', detailsHtml(), bindDetails);
    const r = await U.send('READ_DETAIL_IMAGES', { key: p.key, name: p.name, fields, urls: imgs.map((i) => i.src), skipPermission: !!opts.skipPermission }).catch((e) => ({ ok: false, error: e.message }));
    if (r && r.ok) {
      ctx.imgFacts = r.items || [];
      const filled = SP.applyImageFacts(ctx.details, ctx.imgFacts);
      ctx.imgRead = { status: 'done', filled, source: r.source, read: r.read, total: r.total || imgs.length, skipped: r.skipped, blocked: r.blocked || 0 };
      refreshKeySpecs();
    } else if (r && r.needPermission) {
      ctx.imgRead = { status: 'perm', origins: r.origins, hosts: r.hosts, blocked: r.blocked, readable: r.readable };
    } else ctx.imgRead = { status: 'error', message: (r && r.error) || 'AI가 이미지를 읽지 못했어요.', read: (r && r.read) || 0, skipped: (r && r.skipped) || 0 };
    P.update('details', detailsHtml(), bindDetails);
    P.update('specs', specsHtml(), bindSpecs);
  }

  /** 정리한 상세 정보로 '핵심 정보 한눈에'의 세부사항을 다시 고름 */
  function refreshKeySpecs(pairs = []) {
    const key = SP.keyRows(ctx.details);
    ctx.specs = SP.mergeSpecs(key.length ? key : pairs, ctx.product.name, 14);
  }

  let specRescans = 0;
  async function loadSpecs(retry = false) {
    const site = ctx.site;
    ctx.specsStatus = 'loading';
    let sp = null;
    try {
      sp = site.extractSpecs ? await site.extractSpecs(ctx.product) : S.genericSpecs();
    } catch {
      sp = null;
    }
    ctx.details = SP.organize((sp && sp.sections) || []);
    const ld = S.productFromLd() || {};
    SP.fillRefs(ctx.details, SP.factsFrom({ name: ctx.product.name, brand: ctx.product.brand || ld.brand, ldFacts: ld.facts || [], text: S.detailText(), sections: (sp && sp.sections) || [] }));
    if (ctx.imgFacts) SP.applyImageFacts(ctx.details, ctx.imgFacts);
    // Gemini가 상세페이지를 읽고 정리한 값 (상세 정보를 다시 읽어도 다시 채움)
    if (ctx.learn && ctx.learn.data) applyLearnFacts();
    const key = SP.keyRows(ctx.details);
    ctx.specs = SP.mergeSpecs(key.length ? key : (sp && sp.pairs) || [], ctx.product.name, 14);
    ctx.delivery = (sp && sp.delivery) || ctx.delivery;
    ctx.specsStatus = 'done';
    P.update('specs', specsHtml(), bindSpecs);
    P.update('details', detailsHtml(), bindDetails);
    P.update('compare', compareHtml(), bindCompare);
    // 실제 쇼핑몰은 상세 정보 표를 늦게 그리는 경우가 많아 한 번 더 읽어 봄 (화면을 내려서 표가 새로 생겨도 다시 읽음 — watchChanges)
    if (!retry && site.id !== 'moa' && ctx.specs.filter((s) => s.src !== 'title').length < 3) setTimeout(() => loadSpecs(true), 3500);
    scheduleLearn();
  }

  /** 상세 설명이 늦게 그려져 표가 새로 생기면 다시 읽기 (최대 6번) */
  let lastTableCount = 0;
  function rescanSpecsIfNeeded() {
    const n = document.querySelectorAll('table').length;
    if (n > lastTableCount && specRescans < 6 && ctx.product && ctx.site.id !== 'moa') {
      lastTableCount = n;
      specRescans += 1;
      loadSpecs(true);
    }
  }

  // ---- 리뷰: 좋은 리뷰 vs 나쁜 리뷰
  function reviewCard(kind, title, q) {
    const stars = '★'.repeat(Math.max(0, Math.min(5, Math.round(q.rating || 0))));
    return `<div class="sg-rv ${kind}"><div class="h"><b>${title}</b><span class="stars">${stars}</span></div><div class="q">"${T.esc(q.text)}"</div>${q.points && q.points.length ? `<div class="p">${q.points.map((x) => `<span class="sg-tag ${kind === 'good' ? 'ok' : ''}">${T.esc(x)}</span>`).join('')}</div>` : ''}</div>`;
  }

  function reviewsHtml() {
    if (ctx.insightStatus === 'loading' || ctx.insightStatus === 'idle') return '<p class="sg-loading">리뷰를 살펴보는 중…</p>';
    const ins = ctx.insight;
    if (!ins || !ins.sampleSize) {
      const count = Number(ctx.product.reviewCount) || 0;
      let why;
      if (ctx.insightError === 'failed') why = '쇼핑몰에서 리뷰를 지금은 읽지 못했어요. 잠시 뒤 상품을 다시 열면 다시 시도해요.';
      else if (ctx.site.id === 'naver') why = '상품 화면에서 리뷰 목록을 펼치면 그 리뷰로 좋은 점·나쁜 점을 비교해 드려요.';
      else if (ins || count < 5) why = count ? `리뷰가 ${count}개뿐이라 비교하기 어려워요.` : '아직 리뷰가 없어요.';
      else why = '이 쇼핑몰에서는 리뷰를 자동으로 읽지 못해요.';
      return `<p class="sg-sub">${T.esc(why)} 아래 '사기 전에 알아보기'에서 다른 사람들의 후기를 찾아볼 수 있어요.</p>`;
    }
    const c = ins.compare;
    const out = [];
    if (c) {
      out.push(`<p class="sg-verdict">${T.esc(c.verdict)}</p>`);
      if (c.best || c.worst) out.push(`<div class="sg-vs">${c.best ? reviewCard('good', '가장 좋은 리뷰', c.best) : ''}${c.worst ? reviewCard('bad', '가장 나쁜 리뷰', c.worst) : ''}</div>`);
      if (c.versus.length) {
        const maxN = Math.max(...c.versus.map((v) => Math.max(v.good, v.bad)), 1);
        const bar = (n, kind) => `<span class="sg-vbar ${kind}" style="width:${Math.round((n / maxN) * 56)}px"></span>${n}`;
        out.push(`<h4 class="sg-mini">항목별로 보면</h4><table class="sg-versus"><thead><tr><th></th><th>좋다</th><th>아쉽다</th></tr></thead><tbody>${c.versus.map((v) => `<tr><td>${T.esc(v.label)}</td><td>${bar(v.good, 'good')}</td><td>${bar(v.bad, 'bad')}</td></tr>`).join('')}</tbody></table>`);
      }
      // 쇼핑몰 리뷰의 설문 답(예: 향 만족도 '아주 만족해요' 66%) — 구매자들이 직접 고른 답이라 문장 분석보다 정확
      const survey = (ins.surveySummary || []).slice(0, 3);
      if (survey.length) {
        out.push(`<h4 class="sg-mini">구매자 설문 (리뷰에 직접 고른 답)</h4><div class="sg-survey">${survey.map((s) => `<div><div class="q">${T.esc(s.question)} <span class="sg-sub">${s.total}명</span></div>${C.hbars(s.answers.slice(0, 3).map((a) => ({ label: a.answer, value: a.share, mark: !a.negative && a === s.answers[0], tip: `${s.question} · ${a.answer}: ${a.share}%` })), { fmt: 'pct', max: 100, label: `${s.question} 설문` })}</div>`).join('')}</div>`);
      }
      const total = Object.values(c.dist).reduce((s, n) => s + n, 0);
      if (total) {
        const pct = (r) => Math.round(((c.dist[r] || 0) / total) * 100);
        out.push('<h4 class="sg-mini">별점 분포</h4>');
        out.push(C.hbars([5, 4, 3, 2, 1].map((r) => ({ label: `${r}점`, value: pct(r), tip: `${r}점: ${(c.dist[r] || 0).toLocaleString('ko-KR')}개 (${pct(r)}%)` })), { fmt: 'pct', max: 100, label: '별점 분포' }));
        const all = Number(ctx.product.reviewCount) || 0;
        out.push(`<p class="sg-sub">${c.distFrom === 'site' ? `전체 리뷰 ${total.toLocaleString('ko-KR')}개 기준` : `가져온 리뷰 ${total}개 기준${all > total ? ` (전체 ${all.toLocaleString('ko-KR')}개 중 일부 — 쇼핑몰이 보여 주는 순서대로 가져왔어요)` : ''}`}</p>`);
      }
    }
    const concerns = ins.concerns.map((x) => `<li><b>${T.esc(x.label)}</b>${T.esc(x.detail)}${x.example ? `<div class="sg-quote">"${T.esc(x.example)}"</div>` : ''}</li>`).join('');
    if (concerns) out.push(`<h4 class="sg-mini">자주 나온 불만</h4><ul class="sg-list">${concerns}</ul>`);
    else if (!c) out.push(`<p class="sg-sub">${T.esc(ins.summary)}</p>`);
    out.push(`<p class="sg-sub" style="margin-top:6px">리뷰 ${ins.sampleSize}개 분석${ins.lowShare != null ? ` · 1~2점 비율 ${Math.round(ins.lowShare * 100)}%` : ''}</p>`);
    return out.join('');
  }

  function bindCharts(sec) {
    C.bind(sec);
  }

  // ---- 같은 상품, 다른 쇼핑몰
  function marketHtml() {
    const site = ctx.site;
    const p = ctx.product;
    const pi = ctx.priceInfo;
    const out = [];
    if (ctx.priceStatus === 'loading') out.push('<p class="sg-loading">다른 쇼핑몰에서 같은 상품을 찾는 중…</p>');
    else if (pi) {
      if (pi.cheaper) out.push(`<div class="sg-price-alert">${I('tag')}<span><b>${T.esc(pi.cheaper.mall || PR.siteName(pi.cheaper.site))}</b>에서 같은 상품이 <b>${T.won(pi.cheaper.diff)}</b> (${pi.cheaper.pct}%) 더 싸요</span></div>`);
      else if (pi.offers.length) out.push(`<p class="sg-good-note">${I('check-circle')}찾아본 다른 쇼핑몰 ${pi.offers.length}곳보다 싸거나 같아요</p>`);
      if (pi.offers.length) {
        const bars = [{ label: `지금 (${PR.siteName(p.site)})`, value: p.price, mark: true, tip: `지금 보는 곳: ${T.won(p.price)}` }, ...pi.offers.slice(0, 4).map((o) => ({ label: T.truncate(o.mall || PR.siteName(o.site), 9), value: o.price, tip: `${o.mall || PR.siteName(o.site)}: ${T.won(o.price)} · ${T.truncate(o.name, 30)}` }))].sort((a, b) => a.value - b.value);
        out.push(C.hbars(bars, { fmt: 'won', label: '쇼핑몰별 같은 상품 가격' }));
      }
      const rows = pi.offers.slice(0, 4).map((o) => {
        const diff = o.price - p.price;
        const diffText = diff === 0 ? '같음' : `${diff < 0 ? '-' : '+'}${T.won(Math.abs(diff))}`;
        return `<li><a class="sg-alt" data-link href="${T.esc(o.url || '#')}"><span class="t"><span class="sg-site">${T.esc(o.mall || PR.siteName(o.site))}</span>${T.esc(T.truncate(o.name, 38))}<span>${o.match >= 0.9 ? '모델명 일치' : '이름이 비슷한 상품'}</span></span><span class="p">${T.won(o.price)}<small class="${diff < 0 ? 'down' : 'up'}">${diffText}</small></span></a></li>`;
      }).join('');
      out.push(rows ? `<ul class="sg-list sg-offers">${rows}</ul>` : '<p class="sg-sub">다른 쇼핑몰에서 같은 상품을 찾지 못했어요.</p>');
    }
    if (ctx.state.ai && ctx.state.ai.enabled && site.id !== 'moa') out.push(aiPricesHtml());

    const q = PR.cleanName(p.name, 5);
    const others = ['coupang', 'naver', '11st'].filter((s) => s !== site.id);
    const chips = site.id === 'moa' ? [] : others.map((s) => `<a class="sg-chip" data-link href="${T.esc(M.siteSearchUrl(s, q, true))}">${I('search', { size: 14 })}${T.esc(PR.siteName(s))}에서 찾기</a>`);
    if (chips.length) out.push(`<div class="sg-chips" style="margin-top:8px">${chips.join('')}</div>`);
    const src = (ctx.priceLookup && ctx.priceLookup.sources) || {};
    if (ctx.priceStatus === 'done' && site.id !== 'moa') {
      const s11 = site.id === '11st' ? null : src['11st'] === 'error' ? '11번가(지금은 실패)' : src['11st'] === 'paused' ? '11번가(잠시 쉼)' : `11번가 ${src['11st'] || 0}개`;
      const sNaver = ctx.state.naverApi && ctx.state.naverApi.enabled ? `네이버 쇼핑 ${src.naver === 'error' ? '(실패)' : `${src.naver || 0}개`}` : null;
      out.push(`<p class="sg-sub" style="margin-top:6px">찾아본 곳: ${[s11, sNaver, `내가 본 검색 결과 ${src.seen || 0}개`].filter(Boolean).join(' · ')}</p>`);
      if (!sNaver) out.push('<p class="sg-sub">설정에서 네이버 쇼핑 키를 넣으면 G마켓·SSG·롯데ON 등 더 많은 쇼핑몰과 비교해요. 쿠팡 가격은 쿠팡에서 검색해 본 결과로 비교해요.</p>');
    }
    return out.join('');
  }

  // ---- 가격 추세 (주식 그래프처럼: 하루 한 칸 일봉, 전 기록 대비 ▲▼, 기간 선택)
  function historyPoints() {
    const own = (ctx.priceLookup && ctx.priceLookup.history && ctx.priceLookup.history.points) || [];
    const fromSite = ctx.site.priceHistory ? ctx.site.priceHistory(ctx.product) : [];
    return [...fromSite, ...own].filter((x) => x && x.p > 0).sort((a, b) => a.t - b.t);
  }

  const localDay = (t) => new Date(t - new Date(t).getTimezoneOffset() * 60000).toISOString().slice(0, 10);

  /** 가격 기록 → 일봉. 하루의 시작 가격은 전날 마지막 가격(가격은 밤사이 그대로 이어지므로), 지금 화면 가격을 오늘 칸에 반영 */
  function dailyCandles() {
    const byDay = new Map();
    for (const x of historyPoints()) {
      const d = x.d || localDay(x.t);
      const cur = byDay.get(d);
      const o = x.o ?? x.p;
      const hi = x.h ?? x.p;
      const lo = x.l ?? x.p;
      if (!cur) byDay.set(d, { d, t: x.t, o, h: hi, l: lo, c: x.p });
      else {
        cur.h = Math.max(cur.h, hi);
        cur.l = Math.min(cur.l, lo);
        if (x.t >= cur.t) {
          cur.c = x.p;
          cur.t = x.t;
        }
      }
    }
    const now = ctx.product && ctx.product.price;
    if (now) {
      const d = localDay(Date.now());
      const cur = byDay.get(d);
      if (cur) {
        cur.c = now;
        cur.h = Math.max(cur.h, now);
        cur.l = Math.min(cur.l, now);
      } else byDay.set(d, { d, t: Date.now(), o: now, h: now, l: now, c: now });
    }
    const days = [...byDay.values()].sort((a, b) => a.t - b.t).map((x) => ({ ...x, t: new Date(`${x.d}T12:00:00`).getTime() }));
    for (let i = 1; i < days.length; i += 1) {
      days[i].o = days[i - 1].c;
      days[i].h = Math.max(days[i].h, days[i].o);
      days[i].l = Math.min(days[i].l, days[i].o);
    }
    return days;
  }

  const PERIODS = [{ id: 7, label: '1주' }, { id: 30, label: '1개월' }, { id: 90, label: '3개월' }, { id: 0, label: '전체' }];
  const chg = (diff, base) => (diff ? `<span class="sg-chg ${diff > 0 ? 'up' : 'down'}">${diff > 0 ? '▲' : '▼'} ${T.won(Math.abs(diff))} (${diff > 0 ? '+' : '-'}${Math.abs((diff / base) * 100).toFixed(1)}%)</span>` : '<span class="sg-chg flat">변동 없음</span>');

  function trendHtml() {
    const p = ctx.product;
    const all = dailyCandles();
    const now = p.price || (all.length ? all[all.length - 1].c : null);
    if (!now) return '<p class="sg-sub">가격을 읽지 못해 기록하지 못했어요.</p>';
    const auto = all.length && all[all.length - 1].t - all[0].t > 31 * T.DAY ? 30 : 0;
    const period = ctx.trendPeriod ?? auto;
    let days = period ? all.filter((x) => x.t >= Date.now() - period * T.DAY) : all;
    if (days.length < 2 && all.length >= 2) days = all.slice(-2);
    const prev = all.length >= 2 ? all[all.length - 2] : null;
    const head = `<div class="sg-stock-head"><span class="now">${T.won(now)}</span>${prev ? chg(now - prev.c, prev.c) : '<span class="sg-chg flat">오늘 처음 기록</span>'}
      <div class="sg-sub">${prev ? `전 기록 ${T.esc(C.dayLabel(prev.t))}보다` : '이 상품의 가격 기록을 시작했어요'}</div></div>`;
    if (all.length < 2) {
      const how = ctx.site.id === '11st'
        ? '내일부터 하루 한 칸씩 주식 그래프처럼 그려져요. 이 상품을 다시 열지 않아도 소비가드가 하루 한 번 11번가 가격을 확인해 기록해요.'
        : ctx.site.id === 'moa' ? '다른 날 다시 보면 그날 가격이 한 칸씩 쌓여요.'
          : `내일부터 하루 한 칸씩 주식 그래프처럼 그려져요. ${PR.siteName(ctx.site.id)}은 자동 확인을 막아서, 이 상품을 다시 보거나 검색 결과에서 볼 때 그날 가격이 기록돼요.`;
      return `${head}<p class="sg-sub" style="margin-top:6px">가격 기록 1일째 · ${T.esc(how)}</p>${trendNotes()}${dynHtml()}`;
    }
    const cs = days.map((x) => x.c);
    const lo = Math.min(...days.map((x) => x.l));
    const hi = Math.max(...days.map((x) => x.h));
    const avg = Math.round(cs.reduce((s, v) => s + v, 0) / cs.length);
    const lowDay = days.find((x) => x.l === lo);
    const highDay = days.find((x) => x.h === hi);
    const pi = ctx.priceInfo;
    const best = pi && pi.offers.length ? Math.min(...pi.offers.map((o) => o.price)) : null;
    const ref = best && best > lo * 0.5 && best < hi * 1.5 ? { v: best, label: `다른 쇼핑몰 최저 ${T.shortWon(best)}` } : null;
    const tabs = `<div class="sg-seg" role="group" aria-label="기간">${PERIODS.map((x) => `<button type="button" data-period="${x.id}" aria-pressed="${x.id === period}">${x.label}</button>`).join('')}</div>`;
    const spanDays = Math.max(1, Math.round((days[days.length - 1].t - days[0].t) / T.DAY));
    const chart = C.stock({ days, ref, avg: hi > lo ? avg : null, label: `이 상품 가격 기록 (${spanDays}일)` });
    const first = days[0];
    const stat = (k, v, sub = '') => `<div><span>${k}</span><b>${v}</b>${sub ? `<small>${sub}</small>` : ''}</div>`;
    const stats = `<div class="sg-stats">${stat('최고', T.won(hi), T.esc(C.dayLabel(highDay.t)))}${stat('최저', T.won(lo), T.esc(C.dayLabel(lowDay.t)))}${stat('평균', T.won(avg))}${stat('기록', `${days.length}일`, `${spanDays + 1}일 중`)}</div>`;
    const pos = now <= lo ? '지금이 기록 중 가장 싼 때예요' : now >= hi && hi > lo ? '지금이 기록 중 가장 비싼 때예요' : hi > lo ? `가장 쌀 때보다 ${Math.round((now / lo - 1) * 100)}% 비싸요` : '기록하는 동안 가격이 그대로예요';
    return `${head}${tabs}${chart}${stats}
      <p class="sg-sub" style="margin-top:6px">${T.esc(PERIODS.find((x) => x.id === period).label)} 동안 ${chg(now - first.o, first.o)} · <b>${pos}</b></p>
      <p class="sg-sub">빨강▲ 오른 날 · 파랑▼ 내린 날 · 회색 그대로 · 점선은 기록이 없는 날이에요. 그래프에 마우스를 올리면 그날 가격이 보여요.</p>${trendNotes()}${dynHtml()}`;
  }

  function trendNotes() {
    const pi = ctx.priceInfo;
    return ((pi && pi.notes) || []).filter((n) => !/쇼핑몰/.test(n) && !/가장 (비싼|싼|저렴한)/.test(n)).map((n) => `<p class="sg-sub">· ${T.esc(n)}</p>`).join('');
  }

  // ---- 다이나믹 프라이싱: 가격이 얼마나 자주 바뀌는지 + 경쟁사 가격·재고·판매량 → 기다리면 내릴 가능성
  //  (쿠팡은 경쟁사 가격·재고·판매량에 따라 가격을 자주 바꾸는 것으로 알려져 있음 — 사용자 요청 2026-11-08)
  const DYN_LEVEL = { high: ['변동 잦음', 'caution'], mid: ['가끔 바뀜', 'info'], low: ['거의 그대로', 'safe'], unknown: ['기록 중', 'info'] };
  const DROP = { high: ['높음', 'caution'], mid: ['보통', 'info'], low: ['낮음', 'safe'], unknown: ['아직 모름', 'info'] };
  const TONE_MARK = { down: [I('trend-down', { size: 13 }), '내릴 신호'], up: [I('trend-up', { size: 13 }), '안 내리거나 오를 신호'], flat: [I('minus', { size: 13 }), '참고'] };
  const hhmm = (t) => { const d = new Date(t); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

  function dynInfo() {
    const p = ctx.product;
    const h = (ctx.priceLookup && ctx.priceLookup.history) || {};
    const pi = ctx.priceInfo || {};
    ctx.dyn = PR.dynamics({ price: p.price, points: historyPoints(), events: h.ev || [], offers: pi.offers || [], signals: p.signals || null, reviews: h.rv || [], site: p.site });
    return ctx.dyn;
  }

  function dynHtml() {
    const p = ctx.product;
    if (!p || !p.price || ctx.priceStatus === 'loading') return '';
    const d = dynInfo();
    const [lvLabel, lvTone] = DYN_LEVEL[d.level] || DYN_LEVEL.unknown;
    const [dropLabel, dropTone] = DROP[d.drop] || DROP.unknown;
    const counts = d.level === 'unknown' ? '' : `최근 7일 ${d.changes7}번 · 30일 ${d.changes30}번 바뀜${d.swing ? ` · 폭 ${d.swing}%` : ''}`;
    const facts = d.factors.map((f) => `<li class="${f.tone}"><span class="mk" role="img" aria-label="${TONE_MARK[f.tone][1]}">${TONE_MARK[f.tone][0]}</span><span>${T.esc(f.text)}</span></li>`).join('');
    const range = d.lo && d.hi > d.lo ? C.range({ lo: d.lo, hi: d.hi, now: p.price, target: d.target, label: '이 상품에 기록된 가격 범위와 지금 위치' }) : '';
    const why = d.coupang ? '<p class="sg-sub">쿠팡은 경쟁사 가격·재고·판매량에 따라 가격을 자주 바꾸는 것으로 알려져 있어요(다이나믹 프라이싱). 그래서 "지금 아니면 이 가격은 없다"는 느낌은 대개 사실이 아니에요.</p>' : '';
    const J = ctx.aiPriceJ || {};
    const ai = J.status === 'done' && J.data && J.data.drop_chance && J.data.drop_chance !== 'unknown'
      ? `<p class="sg-sub" style="display:flex;gap:6px;align-items:center">${I('sparkle', { size: 14 })}<span>Gemini 판단: 기다리면 내릴 가능성 <b>${DROP[J.data.drop_chance][0]}</b>${J.data.pattern ? ` — ${T.esc(J.data.pattern)}` : ''}</span></p>` : '';
    const log = d.events.length
      ? `<details class="sg-dyn-log"><summary>가격이 바뀐 기록 (최근 ${d.events.length}번)</summary><ul>${d.events.map((e) => `<li><span>${T.esc(C.dayLabel(e.t))} ${hhmm(e.t)}</span> ${T.won(e.f)} → <b>${T.won(e.p)}</b> ${chg(e.p - e.f, e.f)}</li>`).join('')}</ul></details>` : '';
    const how = d.coupang ? '쿠팡은 자동 확인을 막아서, 이 상품을 보거나 쿠팡 검색 결과에서 볼 때마다 가격을 기록해요. 자주 볼수록 정확해져요.'
      : ctx.site.id === '11st' ? '이 상품을 볼 때와, 소비가드가 하루 한 번 11번가 가격을 확인할 때 기록해요.'
        : '이 상품을 보거나 검색 결과에서 볼 때 가격을 기록해요.';
    return `<div class="sg-dyn" data-dyn="${d.level}">
      <div class="sg-dyn-h"><b>${I('cycle')}가격 변동 패턴</b><span class="sg-pill ${lvTone}">${lvLabel}</span>${counts ? `<span class="sg-sub">${counts}</span>` : ''}</div>
      ${why}
      <div class="sg-dyn-odds">기다리면 내릴 가능성 <span class="sg-pill ${dropTone}" data-drop="${d.drop}">${dropLabel}</span></div>
      ${facts ? `<ul class="sg-dyn-f">${facts}</ul>` : '<p class="sg-sub">아직 판단할 신호가 적어요. 다른 쇼핑몰 가격이나 가격 기록이 쌓이면 알려 드려요.</p>'}
      ${range}
      ${d.drop !== 'unknown' ? `<p class="sg-note">${T.esc(d.advice)}</p>` : ''}
      ${ai}${log}
      <p class="sg-sub">${how}</p></div>`;
  }

  function bindTrend(sec) {
    C.bind(sec);
    sec.querySelectorAll('[data-period]').forEach((b) => b.addEventListener('click', () => {
      ctx.trendPeriod = Number(b.dataset.period);
      P.update('trend', trendHtml(), bindTrend);
    }));
  }

  // ---- 비슷한 상품 비교표 (직접 찾아서 넣기)
  const shortItem = (i) => ({ key: i.key, site: i.site, mall: i.mall || PR.siteName(i.site), name: i.name, price: i.price, rating: i.rating ?? null, reviewCount: i.reviewCount ?? null, url: i.url || null, specs: i.specs || [], delivery: i.delivery || null });

  function compareItems() {
    const p = ctx.product;
    return [{ ...shortItem(p), specs: ctx.specs, delivery: ctx.delivery }, ...ctx.cmp.picks];
  }

  function compareHtml() {
    const cmp = ctx.cmp;
    const items = compareItems();
    const t = SP.compareTable(items);
    const head = items.map((i, k) => `<th>${k === 0 ? '<span class="sg-now">지금 상품</span>' : `<button type="button" class="sg-unpick" data-unpick="${k - 1}" aria-label="비교에서 빼기" title="비교에서 빼기">${I('x', { size: 12 })}</button>`}<a data-link href="${T.esc(i.url || '#')}">${T.esc(T.truncate(i.name, 24))}</a><span class="sg-sub">${T.esc(i.mall || '')}</span></th>`).join('');
    const body = t.rows.map((r) => `<tr><th>${T.esc(r.label)}</th>${r.cells.map((c) => `<td class="${c.best ? 'best' : ''}">${T.esc(c.text)}</td>`).join('')}</tr>`).join('');
    const table = items.length > 1
      ? `<div class="sg-cmp-wrap"><table class="sg-cmp"><thead><tr><th></th>${head}</tr></thead><tbody>${body}</tbody></table></div><p class="sg-sub">초록색 칸이 그 항목에서 가장 좋은 값이에요.${t.basis ? ` 단위 가격은 ${T.esc(t.basis.label)} 가격이라 양이 달라도 비교할 수 있어요.` : ''}</p>`
      : '<p class="sg-sub">아래에서 비교할 상품을 찾아 <b>+ 비교</b>를 눌러 주세요. 최대 3개까지 나란히 비교해요.</p>';
    const shown = (cmp.results || []).filter((r) => !cmp.picks.some((x) => x.key === r.key)).slice(0, 8);
    cmp.shown = shown;
    let list = '';
    if (cmp.status === 'loading') list = '<p class="sg-loading">상품을 찾는 중…</p>';
    else if (shown.length) {
      list = `<ul class="sg-list sg-found">${shown.map((r, i) => `<li><span class="t"><a data-link href="${T.esc(r.url || '#')}">${T.esc(T.truncate(r.name, 42))}</a><span class="sg-sub">${r.same ? '<b>같은 상품</b> · ' : ''}${T.won(r.price)}${r.rating ? ` · ★${r.rating}` : ''}${r.reviewCount ? ` (${Number(r.reviewCount).toLocaleString('ko-KR')})` : ''} · ${T.esc(r.mall || PR.siteName(r.site))}</span></span><button type="button" class="sg-btn ghost sm" data-pick="${i}" ${cmp.picks.length >= 3 ? 'disabled' : ''}>+ 비교</button></li>`).join('')}</ul>`;
    } else if (cmp.status === 'done') list = `<p class="sg-sub">${(cmp.results || []).length ? '찾은 상품을 모두 비교표에 넣었어요. 다른 검색어로 더 찾아볼 수 있어요.' : '찾은 상품이 없어요. 다른 검색어로 찾아보세요.'}</p>`;
    const src = cmp.sources && ctx.site.id !== 'moa'
      ? `<p class="sg-sub">찾아본 곳: ${[cmp.sources['11st'] != null ? `11번가 ${typeof cmp.sources['11st'] === 'number' ? `${cmp.sources['11st']}개` : '(실패)'}` : null, cmp.sources.naver != null ? `네이버 쇼핑 ${typeof cmp.sources.naver === 'number' ? `${cmp.sources.naver}개` : '(실패)'}` : null, `내가 본 검색 결과 ${cmp.sources.seen || 0}개`].filter(Boolean).join(' · ')}</p>`
      : '';
    return `${table}
      ${items.length > 1 ? `<button type="button" class="sg-btn ghost block" data-askcmp style="margin-top:8px">${I('chat')}AI에게 이 비교표 물어보기</button>` : ''}
      ${researchedHtml()}
      <h4 class="sg-mini">직접 찾아서 넣기</h4>
      <form class="sg-find" data-find><input class="sg-input" name="q" value="${T.esc(cmp.query)}" maxlength="60" placeholder="비교할 상품 검색 (예: 노이즈캔슬링 헤드폰)" aria-label="비교할 상품 검색" autocomplete="off"><button type="submit" class="sg-btn sm">찾기</button></form>
      ${list}${src}`;
  }

  /** 소비가드가 조사한 비슷한 상품 — '비슷한 상품 N개 중 싼 편이에요' 판단에 쓴 바로 그 상품들 (싼 순) */
  function researchedItems() {
    const m = ctx.market;
    const p = ctx.product;
    if (!m) return [];
    const base = (m.items && m.items.length ? m.items : m.pool || []).filter((i) => i.key !== p.key && i.price > 0 && i.name);
    const unit = m.byUnit ? unitOption() : null;
    const key = (i) => (unit ? i.unit ?? Infinity : i.price);
    return base.map((i) => ({ ...i, same: PR.sameProductScore(p.name, i.name) >= 0.9, unit: unit ? unit.of(i) : null })).sort((a, b) => key(a) - key(b) || a.price - b.price);
  }

  function researchedHtml() {
    const cmp = ctx.cmp;
    const m = ctx.market;
    const p = ctx.product;
    const found = researchedItems();
    if (!found.length) return '';
    const free = found.filter((r) => !cmp.picks.some((x) => x.key === r.key));
    cmp.poolShown = free.slice(0, cmp.poolAll ? 30 : 6);
    // 양이 제각각인 소모품은 '10매당' 같은 단위 가격 순서로 (m.byUnit)
    const byUnit = !!m.byUnit && m.myUnit > 0;
    const mine = byUnit ? m.myUnit : p.price;
    const val = (r) => (byUnit ? r.unit : r.price);
    const ranked = found.filter((r) => val(r) > 0);
    const rank = mine ? ranked.filter((r) => val(r) < mine).length + 1 : null;
    const diff = (r) => {
      if (!mine || !(val(r) > 0)) return '';
      const d = val(r) - mine;
      return d ? ` <small class="${d < 0 ? 'sg-down' : 'sg-up-sub'}">${d < 0 ? '-' : '+'}${T.won(Math.abs(d))}</small>` : ' <small>같은 가격</small>';
    };
    const price = (r, unit) => (byUnit ? `<b>${T.won(r.price)}</b> · ${T.esc(m.unitLabel)} ${unit ? T.won(unit) : '양 모름'}` : `<b>${T.won(r.price)}</b>`);
    const row = (r, i) => `<li><span class="t"><a data-link href="${T.esc(r.url || '#')}">${T.esc(T.truncate(r.name, 42))}</a><span class="sg-sub">${r.same ? '<b>같은 상품</b> · ' : ''}${price(r, r.unit)}${diff(r)}${r.rating ? ` · ★${r.rating}` : ''}${r.reviewCount ? ` (${Number(r.reviewCount).toLocaleString('ko-KR')})` : ''} · ${T.esc(r.mall || PR.siteName(r.site))}</span></span><button type="button" class="sg-btn ghost sm" data-pickpool="${i}" ${cmp.picks.length >= 3 ? 'disabled' : ''}>+ 비교</button></li>`;
    const meRow = `<li class="me"><span class="t"><b>지금 보는 상품</b><span class="sg-sub">${price(p, m.myUnit)}${rank ? ` · ${byUnit ? `${T.esc(m.unitLabel)} 가격이 ` : ''}싼 순서로 ${ranked.length + 1}개 중 ${rank}번째` : ''}</span></span></li>`;
    // 지금 상품을 가격 순서 속 제자리에 끼워서 '어디쯤인지' 바로 보이게
    const rows = [];
    let placed = !mine;
    cmp.poolShown.forEach((r, i) => {
      if (!placed && val(r) > 0 && mine <= val(r)) {
        rows.push(meRow);
        placed = true;
      }
      rows.push(row(r, i));
    });
    if (!placed) rows.push(meRow);
    const bySite = {};
    for (const r of found) bySite[r.mall || PR.siteName(r.site)] = (bySite[r.mall || PR.siteName(r.site)] || 0) + 1;
    const strip = mine && ranked.length >= 3
      ? C.strip({ items: ranked.map((r) => ({ v: val(r), tip: `${T.truncate(r.name, 30)}: ${T.won(r.price)}${byUnit ? ` (${m.unitLabel} ${T.won(r.unit)})` : ''}` })), now: mine, median: m.median || null, label: byUnit ? `비슷한 상품 ${m.unitLabel} 가격 분포` : '비슷한 상품 가격 분포' })
      : '';
    return `<h4 class="sg-mini">소비가드가 조사한 비슷한 상품 ${found.length}개</h4>
      ${m.verdict && m.verdict !== 'unknown' ? `<p class="sg-sub">${T.esc(m.message)}</p>` : ''}${strip}
      <ul class="sg-list sg-found sg-pool">${rows.join('')}</ul>
      ${free.length > 6 ? `<button type="button" class="sg-link" data-poolall>${cmp.poolAll ? '접기' : `${free.length}개 모두 보기`}</button>` : ''}
      <p class="sg-sub">출처: ${Object.entries(bySite).map(([k, n]) => `${T.esc(k)} ${n}개`).join(' · ')} — 내가 본 검색 결과와 소비가드가 찾아본 상품이에요. <b>+ 비교</b>를 누르면 위 비교표에 들어가요.</p>`;
  }

  function bindCompare(sec) {
    bindLinks(sec);
    const form = sec.querySelector('[data-find]');
    const input = form.querySelector('input');
    input.addEventListener('input', () => {
      ctx.cmp.query = input.value;
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (input.value.trim()) findCompare(input.value.trim());
    });
    sec.querySelectorAll('[data-pick]').forEach((b) => b.addEventListener('click', () => {
      const it = ctx.cmp.shown[Number(b.dataset.pick)];
      if (!it || ctx.cmp.picks.length >= 3) return;
      ctx.cmp.picks.push(shortItem(it));
      ctx.cmp.touched = true;
      P.update('compare', compareHtml(), bindCompare);
    }));
    sec.querySelectorAll('[data-unpick]').forEach((b) => b.addEventListener('click', () => {
      ctx.cmp.picks.splice(Number(b.dataset.unpick), 1);
      ctx.cmp.touched = true;
      P.update('compare', compareHtml(), bindCompare);
    }));
    sec.querySelectorAll('[data-pickpool]').forEach((b) => b.addEventListener('click', () => {
      const it = (ctx.cmp.poolShown || [])[Number(b.dataset.pickpool)];
      if (!it || ctx.cmp.picks.length >= 3) return;
      ctx.cmp.picks.push(shortItem(it));
      ctx.cmp.touched = true;
      P.update('compare', compareHtml(), bindCompare);
      const t = P.body('compare');
      if (t) t.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }));
    const more = sec.querySelector('[data-poolall]');
    if (more) more.addEventListener('click', () => {
      ctx.cmp.poolAll = !ctx.cmp.poolAll;
      P.update('compare', compareHtml(), bindCompare);
    });
    C.bind(sec);
    const askBtn = sec.querySelector('[data-askcmp]');
    if (askBtn) askBtn.addEventListener('click', () => {
      P.setTab('ask');
      ask('비교표에 있는 상품들 중 어떤 게 더 나을까요? 가격·평점·사양으로 비교해 주세요.');
    });
  }

  /** 비교할 상품 찾기: 모아마켓은 쇼핑몰 상품 목록에서, 실제 쇼핑몰은 백그라운드 검색(11번가·네이버·내가 본 검색 결과) */
  async function findCompare(query) {
    const cmp = ctx.cmp;
    const p = ctx.product;
    cmp.query = query;
    cmp.status = 'loading';
    P.update('compare', compareHtml(), bindCompare);
    let items = [];
    if (ctx.site.id === 'moa' && ctx.site.allItems) {
      items = (await ctx.site.allItems()).filter((i) => i.key !== p.key && T.coverage(query, i.name) >= 0.5);
      cmp.sources = null;
    } else {
      const r = await U.send('FIND_PRODUCTS', { query, site: ctx.site.id, typeId: ctx.cls.type ? ctx.cls.typeId : null, exclude: p.key }).catch(() => null);
      items = (r && r.items) || [];
      cmp.sources = (r && r.sources) || null;
      // 같은 상품(다른 쇼핑몰)은 '같은 상품, 다른 쇼핑몰'에서 보여 주므로 비교 후보에서는 뒤로
      items = items.map((i) => ({ ...i, same: PR.sameProductScore(p.name, i.name) >= 0.9 })).sort((a, b) => a.same - b.same);
    }
    cmp.results = items;
    cmp.status = 'done';
    // 처음 찾았을 때는 같은 상품이 아닌 것 2개를 비교표에 바로 넣어 둠 (사용자가 직접 고치면 그대로 둠)
    if (!cmp.touched && !cmp.picks.length) cmp.picks = items.filter(goodPick).slice(0, 2).map(shortItem);
    P.update('compare', compareHtml(), bindCompare);
  }

  /** 비교할 상품 검색어: 쇼핑몰 분류의 마지막 이름(건조기시트·블루투스 헤드폰)이 가장 구체적, 없으면 좁은 종류 이름(헤드폰), 아니면 상품명 앞부분 */
  function compareQuery(p, cls) {
    const label = cls.type ? cls.type.label : '';
    const leaf = [...categoryTrail(p)].reverse().find((c) => c && !/\d|인용|기타|전체|용품$|\//.test(c) && c.length <= 12);
    if (leaf) return leaf;
    if (label && !BROAD_TYPE.test(label)) return label;
    return PR.cleanName(p.name, 3) || label;
  }

  /** 자동으로 비교표에 넣어도 될 상품: 같은 상품이 아니고, 같은 종류이며, 가격(양이 제각각이면 단위 가격)이 0.3~3배 안 */
  function goodPick(i) {
    const p = ctx.product;
    if (i.same || !(i.price > 0)) return false;
    const m = ctx.market || {};
    const unit = m.byUnit && m.myUnit > 0 ? unitOption() : null;
    const [mine, theirs] = unit ? [m.myUnit, unit.of(i)] : [p.price, i.price];
    if (mine && (!(theirs > 0) || theirs < mine * 0.3 || theirs > mine * 3)) return false;
    return !ctx.cls.type || K.classify({ name: i.name }).typeId === ctx.cls.typeId;
  }

  /** 비교표 첫 내용: 비슷한 상품 비교에서 찾은 대안 2개, 대안이 없으면 조사한 상품 중 같은 종류로 이름이 가장 비슷한 것 (사용자가 직접 고치면 그대로 둠) */
  function autoPicks() {
    const cmp = ctx.cmp;
    if (cmp.touched || cmp.picks.length || !ctx.market) return;
    const pool = ctx.market.pool || [];
    let picks = (ctx.market.alternatives || []).filter((x) => x.key !== ctx.product.key).slice(0, 2).map((a) => pool.find((x) => x.key === a.key) || a);
    if (picks.length < 2) {
      const me = PR.cleanName(ctx.product.name, 8);
      const more = researchedItems()
        .filter((i) => goodPick(i) && !picks.some((x) => x.key === i.key))
        .map((i) => ({ i, s: T.similarity(PR.cleanName(i.name, 8), me) }))
        .sort((a, b) => b.s - a.s)
        .map((x) => x.i);
      picks = [...picks, ...more].slice(0, 2);
    }
    if (!picks.length) return;
    cmp.picks = picks.map(shortItem);
    P.update('compare', compareHtml(), bindCompare);
  }

  // ---- Gemini로 강화한 분석 (설정에서 Gemini를 켰을 때만)
  //  상품 학습: 상세 정보를 다 읽은 뒤 상세페이지 글·표·상세 이미지(+웹 검색)를 Gemini가 읽고 정리 → '상세페이지 참조' 칸을 채움
  //  AI 리뷰 분석: 리뷰를 다 가져온 뒤 · AI 가격 판단: 다른 쇼핑몰 가격을 다 찾은 뒤
  //  모두 자동(설정에서 끌 수 있음, 하루 한도)이고, 같은 상품이면 보관해 둔 결과를 씀
  const geminiOn = () => !!(ctx.state.ai && ctx.state.ai.gemini);
  const gset = () => ((ctx.state.db && ctx.state.db.settings && ctx.state.db.settings.gemini) || {});
  const secs = (ms) => (ms ? ` · ${Math.max(1, Math.round(ms / 1000))}초` : '');
  const hostOf = (u) => {
    try {
      return new URL(u).hostname.replace(/^www\./, '');
    } catch {
      return '';
    }
  };
  /** 웹 검색 출처 링크 (새 탭으로) */
  const srcLinks = (sources) => ((sources || []).length
    ? `<div class="sg-sources"><span>출처</span>${sources.slice(0, 5).map((s, i) => `<a data-link href="${T.esc(s.url)}" title="${T.esc(s.title || s.url)}">${i + 1}. ${T.esc(T.truncate(hostOf(s.url) || s.title || '', 22))}</a>`).join('')}</div>`
    : '');
  const FROM_LABEL = { page: 'Gemini가 상세 설명에서 읽음', image: 'Gemini가 이미지에서 읽음', web: '웹에서 찾음 (Gemini)' };
  const FROM_TAG = { page: '상세 설명', image: '이미지', web: '웹' };

  /** 상품 학습 결과를 상세 정보 정리에 채움 (상세 정보를 다시 읽어도 다시 채움) */
  /** 학습 결과의 사양 — '상품상세설명 참조' 같은 안내 문구, 웹 검색 없이 적은 '웹에서' 값은 뺌 (예전에 저장해 둔 결과에도) */
  function learnFacts() {
    const L = ctx.learn || {};
    return ((L.data && L.data.facts) || []).filter((f) => !SP.isRefValue(f.value) && (L.searched || f.from !== 'web'));
  }

  function applyLearnFacts() {
    const d = ctx.learn && ctx.learn.data;
    if (!d || !ctx.details) return 0;
    let n = 0;
    for (const from of ['image', 'page', 'web']) n += SP.applyImageFacts(ctx.details, learnFacts().filter((f) => f.from === from), FROM_LABEL[from]);
    return n;
  }

  function learnHtml() {
    const L = ctx.learn;
    if (L.status === 'loading') return `<p class="sg-loading">Gemini가 상세페이지 글·표${L.imgs ? `와 상세 이미지 ${L.imgs}장을` : '를'} 읽는 중${ctx.state.ai && ctx.state.ai.geminiSearch ? ' (웹 검색 포함)' : ''}…</p>`;
    if (L.status === 'error') return `<p class="sg-sub sg-err">${T.esc(L.error || 'Gemini가 읽지 못했어요.')}</p><button type="button" class="sg-btn ghost sm" data-learn>다시 시도</button>`;
    if (L.status === 'none') return '<p class="sg-sub">이 화면에는 AI가 읽을 상세 정보(표·설명 글·상세 이미지)가 거의 없어요.</p>';
    if (L.status === 'skipped' || (L.status === 'idle' && gset().autoLearn === false)) {
      return `<p class="sg-sub">${L.status === 'skipped' ? '오늘 자동 분석 횟수를 다 썼거나 자동 학습을 꺼 두었어요.' : '자동 학습을 꺼 두었어요.'}</p><button type="button" class="sg-btn ghost sm" data-learn>${I('sparkle', { size: 14 })}AI로 이 상품 읽기</button>`;
    }
    if (L.status !== 'done' || !L.data) return '<p class="sg-sub">상세 정보를 다 읽으면 Gemini가 상세페이지를 통째로 읽고 정리해요…</p>';
    const d = L.data;
    const facts = learnFacts().slice(0, 8);
    const out = [];
    if (d.summary) out.push(`<p class="sg-learn-one">${T.esc(d.summary)}</p>`);
    const meta = [d.release ? `출시: <b>${T.esc(d.release)}</b>` : ''].filter(Boolean);
    if (meta.length) out.push(`<p class="sg-sub">${meta.join(' · ')}</p>`);
    if (d.newer_model) out.push(`<p class="sg-note info"><b>새 모델 소식</b> ${T.esc(d.newer_model)}</p>`);
    if (d.cautions.length) out.push(`<h4 class="sg-mini">사기 전에 확인</h4><ul class="sg-checks">${d.cautions.map((c) => `<li>${T.esc(c)}</li>`).join('')}</ul>`);
    if (facts.length) {
      out.push(`<h4 class="sg-mini">AI가 정리한 핵심 정보</h4><table class="sg-kv">${facts.map((f) => `<tr><th>${T.esc(f.label)}</th><td>${T.esc(f.value)}<span class="sg-src ai">${T.esc(FROM_TAG[f.from] || '')}</span></td></tr>`).join('')}</table>`);
    }
    out.push(srcLinks(L.sources));
    const img = L.images && L.images.read ? ` · 상세 이미지 ${L.images.total > L.images.read ? `${L.images.total}장 중 ` : ''}${L.images.read}장 읽음` : '';
    const web = L.searched ? ' · 웹 검색 사용' : L.searchBlocked ? ' · 웹 검색은 결제 등록한 키만' : '';
    out.push(`<p class="sg-meta">Gemini${L.model ? ` · ${T.esc(L.model)}` : ''}${secs(L.ms)}${img}${web}${L.cached ? ' · 저장해 둔 결과' : ''} · <button type="button" class="sg-link" data-learn="fresh">다시 읽기</button></p>`);
    return out.join('');
  }

  function bindLearn(sec) {
    bindLinks(sec);
    sec.querySelectorAll('[data-learn]').forEach((b) => b.addEventListener('click', () => runLearn({ fresh: b.dataset.learn === 'fresh' })));
  }

  /** 상세 정보를 다 읽은 뒤 한 번만 자동으로 (쇼핑몰이 상세 설명을 늦게 그리므로 조금 기다림) */
  function scheduleLearn() {
    if (!geminiOn() || ctx.learn.status !== 'idle' || gset().autoLearn === false) return;
    ctx.learn = { status: 'waiting' };
    setTimeout(() => runLearn({ auto: true }), ctx.site.id === 'moa' ? 300 : 3500);
  }

  async function runLearn({ auto = false, fresh = false } = {}) {
    const p = ctx.product;
    if (!p || !geminiOn() || ctx.learn.status === 'loading') return;
    const rows = ((ctx.details && ctx.details.groups) || []).flatMap((g) => g.rows).map((r) => ({ label: r.label, value: r.value, ref: !!r.ref, missing: !!r.missing, generic: !!r.generic }));
    const fields = [...new Set([...SP.refLabels(ctx.details), ...rows.filter((r) => r.missing || r.generic).map((r) => r.label)])];
    const imgs = S.detailImages();
    ctx.learn = { status: 'loading', imgs: fields.length ? Math.min(imgs.length, auto ? 6 : 12) : 0 };
    P.update('learn', learnHtml(), bindLearn);
    const res = await U.send('AI_LEARN', {
      product: { key: p.key, site: p.site, name: p.name, price: p.price, listPrice: p.listPrice, categoryPath: p.categoryPath, brand: p.brand },
      rows, fields, text: S.detailText().slice(0, 8000), urls: imgs.map((i) => i.src), auto, fresh,
    }).catch((e) => ({ ok: false, error: e.message }));
    if (res && res.ok) {
      ctx.learn = { status: 'done', ...res };
      applyLearnFacts();
      refreshKeySpecs();
      P.update('details', detailsHtml(), bindDetails);
      P.update('specs', specsHtml(), bindSpecs);
    } else if (res && res.skipped) ctx.learn = { status: 'skipped' };
    else if (res && res.none) ctx.learn = { status: 'none' };
    else if (res && res.disabled) ctx.learn = { status: 'idle' };
    else ctx.learn = { status: 'error', error: (res && res.error) || 'Gemini가 읽지 못했어요.' };
    P.update('learn', learnHtml(), bindLearn);
  }

  // AI 리뷰 분석
  const TONE = { good: '좋아요', bad: '아쉬워요', mixed: '갈려요' };
  const SUSP = { low: '낮음', medium: '보통', high: '높음' };

  function aiReviewsHtml() {
    const R2 = ctx.aiRev;
    if (R2.status === 'loading') return `<p class="sg-loading">Gemini가 리뷰 ${R2.n || ''}개를 모두 읽는 중…</p>`;
    if (R2.status === 'error') return `<p class="sg-sub sg-err">${T.esc(R2.error || 'AI가 리뷰를 분석하지 못했어요.')}</p><button type="button" class="sg-btn ghost sm" data-airev>다시 시도</button>`;
    if (R2.status === 'none') return '<p class="sg-sub">AI가 분석할 리뷰가 부족해요 (3개 이상 필요).</p>';
    if (R2.status === 'skipped' || (R2.status === 'idle' && gset().autoReviews === false && ctx.insightStatus === 'done')) {
      return `<button type="button" class="sg-btn ghost sm" data-airev>${I('sparkle', { size: 14 })}AI로 리뷰 모두 분석</button>`;
    }
    if (R2.status !== 'done' || !R2.data) return '<p class="sg-sub">리뷰를 다 가져오면 Gemini가 모두 읽고 정리해요…</p>';
    const d = R2.data;
    const out = [];
    if (d.verdict) out.push(`<p class="sg-verdict">${T.esc(d.verdict)}</p>`);
    if (d.themes.length) {
      out.push(`<div class="sg-themes">${d.themes.map((t) => `<span class="sg-theme ${t.tone}" title="${T.esc(t.quote ? `"${t.quote}"` : '')}"><b>${T.esc(t.topic)}</b> ${TONE[t.tone]}${t.mentions ? ` <i>${t.mentions}</i>` : ''}</span>`).join('')}</div>`);
      const quoted = d.themes.filter((t) => t.quote).slice(0, 3);
      if (quoted.length) out.push(`<ul class="sg-quotes">${quoted.map((t) => `<li><span class="sg-theme ${t.tone}">${T.esc(t.topic)}</span> "${T.esc(t.quote)}"</li>`).join('')}</ul>`);
    }
    const s = d.suspicious;
    out.push(s.level === 'low'
      ? `<p class="sg-line">${I('eye')}<span>광고성·조작 리뷰 의심: <b>낮음</b></span></p>`
      : `<p class="sg-note warn">광고성·조작 리뷰 의심 <b>${SUSP[s.level]}</b>${s.reasons.length ? ` — ${T.esc(s.reasons.join(' · '))}` : ''}</p>`);
    if (d.regret) out.push(`<p class="sg-line">${I('alert')}<span><b>후회·반품 이유</b> ${T.esc(d.regret)}</span></p>`);
    if (d.long_term) out.push(`<p class="sg-line">${I('clock')}<span><b>오래 써 본 후기</b> ${T.esc(d.long_term)}</span></p>`);
    if (d.fit_for_me) out.push(`<p class="sg-note info"><b>나에게</b> ${T.esc(d.fit_for_me)}</p>`);
    out.push(`<p class="sg-meta">Gemini · 리뷰 ${R2.n || 0}개 읽음${R2.model ? ` · ${T.esc(R2.model)}` : ''}${secs(R2.ms)}${R2.cached ? ' · 저장해 둔 결과' : ''} · AI 분석은 틀릴 수 있어요</p>`);
    return out.join('');
  }

  function bindAiReviews(sec) {
    const b = sec.querySelector('[data-airev]');
    if (b) b.addEventListener('click', () => runAiReviews({ fresh: ctx.aiRev.status === 'error' }));
  }

  async function runAiReviews({ auto = false, fresh = false } = {}) {
    if (!geminiOn() || ctx.aiRev.status === 'loading' || !ctx.product) return;
    if (auto && gset().autoReviews === false) {
      P.update('aireviews', aiReviewsHtml(), bindAiReviews);
      return;
    }
    const raws = (ctx.reviewsRaw || []).filter((r) => String(r.content || '').trim().length >= 4);
    if (raws.length < 3) {
      ctx.aiRev = { status: 'none' };
      P.update('aireviews', aiReviewsHtml(), bindAiReviews);
      return;
    }
    const p = ctx.product;
    const ins = ctx.insight;
    const c = ins && ins.compare;
    ctx.aiRev = { status: 'loading', n: Math.min(150, raws.length) };
    P.update('aireviews', aiReviewsHtml(), bindAiReviews);
    const res = await U.send('AI_REVIEWS', {
      product: { key: p.key, name: p.name, rating: p.rating, reviewCount: p.reviewCount },
      reviews: raws.slice(0, 150).map((r) => ({ rating: r.rating, text: [r.title, r.content].filter(Boolean).join(' ') })),
      dist: c ? c.dist : null, distFrom: c ? c.distFrom : '', survey: (ins && ins.surveySummary) || [], auto, fresh,
    }).catch((e) => ({ ok: false, error: e.message }));
    if (res && res.ok) ctx.aiRev = { status: 'done', ...res };
    else if (res && res.skipped) ctx.aiRev = { status: 'skipped' };
    else ctx.aiRev = { status: res && res.disabled ? 'idle' : 'error', error: (res && res.error) || '' };
    P.update('aireviews', aiReviewsHtml(), bindAiReviews);
  }

  // AI 가격 판단
  const VERDICT = { buy: ['지금 사기 좋은 가격', 'safe'], fair: ['보통 가격', 'info'], wait: ['기다려 볼 만해요', 'caution'], unknown: ['판단할 자료가 부족해요', 'info'] };
  const POSITION = { lowest: '최근 30일 최저가', highest: '최근 30일 최고가', normal: '최근 30일 최저~최고 사이' };

  function aiPriceHtml() {
    const J = ctx.aiPriceJ;
    if (J.status === 'loading') return '<p class="sg-loading">Gemini가 가격 기록·다른 쇼핑몰·비슷한 상품 가격을 함께 보는 중…</p>';
    if (J.status === 'error') return `<p class="sg-sub sg-err">${T.esc(J.error || 'AI가 가격을 판단하지 못했어요.')}</p><button type="button" class="sg-btn ghost sm" data-aipj>다시 시도</button>`;
    if (J.status === 'skipped' || (J.status === 'idle' && gset().autoPrice === false && ctx.priceStatus === 'done')) return `<button type="button" class="sg-btn ghost sm" data-aipj>${I('sparkle', { size: 14 })}AI로 가격 판단</button>`;
    if (J.status !== 'done' || !J.data) return '<p class="sg-sub">다른 쇼핑몰 가격을 다 찾으면 Gemini가 지금 사도 되는 가격인지 판단해요…</p>';
    const d = J.data;
    const [label, tone] = VERDICT[d.verdict] || VERDICT.unknown;
    return `<div class="sg-aipj"><span class="sg-pill ${tone === 'info' ? 'info' : tone}">${label}</span> <b>${T.esc(d.headline)}</b></div>
      ${d.reasons.length ? `<ul class="sg-checks">${d.reasons.map((r) => `<li>${T.esc(r)}</li>`).join('')}</ul>` : ''}
      ${d.drop_chance && d.drop_chance !== 'unknown' ? `<p class="sg-line">${I('cycle')}<span>기다리면 내릴 가능성 <b>${DROP[d.drop_chance][0]}</b>${d.pattern ? ` — ${T.esc(d.pattern)}` : ''}</span></p>` : ''}
      ${d.wait_hint ? `<p class="sg-line">${I('calendar')}<span>${T.esc(d.wait_hint)}</span></p>` : ''}
      <p class="sg-meta">Gemini${J.model ? ` · ${T.esc(J.model)}` : ''}${secs(J.ms)}${J.cached ? ' · 저장해 둔 결과' : ''} · 소비가드가 모은 가격만 근거로 판단했어요</p>`;
  }

  function bindAiPrice(sec) {
    const b = sec.querySelector('[data-aipj]');
    if (b) b.addEventListener('click', () => runAiPrice({ fresh: ctx.aiPriceJ.status === 'error' }));
  }

  async function runAiPrice({ auto = false, fresh = false } = {}) {
    const p = ctx.product;
    if (!geminiOn() || !p || !p.price || ctx.aiPriceJ.status === 'loading') return;
    if (auto && gset().autoPrice === false) {
      P.update('aiprice', aiPriceHtml(), bindAiPrice);
      return;
    }
    const pi = ctx.priceInfo || {};
    ctx.aiPriceJ = { status: 'loading' };
    P.update('aiprice', aiPriceHtml(), bindAiPrice);
    const m = ctx.market;
    const res = await U.send('AI_PRICE_JUDGE', {
      product: { key: p.key, site: p.site, name: p.name, category: ctx.cls ? ctx.cls.label : null },
      prices: { price: p.price, listPrice: p.listPrice, discountPct: p.discountPct || 0, wowPrice: p.wowPrice || null, couponPrice: p.couponPrice || null, unitText: p.unitText || null },
      history: (() => {
        // 실제 11번가: 4일 기록인데 '2일'·'최저·최고 기록 없음'으로 보냈음 → 일봉에서 바로 셈
        const days = dailyCandles().slice(-30);
        const lows = days.map((c) => c.l);
        const highs = days.map((c) => c.h);
        return {
          points: days.length, days: days.length, lowest: lows.length ? Math.min(...lows) : null, highest: highs.length ? Math.max(...highs) : null,
          position: POSITION[pi.position] || null, fakeDiscount: !!pi.fakeDiscount, daily: days.map((c) => ({ d: c.d, l: c.l, h: c.h })),
        };
      })(),
      dynamics: (() => {
        const d = ctx.dyn || dynInfo();
        return { text: PR.dynamicsText(d), drop: d.drop, level: d.level, factors: d.factors.map((f) => f.text).slice(0, 5), coupang: d.coupang };
      })(),
      offers: (pi.offers || []).slice(0, 8).map((o) => ({ mall: o.mall || PR.siteName(o.site), price: o.price, same: o.match >= 0.8 })),
      market: m && m.n ? { n: m.n, median: m.median || null, message: m.message || '' } : null,
      auto, fresh,
    }).catch((e) => ({ ok: false, error: e.message }));
    if (res && res.ok) ctx.aiPriceJ = { status: 'done', ...res };
    else if (res && res.skipped) ctx.aiPriceJ = { status: 'skipped' };
    else ctx.aiPriceJ = { status: res && res.disabled ? 'idle' : 'error', error: (res && res.error) || '' };
    P.update('aiprice', aiPriceHtml(), bindAiPrice);
    // 가격 추세의 '가격 변동 패턴' 칸에도 Gemini 판단을 함께 보여 줌
    if (ctx.aiPriceJ.status === 'done') P.update('trend', trendHtml(), bindTrend);
  }

  // ---- AI 상담
  const SRC_LABEL = { gemini: 'Gemini', local: '내 컴퓨터 AI', claude: 'Claude', rules: '기본 분석(AI 없이)' };
  const srcLabel = (m) => (m && SRC_LABEL[m.source]) || '';

  async function loadAiInfo() {
    ctx.aiInfo = await U.send('AI_STATUS').catch(() => null);
    if (!ctx.aiSum) ctx.aiSum = A.summarize(aiContext());
    P.update('ask', askHtml(), bindAsk);
  }

  /** AI에게 줄 상품 정보 (화면에서 확인한 것만) */
  function aiContext() {
    const p = ctx.product;
    const pi = ctx.priceInfo;
    const ins = ctx.insight;
    const pts = historyPoints();
    const vs = pts.map((x) => x.p);
    const profile = ctx.state.db.profile;
    const picks = ctx.cmp.picks.length ? ctx.cmp.picks : ((ctx.market && ctx.market.alternatives) || []).slice(0, 3);
    return {
      product: { key: p.key, name: p.name, price: p.price, listPrice: p.listPrice, rating: p.rating, reviewCount: p.reviewCount, category: ctx.cls ? ctx.cls.label : null, mall: PR.siteName(p.site) },
      specs: (ctx.specs || []).map(({ label, value }) => ({ label, value })),
      delivery: ctx.delivery,
      reviews: ins ? {
        summary: ins.summary,
        concerns: (ins.concerns || []).map((c) => ({ label: c.label, detail: c.detail })),
        compare: ins.compare ? { verdict: ins.compare.verdict, best: ins.compare.best, worst: ins.compare.worst, praises: ins.compare.praises, complaints: ins.compare.complaints, earlyFail: ins.compare.earlyFail } : null,
      } : null,
      price: {
        cheaper: pi && pi.cheaper ? { mall: pi.cheaper.mall || PR.siteName(pi.cheaper.site), price: pi.cheaper.price, pct: pi.cheaper.pct, diff: pi.cheaper.diff } : null,
        checked: ctx.priceStatus === 'done' && !!(pi && pi.offers.length),
        lowest: vs.length >= 2 ? Math.min(...vs) : null,
        highest: vs.length >= 2 ? Math.max(...vs) : null,
        days: vs.length >= 2 ? Math.max(1, Math.round((Date.now() - pts[0].t) / T.DAY)) : null,
      },
      compare: picks.map((x) => ({ name: x.name, price: x.price, rating: x.rating || null, mall: x.mall || PR.siteName(x.site) })),
      market: ctx.market && ctx.market.verdict && ctx.market.verdict !== 'unknown' ? (() => {
        const found = researchedItems();
        const c = found[0];
        return { message: ctx.market.message, n: ctx.market.n, median: ctx.market.median || null, cheapest: c ? { name: c.name, price: c.price, mall: c.mall || PR.siteName(c.site) } : null };
      })() : null,
      risk: ctx.risk ? { score: ctx.risk.score, level: ctx.risk.level.label, tags: ctx.risk.tags.slice(0, 4) } : null,
      profile: { summary: (profile.aiProfile && profile.aiProfile.summary) || (profile.traits ? PF.summaryOf(profile.traits, profile.goal) : '') },
      // Gemini가 상세페이지·리뷰·가격을 읽고 정리한 것 (있으면 AI 상담이 이것도 근거로 답함)
      learned: ctx.learn.status === 'done' && ctx.learn.data ? { summary: ctx.learn.data.summary, facts: ctx.learn.data.facts, cautions: ctx.learn.data.cautions, newer_model: ctx.learn.data.newer_model } : null,
      aiReviews: ctx.aiRev.status === 'done' && ctx.aiRev.data ? { verdict: ctx.aiRev.data.verdict } : null,
      aiPrice: ctx.aiPriceJ.status === 'done' && ctx.aiPriceJ.data ? { headline: ctx.aiPriceJ.data.headline } : null,
    };
  }

  function askHtml() {
    const info = ctx.aiInfo;
    let pill = '<span class="sg-loading">AI 확인 중</span>';
    if (info) {
      pill = info.active === 'gemini' ? `${I('sparkle', { size: 13 })} Gemini · ${T.esc(info.model || '')}${info.geminiSearch ? ' · 웹 검색' : ''}`
        : info.active === 'local' ? `내 컴퓨터 AI · ${T.esc(info.model || '')}`
          : info.active === 'claude' ? `Claude · ${T.esc(info.model || '')}` : '기본 분석 (AI 없이)';
    }
    let tip = '';
    if (info && !info.gemini && info.active !== 'claude') {
      const blocked = info.local && info.local.status === 'blocked' ? ' 이 컴퓨터의 AI(Ollama)는 <button type="button" class="sg-link" data-aisettings="ai">연결을 허용</button>하면 무료로 답해요.' : '';
      tip = `<p class="sg-note info">Gemini 무료 키를 연결하면 AI가 상세페이지·상세 이미지·리뷰·가격을 읽고 정리해 주고, 질문에도 빠르게 답해요. <button type="button" class="sg-link" data-aisettings="gemini">무료 키 받고 연결하기 (1분)</button>${blocked}</p>`;
    }
    const s = ctx.aiSum;
    const list = (title, xs) => (xs && xs.length ? `<div class="sg-sum-row"><b>${title}</b><ul>${xs.map((x) => `<li>${T.esc(x)}</li>`).join('')}</ul></div>` : '');
    let sum = '';
    if (s) {
      sum = `<div class="sg-sum"><div class="one">${T.esc(s.one_line)}</div>${list('좋은 점', s.pros)}${list('아쉬운 점', s.cons)}${s.good_for ? `<div class="sg-sum-row"><b>이런 분께</b> ${T.esc(s.good_for)}</div>` : ''}${list('사기 전에 확인', s.check)}
        <div class="sg-sub src">${T.esc(srcLabel(s))}${s.model ? ` · ${T.esc(s.model)}` : ''}${s.ms ? ` · ${Math.max(1, Math.round(s.ms / 1000))}초` : ''}${ctx.aiSumStatus === 'loading' ? ' · <span class="sg-loading">AI가 다시 분석하는 중</span>' : ''}</div></div>`;
    } else if (ctx.aiSumStatus === 'loading') sum = '<p class="sg-loading">AI가 상품을 분석하는 중…</p>';
    const log = ctx.chat.map((m) => (m.role === 'user'
      ? `<div class="sg-msg me">${T.esc(m.text)}</div>`
      : `<div class="sg-msg ai${m.offTopic ? ' off' : ''}">${m.offTopic ? `<span class="sg-tag">${m.blocked === 'sensitive' ? '개인정보는 받지 않아요' : '상품과 관계없는 질문'}</span> ` : ''}${T.esc(m.text)}${srcLinks(m.sources)}<span class="src">${T.esc(srcLabel(m))}${m.sources && m.sources.length ? ' · 웹 검색' : ''}${m.ms ? ` · ${Math.max(1, Math.round(m.ms / 1000))}초` : ''}</span></div>`)).join('');
    const busy = ctx.askBusy ? `<div class="sg-msg ai"><span class="sg-loading">생각하는 중${info && info.active === 'local' ? ' (내 컴퓨터 AI는 20~40초쯤 걸려요)' : ''}</span></div>` : '';
    const last = [...ctx.chat].reverse().find((m) => m.role === 'ai');
    const sugg = last && last.suggestions && last.suggestions.length ? last.suggestions : A.SUGGEST.slice(0, 4);
    ctx.suggShown = sugg;
    return `<div class="sg-aihead"><span class="sg-pill info">${pill}</span></div>${tip}${sum}
      <div class="sg-chat" aria-live="polite">${log}${busy}</div>
      <div class="sg-chips sg-sugg">${sugg.map((x, i) => `<button type="button" class="sg-chip" data-sugg="${i}" ${ctx.askBusy ? 'disabled' : ''}>${T.esc(x)}</button>`).join('')}</div>
      <form class="sg-ask" data-ask><input class="sg-input" name="q" maxlength="300" value="${T.esc(ctx.askDraft)}" placeholder="이 상품에 대해 물어보세요 (예: 배터리 오래 가요?)" aria-label="AI에게 질문" autocomplete="off"><button type="submit" class="sg-btn sm" ${ctx.askBusy ? 'disabled' : ''}>보내기</button></form>
      <p class="sg-sub" style="margin-top:6px">이 상품과 구매 고민에 대해서만 답해요. 카드 번호·비밀번호는 쓰지 마세요.</p>`;
  }

  function bindAsk(sec) {
    const form = sec.querySelector('[data-ask]');
    const input = form.querySelector('input');
    input.addEventListener('input', () => {
      ctx.askDraft = input.value;
    });
    input.addEventListener('focus', () => {
      ctx.askFocus = true;
    });
    input.addEventListener('blur', () => {
      ctx.askFocus = false;
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const q = input.value.trim();
      if (q) ask(q);
    });
    sec.querySelectorAll('[data-sugg]').forEach((b) => b.addEventListener('click', () => ask((ctx.suggShown || [])[Number(b.dataset.sugg)])));
    sec.querySelectorAll('[data-aisettings]').forEach((b) => b.addEventListener('click', () => U.send('OPEN_OPTIONS', { section: b.dataset.aisettings || 'ai' }).catch(() => {})));
    bindLinks(sec);
    const chat = sec.querySelector('.sg-chat');
    if (chat) chat.scrollTop = chat.scrollHeight;
    if (ctx.askFocus) {
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }
  }

  async function ask(question) {
    const q = String(question || '').trim();
    if (!q || ctx.askBusy || !ctx.product) return;
    const history = [];
    for (let i = 0; i + 1 < ctx.chat.length; i += 2) if (ctx.chat[i].role === 'user' && ctx.chat[i + 1].role === 'ai') history.push({ q: ctx.chat[i].text, a: ctx.chat[i + 1].text });
    ctx.chat.push({ role: 'user', text: q });
    ctx.askBusy = true;
    ctx.askDraft = '';
    P.update('ask', askHtml(), bindAsk);
    const res = await U.send('ASK_PRODUCT', { question: q, ctx: { ...aiContext(), snippets: reviewSnippets(q) }, history }).catch((e) => ({ on_topic: true, answer: `답하지 못했어요: ${e.message}`, source: null }));
    ctx.chat.push({ role: 'ai', text: res.answer, source: res.source, model: res.model, ms: res.ms, offTopic: res.on_topic === false, blocked: res.blocked || null, suggestions: res.suggestions, sources: (res.sources || []).filter((s) => s && /^https?:\/\//.test(s.url)).slice(0, 4) });
    if (ctx.chat.length > 30) ctx.chat.splice(0, ctx.chat.length - 30);
    ctx.askBusy = false;
    P.update('ask', askHtml(), bindAsk);
  }

  /** 질문과 관련된 리뷰 문장 (AI·기본 분석이 실제 리뷰를 근거로 답하도록, 최대 4개) */
  function reviewSnippets(question, max = 4) {
    const words = T.tokens(question).flatMap((w) => (w.length >= 3 ? [w, w.slice(0, 2)] : [w]));
    if (!words.length) return [];
    const seen = new Set();
    const out = [];
    for (const r of ctx.reviewsRaw || []) {
      for (const s of String(r.content || '').split(/[.!?\n]+/)) {
        const t = s.trim();
        if (t.length < 4 || seen.has(t)) continue;
        const hit = words.filter((w) => t.includes(w)).length;
        if (!hit) continue;
        seen.add(t);
        out.push({ rating: r.rating, text: T.truncate(t, 70), hit });
      }
    }
    return out.sort((a, b) => b.hit - a.hit).slice(0, max).map(({ hit, ...x }) => x);
  }

  /** 한눈에 분석: 기본 분석은 바로 보여 주고, AI가 있으면 리뷰·가격을 다 읽은 뒤 AI 분석으로 바꿈 */
  async function ensureAiSummary(force = false) {
    if (ctx.aiSumStatus === 'loading') return;
    if (!ctx.aiInfo) await loadAiInfo();
    if (!ctx.aiSum || ctx.aiSum.source === 'rules') ctx.aiSum = A.summarize(aiContext());
    if (!ctx.aiInfo || ctx.aiInfo.active === 'rules' || (ctx.aiSum.source !== 'rules' && !force)) {
      P.update('ask', askHtml(), bindAsk);
      return;
    }
    ctx.aiSumStatus = 'loading';
    P.update('ask', askHtml(), bindAsk);
    await poll(() => ctx.insightStatus === 'done' && ctx.priceStatus !== 'loading', (x) => x, 9000);
    const r = await U.send('AI_SUMMARY', { ctx: aiContext(), fresh: force }).catch(() => null);
    if (r && r.one_line) ctx.aiSum = r;
    ctx.aiSumStatus = 'done';
    P.update('ask', askHtml(), bindAsk);
  }

  function researchChips() {
    return M.researchChips({ product: ctx.product, cls: ctx.cls, site: ctx.site.id, rival: rivalBrand() });
  }

  // 상품명 첫 낱말이 브랜드가 아니라 '건조기용'·'대용량'처럼 흔한 말이면 경쟁 브랜드로 쓰지 않음
  const NOT_BRAND = /(용|형|식|개입|매입|대용량|국산|국내산|정품|무료|세트|증정|특가|할인|신상|리뉴얼|프리미엄|[0-9])$|^(\[|\(|1\+1|2\+1|당일|빠른|오늘|핫딜|best|new)/i;

  /** 비교해 볼 만한 다른 브랜드: 모은 상품들의 브랜드 중 2번 이상 나온 것 */
  function rivalBrand() {
    const brand = M.guessBrand(ctx.product);
    const counts = new Map();
    for (const i of (ctx.market && ctx.market.pool) || []) {
      const b = M.guessBrand(i);
      if (!b || b === brand || NOT_BRAND.test(b) || b.length > 10) continue;
      counts.set(b, (counts.get(b) || 0) + 1);
    }
    const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    return best && best[1] >= 2 ? best[0] : null;
  }

  /** 사기 전에 알아볼 것 — 검색창으로 보내지 않고 AI 상담 탭에서 바로 답함 (물어보면 '미리 알아봄'으로 기록) */
  function researchQuestions() {
    const rival = rivalBrand();
    return [
      { label: '단점이 뭐예요?', q: '이 상품의 단점은 뭐예요? 나쁜 리뷰를 근거로 알려 주세요.' },
      { label: '실제 써 본 후기 요약', q: '실제로 써 본 사람들의 후기를 좋은 점과 아쉬운 점으로 나눠서 요약해 주세요.' },
      ...(rival ? [{ label: `${rival}랑 비교하면?`, q: `${rival} 제품과 비교하면 어떤가요? 비교 후보에 있는 정보로 알려 주세요.` }] : []),
      { label: '더 싸거나 나은 상품 있어요?', q: '비슷한 상품 중에 더 싸거나 평점이 더 좋은 게 있어요?' },
      { label: '지금 사도 될까요?', q: '내 소비 성향과 위험도를 보고, 지금 사도 괜찮을지 알려 주세요.' },
    ];
  }

  function researchHtml() {
    const qs = researchQuestions();
    const web = researchChips().filter((c) => c.kind !== 'price').slice(0, 2);
    return `<div class="sg-chips">${qs.map((c, i) => `<button type="button" class="sg-chip" data-askq="${i}">${I('chat', { size: 14 })}${T.esc(c.label)}</button>`).join('')}</div>
      <p class="sg-sub" style="margin-top:6px">누르면 묻기 탭에서 바로 답해요. 물어본 것도 '미리 알아봄'으로 기록돼 위험도가 내려가요.</p>
      ${web.length ? `<p class="sg-sub">웹에서 직접 찾아보기: ${web.map((c, i) => `<a class="sg-link" data-chip="${i}" href="${T.esc(chipUrl(c))}">${T.esc(c.label)}${I('external', { size: 12 })}</a>`).join(' · ')}</p>` : ''}`;
  }

  function chipUrl(c) {
    if (ctx.site.researchInSite && c.kind !== 'price') return `/search.html?q=${encodeURIComponent(c.query)}&sg=verify`;
    if (ctx.site.researchInSite) return `/search.html?q=${encodeURIComponent(c.query)}`;
    return c.url;
  }

  function bindResearch(sec) {
    const qs = researchQuestions();
    sec.querySelectorAll('[data-askq]').forEach((b) => b.addEventListener('click', () => {
      const c = qs[Number(b.dataset.askq)];
      if (!c) return;
      U.send('LOG_SEARCH', { entry: { keyword: `${PR.cleanName(ctx.product.name, 3)} ${c.label}`, site: ctx.site.id, type: 'research', typeId: ctx.cls.type ? ctx.cls.typeId : null } }).catch(() => {});
      P.setTab('ask');
      ask(c.q);
    }));
    const chips = researchChips().filter((c) => c.kind !== 'price').slice(0, 2);
    sec.querySelectorAll('[data-chip]').forEach((a) => a.addEventListener('click', (e) => {
      const c = chips[Number(a.dataset.chip)];
      if (!c) return;
      e.preventDefault();
      U.send('LOG_SEARCH', { entry: { keyword: c.query, site: ctx.site.id, type: c.kind === 'price' ? 'search' : 'research', typeId: ctx.cls.type ? ctx.cls.typeId : null } }).catch(() => {});
      const url = chipUrl(c);
      if (ctx.site.researchInSite) location.href = url;
      else U.send('OPEN_URL', { url }).catch(() => window.open(url, '_blank'));
    }));
  }

  function bindLinks(sec) {
    sec.querySelectorAll('[data-link]').forEach((a) => a.addEventListener('click', (e) => {
      const href = a.getAttribute('href');
      if (!href || href === '#') return;
      e.preventDefault();
      if (href.startsWith('/')) location.href = href;
      else U.send('OPEN_URL', { url: href }).catch(() => window.open(href, '_blank'));
    }));
  }

  // ---- 리뷰
  async function loadReviews() {
    const p = ctx.product;
    ctx.insightStatus = 'loading';
    const cacheKey = `reviews:${p.key}`;
    let raw = await U.send('CACHE_GET', { key: cacheKey }).catch(() => null);
    ctx.insightError = null;
    if (!raw && ctx.site.fetchReviews) {
      // 실제 쇼핑몰은 사용자가 잠시 머문 뒤에만 가져옴 (쇼핑몰에 부담을 주지 않도록)
      if (ctx.site.id !== 'moa') await new Promise((r) => setTimeout(r, 2500));
      raw = await Promise.resolve(ctx.site.fetchReviews(p)).catch(() => null);
      if (raw && (raw.all.length || raw.low.length)) U.send('CACHE_SET', { key: cacheKey, data: raw, ttlMs: T.DAY }).catch(() => {});
      if (!raw && ctx.site.id !== 'naver') ctx.insightError = 'failed';
    }
    ctx.insight = raw ? R.analyze({ ...raw, rating: p.rating, reviewCount: p.reviewCount }, ctx.prof) : null;
    const seenReview = new Set();
    ctx.reviewsRaw = raw ? [...(raw.all || []), ...(raw.low || [])].filter((r) => {
      const k = r.id || `${r.rating}:${String(r.content || '').slice(0, 40)}`;
      if (seenReview.has(k)) return false;
      seenReview.add(k);
      return true;
    }) : [];
    ctx.insightStatus = 'done';
    computeRisk();
    P.update('reviews', reviewsHtml(), bindCharts);
    P.update('risk', riskHtml(), bindRisk);
    P.update('specs', specsHtml(), bindSpecs);
    P.setBadge(badge());
    if (!ctx.aiSum || ctx.aiSum.source === 'rules') {
      ctx.aiSum = A.summarize(aiContext());
      P.update('ask', askHtml(), bindAsk);
    }
    maybeAi();
    if (geminiOn()) runAiReviews({ auto: true });
  }

  // ---- 비슷한 상품 (내가 본 검색 결과·쇼핑몰 상품 목록)
  async function loadMarket() {
    let items = [];
    if (ctx.cls.type) items = await U.send('MARKET_GET', { typeId: ctx.cls.typeId }).catch(() => []);
    if (ctx.site.allItems) {
      const all = await ctx.site.allItems();
      items = [...items, ...all.filter((i) => K.classify({ name: i.name }).typeId === ctx.cls.typeId)];
    }
    setMarketPool(items);
    P.update('market', marketHtml(), bindMarket);
    P.update('research', researchHtml(), bindResearch);
    loadPrices();
  }

  /** 단위 가격 비교 기준: 지금 상품의 양(240매·2L·500g)으로 정한 '10매당' 같은 기준을 비슷한 상품에도 똑같이 */
  function unitOption() {
    const basis = SP.unitBasis(ctx.product.name);
    if (!basis) return null;
    return { of: (i) => { const r = SP.unitPrice(i.name, i.price, basis); return r ? r.value : null; }, label: basis.label };
  }

  /** 쇼핑몰 분류의 마지막 이름 (예: 건조기시트) — 비슷한 상품을 고르는 기준 */
  function categoryLeaf(p) {
    return [...categoryTrail(p)].reverse().find((c) => c && !/\d|인용|기타|전체|\//.test(c) && c.length <= 14) || '';
  }

  // 종류가 넓으면(세제·생활용품·캠핑 장비…) 같은 종류 안에서도 비슷한 상품만 골라 비교
  const BROAD_TYPE = /·|장비|용품|가전|액세서리|식품|의류|가구|스킨케어|메이크업|기구/;

  function setMarketPool(items) {
    const byKey = new Map([...((ctx.market && ctx.market.all) || []), ...items].map((i) => [i.key, i]));
    const all = [...byKey.values()];
    const pool = M.relevant(ctx.product, all, { leaf: categoryLeaf(ctx.product), broad: !ctx.cls.type || BROAD_TYPE.test(ctx.cls.type.label) });
    ctx.market = { ...M.compare({ ...ctx.product, typeId: ctx.cls.typeId }, pool, { unit: unitOption() }), pool, all };
    P.update('specs', specsHtml(), bindSpecs);
    autoPicks();
    P.update('compare', compareHtml(), bindCompare);
  }

  // ---- AI로 모든 쇼핑몰 가격 조사 (웹 검색, 버튼을 눌렀을 때만 — API 사용료가 들기 때문)
  /** 무료 등급 Gemini 키(웹 검색 불가)이고 Claude도 없으면 '웹 검색 가격 조사' 대신 보여 줄 안내 */
  function paidSearchNote() {
    const naver = ctx.state.naverApi && ctx.state.naverApi.enabled;
    return `<div class="sg-note info" data-paidonly><b>AI 웹 검색 가격 조사</b>는 결제를 등록한 Gemini 키(매달 5,000번 무료 검색)나 Claude 키에서만 돼요. 지금 키는 무료 등급이라, 소비가드가 모은 가격으로 <b>AI 가격 판단</b>과 아래 <b>가격 추세</b>의 변동 패턴을 보여 드려요.${naver ? '' : ' 무료로 더 많은 쇼핑몰(G마켓·SSG·롯데ON 등)과 비교하려면 설정에서 <b>네이버 쇼핑 키</b>(무료)를 넣어 보세요.'}</div>`;
  }

  function aiPricesHtml() {
    const ai = ctx.state.ai || {};
    if (ctx.aiPricesStatus === 'paid' || (!ctx.aiPrices && ctx.aiPricesStatus !== 'loading' && ai.geminiSearchBlocked && !ai.claude)) return paidSearchNote();
    if (ctx.aiPricesStatus === 'loading') return '<p class="sg-loading">AI가 여러 쇼핑몰을 웹에서 찾는 중… (1분 정도 걸릴 수 있어요)</p>';
    if (ctx.aiPricesStatus === 'error') return `<p class="sg-sub">AI 가격 조사를 하지 못했어요: ${T.esc(ctx.aiPricesError || '')}</p><button type="button" class="sg-btn ghost block" data-aiprice>다시 시도</button>`;
    const r = ctx.aiPrices;
    if (!r) return `<button type="button" class="sg-btn ghost block" data-aiprice style="margin-top:6px">${I('search')}AI로 모든 쇼핑몰 가격 조사</button><p class="sg-sub">웹 검색으로 쿠팡·G마켓·SSG·다나와 등까지 찾아봐요. API 사용료가 들어요 (검색 최대 4번).</p>`;
    const p = ctx.product;
    const rows = [...r.offers].sort((a, b) => (b.same - a.same) || a.price - b.price).slice(0, 6).map((o) => {
      const diff = o.price - p.price;
      return `<li><a class="sg-alt" data-link href="${T.esc(o.url || '#')}"><span class="t"><span class="sg-site">${T.esc(o.mall)}</span>${T.esc(T.truncate(o.name, 36))}<span>${o.same ? 'AI: 같은 상품' : 'AI: 비슷한 상품'}</span></span><span class="p">${T.won(o.price)}<small class="${diff < 0 ? 'down' : 'up'}">${diff === 0 ? '같음' : `${diff < 0 ? '-' : '+'}${T.won(Math.abs(diff))}`}</small></span></a></li>`;
    }).join('');
    return `<h4 class="sg-mini">AI 웹 검색 결과</h4><p class="sg-sub">${T.esc(r.summary || '')}</p>${rows ? `<ul class="sg-list sg-offers">${rows}</ul>` : ''}<p class="sg-sub">검색 ${r.searches || 0}번 · 참고한 페이지 ${(r.sources || []).length}개 · AI가 찾은 가격이라 틀릴 수 있어요. 결제 전에 쇼핑몰에서 확인하세요.</p>`;
  }

  async function runAiPrices() {
    if (ctx.aiPricesStatus === 'loading') return;
    ctx.aiPricesStatus = 'loading';
    P.update('market', marketHtml(), bindMarket);
    const p = ctx.product;
    const res = await U.send('AI_PRICES', { product: { key: p.key, site: p.site, name: p.name, price: p.price } }).catch((e) => ({ ok: false, error: e.message }));
    if (res && res.ok) {
      ctx.aiPrices = res;
      ctx.aiPricesStatus = 'done';
      // AI가 같은 상품이라고 한 가격을 다른 쇼핑몰 가격에 더해 다시 판단 (터무니없는 값은 제외)
      const extra = res.offers.filter((o) => o.same && o.price >= p.price * 0.35 && o.price <= p.price * 3);
      const lk = ctx.priceLookup || {};
      const offers = [...(lk.offers || []), ...extra].sort((a, b) => a.price - b.price);
      ctx.priceInfo = PR.analyze({ price: p.price, listPrice: p.listPrice, points: historyPoints(), offers, site: p.site });
      computeRisk();
      P.update('risk', riskHtml(), bindRisk);
      P.update('specs', specsHtml(), bindSpecs);
      P.update('trend', trendHtml(), bindTrend);
      P.setBadge(badge());
      P.setTabDot('compare', !!ctx.priceInfo.cheaper);
    } else {
      ctx.aiPricesStatus = res && res.needsPaid ? 'paid' : 'error';
      ctx.aiPricesError = res && res.error;
    }
    P.update('market', marketHtml(), bindMarket);
  }

  function bindMarket(sec) {
    bindLinks(sec);
    C.bind(sec);
    const b = sec.querySelector('[data-aiprice]');
    if (b) b.addEventListener('click', () => runAiPrices());
  }

  // ---- 가격 기록 + 다른 쇼핑몰 같은 상품 (11번가 검색·네이버 쇼핑 API·내가 본 검색 결과)
  async function loadPrices() {
    const p = ctx.product;
    if (!p.price) return;
    await U.send('PRICE_RECORD', { item: { key: p.key, site: p.site, name: p.name, price: p.price, url: p.url, variant: p.variant ? `opt:${p.variant}` : 'page', reviewCount: p.reviewCount || null } }).catch(() => {});
    ctx.priceStatus = 'loading';
    P.update('market', marketHtml(), bindMarket);
    P.update('specs', specsHtml(), bindSpecs);
    // 실제 쇼핑몰은 잠시 머문 뒤에만 다른 쇼핑몰을 찾아봄 (상품을 빠르게 넘겨 볼 때 요청이 쌓이지 않도록)
    if (ctx.site.id !== 'moa') await new Promise((r) => setTimeout(r, 2000));
    const res = await U.send('PRICE_LOOKUP', {
      product: { key: p.key, site: p.site, name: p.name, price: p.price },
      typeId: ctx.cls.type ? ctx.cls.typeId : null,
      external: ctx.site.id !== 'moa', // 시연용 쇼핑몰의 지어낸 상품은 실제 쇼핑몰에서 찾지 않음
      poolQuery: compareQuery(p, ctx.cls), // 11번가 상품은 이 말(쇼핑몰 분류 이름 등)로 비슷한 상품을 찾음
    }).catch(() => null);
    ctx.priceLookup = res || { history: null, offers: [], pool: [], sources: {} };
    ctx.priceInfo = PR.analyze({ price: p.price, listPrice: p.listPrice, points: historyPoints(), offers: (res && res.offers) || [], site: p.site });
    ctx.priceStatus = 'done';
    // 다른 쇼핑몰 검색 결과 중 같은 종류는 '비슷한 상품' 비교에도 씀
    const sameType = ((res && res.pool) || []).filter((i) => K.classify({ name: i.name }).typeId === ctx.cls.typeId);
    if (sameType.length) setMarketPool(sameType);
    computeRisk();
    P.update('market', marketHtml(), bindMarket);
    P.update('trend', trendHtml(), bindTrend);
    P.update('risk', riskHtml(), bindRisk);
    P.update('specs', specsHtml(), bindSpecs);
    P.update('compare', compareHtml(), bindCompare);
    P.update('research', researchHtml(), bindResearch);
    P.setBadge(badge());
    P.setTabDot('compare', !!ctx.priceInfo.cheaper);
    if (geminiOn()) runAiPrice({ auto: true });
  }

  // ---- Claude 결제 질문 준비 (Claude를 켰을 때만: 결제 확인 질문을 상품에 맞게 만들어 둠)
  function aiHtml() {
    if (ctx.aiStatus === 'loading') return '<p class="sg-loading">AI가 상품과 리뷰를 분석하는 중…</p>';
    if (ctx.aiStatus === 'error') return `<p class="sg-sub">AI 분석을 하지 못했어요: ${T.esc(ctx.aiError || '')}</p><button type="button" class="sg-btn ghost" data-ai>다시 시도</button>`;
    if (!ctx.ai) return `<p class="sg-sub">결제 버튼을 누르면 물어볼 확인 질문을 AI가 이 상품에 맞게 만들어 둬요.</p><button type="button" class="sg-btn ghost" data-ai>${I('sparkle')}AI로 분석하기</button>`;
    const a = ctx.ai;
    return `
      <p><b>${T.esc(a.product_type)}</b> · ${T.esc(a.core_value)}</p>
      <ul class="sg-list" style="margin-top:8px">${(a.drawbacks || []).map((d) => `<li><b>${T.esc(d.point)}</b><span class="sg-sub">${T.esc(d.evidence)}</span></li>`).join('')}</ul>
      <p class="sg-sub" style="margin-top:6px">질문: ${T.esc(a.question)}</p>`;
  }

  function bindAi(sec) {
    const b = sec.querySelector('[data-ai]');
    if (b) b.addEventListener('click', () => runAi());
  }

  function maybeAi() {
    // 주의 이상일 때만 미리 분석 (결제 확인 질문을 더 정확하게)
    if (ctx.state.ai && ctx.state.ai.enabled && ctx.risk.score >= E.CONFIG.CAUTION_MIN) runAi();
  }

  async function runAi() {
    if (ctx.aiStatus === 'loading' || ctx.ai) return ctx.ai;
    ctx.aiStatus = 'loading';
    P.update('ai', aiHtml(), bindAi);
    const p = ctx.product;
    const res = await U.send('AI_ANALYZE', { product: { key: p.key, name: p.name, price: p.price, listPrice: p.listPrice, categoryPath: p.categoryPath, brand: p.brand, rating: p.rating, reviewCount: p.reviewCount }, insight: ctx.insight, tags: ctx.risk.tags }).catch((e) => ({ ok: false, error: e.message }));
    if (res && res.ok) {
      ctx.ai = res.data;
      ctx.aiStatus = 'done';
    } else {
      ctx.aiStatus = 'error';
      ctx.aiError = res && res.error;
    }
    P.update('ai', aiHtml(), bindAi);
    return ctx.ai;
  }

  // ---- 가격·수량 변경 감지 (옵션을 바꾸면 다시 계산)
  let changeObserver = null;
  let lastCheck = 0;
  function watchChanges() {
    if (changeObserver) return;
    let t = null;
    changeObserver = new MutationObserver(() => {
      if (t || !ctx.product) return;
      t = setTimeout(async () => {
        t = null;
        if (document.hidden || Date.now() - lastCheck < 1500 || !ctx.product || ctx.page !== 'product') return;
        lastCheck = Date.now();
        rescanSpecsIfNeeded();
        const fresh = await Promise.resolve(ctx.site.extractProduct()).catch(() => null);
        // 주소는 그대로인데 다른 상품으로 바뀐 경우(일부 쇼핑몰의 '다른 상품 보기')도 처음부터 다시
        if (fresh && fresh.key && fresh.name && fresh.price && fresh.key !== ctx.product.key) {
          navigate();
          return;
        }
        if (!fresh || fresh.key !== ctx.product.key) return;
        // 와우 회원 가격으로 계산 중이면 화면의 일반할인가와 비교
        const cur = ctx.product.memberPriced ? ctx.product.regularPrice : ctx.product.price;
        if (fresh.price !== cur || fresh.qty !== ctx.product.qty) {
          ctx.product = {
            ...ctx.product, price: fresh.price || cur, listPrice: fresh.listPrice, qty: fresh.qty,
            wowPrice: fresh.wowPrice, wowRate: fresh.wowRate, wowUnitText: fresh.wowUnitText, unitText: fresh.unitText, discountPct: fresh.discountPct, memberPriced: false,
          };
          applyMembership(ctx.product);
          computeRisk();
          P.update('product', productHtml(), bindProduct);
          P.update('risk', riskHtml(), bindRisk);
          P.update('specs', specsHtml(), bindSpecs);
          P.update('trend', trendHtml(), bindTrend);
          P.setBadge(badge());
        }
      }, 800);
    });
    changeObserver.observe(document.body, { childList: true, subtree: true, characterData: true });
  }

  // ================================================================== 검색 화면
  async function runSearch() {
    const site = ctx.site;
    const q = (site.searchQuery() || '').trim();
    if (!q) return;
    const research = T.isResearchQuery(q) || new URL(location.href).searchParams.get('sg') === 'verify';
    const qcls = K.classify({ name: T.stripResearchWords(q) });
    U.send('LOG_SEARCH', { entry: { keyword: q, site: site.id, url: location.href, type: research ? 'research' : 'search', typeId: qcls.type ? qcls.typeId : null } }).catch(() => {});

    const results = (await poll(() => site.extractSearchResults(), (r) => r && r.length >= 3, 7000)) || [];

    // 검색 결과를 종류별로 모아 가격 비교에 사용
    const byType = new Map();
    for (const it of results) {
      const c = K.classify({ name: it.name });
      const typeId = c.type ? c.typeId : qcls.type ? qcls.typeId : null;
      if (!typeId) continue;
      if (!byType.has(typeId)) byType.set(typeId, []);
      byType.get(typeId).push(it);
    }
    let collected = 0;
    for (const [typeId, items] of byType) {
      const r = await U.send('MARKET_ADD', { typeId, items }).catch(() => null);
      if (typeId === qcls.typeId && r) collected = r.count;
    }

    const chips = M.researchChips({ query: q, cls: qcls, site: site.id });
    const sections = [
      { id: 'logged', html: research
        ? `<p class="sg-line">${I('check-circle')}<span><b>'${T.esc(q)}'</b> — 후기·단점을 알아보는 검색이에요. '미리 알아봄'으로 기록했어요.</p>`
        : `<p><b>'${T.esc(q)}'</b> 검색을 기록했어요. 결제할 때 '미리 알아봤는지'에 반영돼요.</p>` },
      { id: 'chips', title: '바로 사기 전에 검색해 보세요', html: `<div class="sg-chips">${chips.map((c, i) => `<a class="sg-chip" data-chip="${i}" href="#">${I(c.kind === 'price' ? 'tag' : 'search', { size: 14 })}${T.esc(c.label)}</a>`).join('')}</div>`,
        onMount: (sec) => sec.querySelectorAll('[data-chip]').forEach((a) => a.addEventListener('click', (e) => {
          e.preventDefault();
          const c = chips[Number(a.dataset.chip)];
          U.send('LOG_SEARCH', { entry: { keyword: c.query, site: site.id, type: c.kind === 'price' ? 'search' : 'research', typeId: qcls.type ? qcls.typeId : null } }).catch(() => {});
          const url = site.researchInSite ? `/search.html?q=${encodeURIComponent(c.query)}${c.kind === 'price' ? '' : '&sg=verify'}` : c.url;
          if (site.researchInSite) location.href = url;
          else U.send('OPEN_URL', { url }).catch(() => window.open(url, '_blank'));
        })) },
      { id: 'market', title: '가격 비교용으로 모은 상품', html: `<p class="sg-sub">이 화면의 상품 ${results.length}개를 모았어요${qcls.type ? ` (${T.esc(qcls.type.label)} 누적 ${collected}개)` : ''}. 상품 화면에서 "비싼 편인지", "더 싼 대안"을 알려 드릴 때 써요.</p>` },
    ];
    if (site.researchSummary && research) {
      const summary = await site.researchSummary(q);
      if (summary.length) {
        sections.splice(1, 0, { id: 'summary', title: '사기 전에 알아둘 점', html: `<ul class="sg-list">${summary.map((s) => `<li><b>${T.esc(s.name)}</b>${s.drawbacks.map((d) => `<div>· 단점: ${T.esc(d)}</div>`).join('')}${s.lowReviews.map((r) => `<div class="sg-quote">"${T.esc(r)}"</div>`).join('')}</li>`).join('')}</ul>` });
      }
    }
    const meta = ctx.state.meta || {};
    if (!meta.searchIntro) U.send('SET_META', { meta: { searchIntro: true } }).catch(() => {});
    await P.show({ title: research ? '알아보는 중' : '검색', badge: { label: research ? '알아봄' : '기록됨' }, autoOpen: research || !meta.searchIntro, sections });
  }

  // ================================================================== 홈 화면
  async function runHome() {
    const db = ctx.state.db;
    const recs = E.homeRecommendations(db.purchases);
    const spent = E.monthSpent(db.purchases);
    const list = recs.map((r) => `<li><b>${T.esc(r.label)}</b>${T.esc(r.message)}<div class="sg-chips" style="margin-top:6px"><a class="sg-chip" data-link href="${T.esc(ctx.site.researchInSite ? `/search.html?q=${encodeURIComponent(M.cleanName(r.name, 3))}` : M.siteSearchUrl(ctx.site.id, M.cleanName(r.name, 4)))}">다시 사러 가기</a></div></li>`).join('');
    const budget = db.budget ? `<p>이번 달 <b>${T.won(spent)}</b> / ${T.won(db.budget)} · 남은 예산 <b>${T.won(Math.max(0, db.budget - spent))}</b></p>` : `<p>이번 달 쓴 돈 <b>${T.won(spent)}</b></p>`;
    await P.show({
      title: '오늘의 쇼핑',
      badge: { label: recs.length ? `재구매 ${recs.length}` : '예산' },
      autoOpen: recs.length > 0 && !sessionStorage.getItem('sg_home_seen'),
      sections: [
        { id: 'needs', title: '특가보다 먼저, 지금 필요한 것', html: list ? `<ul class="sg-list">${list}</ul>` : `<p class="sg-sub">${db.purchases.length ? '지금 다시 살 때가 된 소모품은 없어요. 계획했던 물건부터 확인해 보세요.' : '구매 기록을 불러오면 다시 살 때가 된 물건을 알려 드려요.'}</p>`, onMount: bindLinks },
        { id: 'budget', title: '예산', html: budget },
      ],
    });
    sessionStorage.setItem('sg_home_seen', '1');
  }

  // ================================================================== 결제 화면
  async function runCheckout() {
    if (ctx.site.checkoutProduct) {
      // 모아마켓처럼 결제 화면에서 상품을 알 수 있는 경우: 상품 화면과 같은 미리보기
      const p = await U.waitFor(() => document.querySelector('#checkout-root[data-product-id]'), 5000) && (await ctx.site.checkoutProduct());
      if (p) {
        ctx.product = p;
        ctx.cls = K.classify({ name: p.name, categoryPath: p.categoryPath });
        ctx.prof = K.profile(ctx.cls);
        computeRisk();
        await P.show({ title: '결제 전 확인', badge: badge(), autoOpen: ctx.risk.score >= E.CONFIG.CAUTION_MIN, sections: [
          { id: 'product', title: '결제할 상품', html: productHtml() },
          { id: 'risk', title: '지금 결제하면', html: riskHtml(), onMount: bindRisk },
          { id: 'reviews', title: '좋은 리뷰 vs 나쁜 리뷰', html: reviewsHtml(), onMount: bindCharts },
        ] });
        loadReviews();
        new MutationObserver(() => {
          const q = Number((document.querySelector('#checkout-root') || {}).dataset?.qty || 1);
          if (q !== ctx.product.qty) {
            ctx.product = { ...ctx.product, qty: q };
            computeRisk();
            P.update('risk', riskHtml(), bindRisk);
            P.setBadge(badge());
          }
        }).observe(document.querySelector('#checkout-root'), { attributes: true, attributeFilter: ['data-qty'] });
        return;
      }
    }
    const pend = ctx.state.db.pending;
    if (pend && pend.site === ctx.site.id && Date.now() - pend.ts < PENDING_MS) {
      await P.show({ title: '결제 전 확인', badge: { label: '확인됨' }, autoOpen: false, sections: [{ id: 'ok', html: `<p class="sg-line">${I('check-circle')}<span>상품 화면에서 확인한 구매예요: <b>${T.esc(T.truncate(pend.name, 40))}</b> (${T.won(pend.price * (pend.qty || 1))}, 위험도 ${pend.score}점)</p>` }] });
    }
  }

  // ================================================================== 주문 완료
  async function runComplete() {
    if (ctx.site.id === 'moa') return; // 모아마켓은 쇼핑몰이 보내는 결제 완료 신호로 기록
    const st = await refreshState();
    const pend = st.db.pending;
    if (!pend || pend.site !== ctx.site.id || Date.now() - pend.ts > 2 * PENDING_MS || !pend.paid) return;
    await U.send('ADD_PURCHASE', { order: { key: pend.key, name: pend.name, price: pend.price, qty: pend.qty || 1, site: pend.site, orderedAt: Date.now(), orderId: `${pend.site}-${pend.key}-${new Date().toISOString().slice(0, 16)}` }, source: 'site' }).catch(() => {});
    U.toast(`구매 기록에 추가했어요: ${T.truncate(pend.name, 30)}`);
  }

  // ================================================================== 주문내역 가져오기
  async function runOrders() {
    const site = ctx.site;
    const found = await U.waitFor(() => {
      const list = site.orderHistory ? site.orderHistory() : [];
      return list.length ? list : null;
    }, 8000) || [];
    const known = new Set(ctx.state.db.purchases.map((o) => `${T.normalize(o.name)}|${o.price}`));
    const fresh = found.filter((o) => !known.has(`${T.normalize(o.name)}|${o.price}`));
    await P.show({
      title: '구매 기록 가져오기',
      badge: { label: fresh.length ? `주문 ${fresh.length}` : '주문내역' },
      autoOpen: fresh.length > 0,
      sections: [{
        id: 'import',
        html: fresh.length
          ? `<p>이 화면에서 아직 기록되지 않은 주문 <b>${fresh.length}건</b>을 찾았어요. 구매 기록으로 가져오면 '평소 구매 습관'을 정확히 판단할 수 있어요.</p><button type="button" class="sg-btn block" style="margin-top:10px" data-import>확인하고 가져오기</button><p class="sg-sub" style="margin-top:6px">더 오래된 주문은 화면을 넘긴 뒤 다시 누르면 돼요.</p>`
          : `<p class="sg-sub">${found.length ? '이 화면의 주문은 이미 모두 기록되어 있어요.' : '이 화면에서 주문을 찾지 못했어요. 로그인 후 주문 목록이 보이면 아래 버튼을 눌러 주세요.'}</p><button type="button" class="sg-btn ghost block" style="margin-top:10px" data-rescan>다시 찾기</button>`,
        onMount: (sec) => {
          const b = sec.querySelector('[data-import]');
          if (b) b.addEventListener('click', () => importDialog(fresh));
          const r = sec.querySelector('[data-rescan]');
          if (r) r.addEventListener('click', () => runOrders());
        },
      }],
    });
  }

  async function importDialog(orders) {
    const { el } = await U.mount('import');
    const box = U.html(`<div class="sg-backdrop"><div class="sg-dialog" role="dialog" aria-modal="true" aria-labelledby="sg-imp-title">
      <div class="sg-dialog-top"><span class="sg-mark">${I('brand', { size: 20 })}소비가드<small class="sg-sub" style="font-weight:600;margin-left:2px">구매 기록 가져오기</small></span><button type="button" class="sg-x" aria-label="닫기">${I('x', { size: 18 })}</button></div>
      <div class="sg-q" id="sg-imp-title">가져올 주문을 확인해 주세요</div>
      <p class="sg-sub">화면 글자로 찾은 것이라 틀릴 수 있어요. 아닌 것은 체크를 빼 주세요.</p>
      <ul class="sg-check-list">${orders.map((o, i) => `<li><label><input type="checkbox" data-i="${i}" checked><span><b>${T.esc(T.truncate(o.name, 50))}</b><br><span class="sg-sub">${T.won(o.price)}${o.qty > 1 ? ` × ${o.qty}` : ''} · ${new Date(o.orderedAt).toLocaleDateString('ko-KR')}</span></span></label></li>`).join('')}</ul>
      <div class="sg-actions"><button type="button" class="sg-btn ghost grow" data-act="cancel">취소</button><button type="button" class="sg-btn grow" data-act="ok">선택한 주문 가져오기</button></div>
    </div></div>`);
    el.append(box);
    const close = () => U.unmount('import');
    box.querySelector('.sg-x').addEventListener('click', close);
    box.querySelector('[data-act="cancel"]').addEventListener('click', close);
    box.querySelector('[data-act="ok"]').addEventListener('click', async () => {
      const picked = [...box.querySelectorAll('input[type="checkbox"]')].filter((c) => c.checked).map((c) => orders[Number(c.dataset.i)]);
      const r = await U.send('IMPORT_ORDERS', { orders: picked, source: `import-${ctx.site.id}` }).catch(() => null);
      close();
      U.toast(r ? `구매 기록 ${r.added}건을 가져왔어요 (전체 ${r.total}건)` : '가져오지 못했어요');
      await refreshState();
      runOrders();
    });
  }

  // ================================================================== 결제 가드 판단
  async function onGuardedClick(kind, el) {
    const st = await refreshState();
    if (!st || !st.loggedIn || st.db.settings.sites[ctx.site.id] === false) return 'proceed';
    if (kind === 'buy') return decideForProduct();
    if (ctx.site.checkoutProduct && ctx.product) return decideForProduct();
    const pend = st.db.pending;
    if (pend && pend.site === ctx.site.id && Date.now() - pend.ts < PENDING_MS && pend.outcome && pend.outcome !== 'blocked') {
      await U.send('SET_PENDING', { pending: { ...pend, paid: true } }).catch(() => {});
      U.toast('상품 화면에서 확인한 구매예요. 결제를 진행해요.');
      return 'proceed';
    }
    return decideForCheckout();
  }

  async function decideForProduct() {
    if (!ctx.product) {
      const p = await Promise.resolve(ctx.site.extractProduct()).catch(() => null);
      if (!p) return 'proceed';
      ctx.product = p;
      ctx.cls = K.classify({ name: p.name, categoryPath: p.categoryPath });
      ctx.prof = K.profile(ctx.cls);
    } else {
      const fresh = await Promise.resolve(ctx.site.extractProduct ? ctx.site.extractProduct() : null).catch(() => null);
      if (fresh && fresh.key === ctx.product.key) ctx.product = { ...ctx.product, price: fresh.price || ctx.product.price, qty: fresh.qty || ctx.product.qty };
      if (ctx.site.checkoutProduct) {
        const cp = await ctx.site.checkoutProduct().catch(() => null);
        if (cp) ctx.product = { ...ctx.product, qty: cp.qty };
      }
    }
    computeRisk(false);
    const decision = await decide(ctx.product, ctx.risk);
    computeRisk();
    return decision;
  }

  async function decideForCheckout() {
    const co = ctx.site.extractCheckout ? ctx.site.extractCheckout() : { total: null, names: [] };
    if (!co.total) {
      U.toast('소비가드: 결제 금액을 읽지 못해 이번 결제는 확인하지 못했어요.');
      return 'proceed';
    }
    const name = co.names.length ? (co.names.length > 1 ? `${co.names[0]} 외 ${co.names.length - 1}건` : co.names[0]) : '장바구니 상품';
    const product = { key: `${ctx.site.id}:checkout:${co.total}`, site: ctx.site.id, name, price: co.total, qty: 1, categoryPath: [] };
    const cls = K.classify({ name: co.names.join(' ') });
    const risk = E.computeRisk({ product, cls, db: ctx.state.db, dwellMs: 30 * 60 * 1000 });
    return decide(product, risk);
  }

  async function decide(product, risk) {
    const db = ctx.state.db;
    const hold = db.holds[product.key] && db.holds[product.key] > Date.now() ? db.holds[product.key] : null;
    const base = { key: product.key, site: product.site, name: product.name, price: product.price, qty: product.qty || 1, score: risk.score, level: risk.level.key, items: riskItems(risk) };
    if (!hold && risk.level.key === 'safe') {
      // 결제를 진행하면 페이지가 바로 넘어가므로 기록을 먼저 저장한 뒤 진행
      await Promise.all([
        U.send('ADD_DECISION', { decision: { ...base, outcome: 'safe' } }).catch(() => {}),
        U.send('SET_PENDING', { pending: { ...base, outcome: 'safe', paid: ctx.page !== 'product' } }).catch(() => {}),
      ]);
      U.toast(`안심 ${risk.score}점 · 계획적인 구매로 보여요. 결제를 진행해요.`);
      return 'proceed';
    }
    let ai = ctx.ai;
    if (!ai && ctx.state.ai && ctx.state.ai.enabled && product === ctx.product) {
      ai = await Promise.race([runAi(), new Promise((r) => setTimeout(() => r(null), 6000))]);
    }
    const res = await D.open({
      product, risk, insight: product === ctx.product ? ctx.insight : null, ai,
      aiEnabled: !!(ctx.state.ai && ctx.state.ai.enabled),
      holdUntil: hold, holdMinutes: db.settings.holdMinutes || 3,
    });
    if (res.action === 'proceed') {
      const outcome = res.answer ? (res.final && res.final.afterHold ? 'after-hold' : 'released') : risk.level.key === 'caution' ? 'caution-accepted' : 'after-hold';
      await Promise.all([
        U.send('ADD_DECISION', { decision: { ...base, outcome, answerScore: res.answer ? res.answer.score : null, finalScore: res.final ? res.final.score : null } }).catch(() => {}),
        U.send('SET_PENDING', { pending: { ...base, outcome, paid: ctx.page !== 'product' } }).catch(() => {}),
      ]);
      return 'proceed';
    }
    if (res.action === 'skip') {
      const r = await U.send('ADD_SAVING', { saving: { key: product.key, name: product.name, amount: product.price * (product.qty || 1) } }).catch(() => null);
      U.send('ADD_DECISION', { decision: { ...base, outcome: 'skipped' } }).catch(() => {});
      if (r) D.celebrate(product.price * (product.qty || 1), r.total, r.count);
      return 'block';
    }
    U.send('ADD_DECISION', { decision: { ...base, outcome: res.final && !res.final.released ? 'held' : 'closed' } }).catch(() => {});
    if (product === ctx.product) {
      await refreshState();
      P.update('risk', riskHtml(), bindRisk);
    }
    return 'block';
  }

  function onCart() {
    if (!ctx.product || !ctx.state || !ctx.state.loggedIn) return;
    const p = ctx.product;
    U.send('LOG_CART', { item: { key: p.key, name: p.name, price: p.price, site: p.site } }).catch(() => {});
    U.toast('장바구니에 담아 두고 하루 뒤에 다시 보면 충동구매가 줄어요. 담아 둔 시간도 "미리 알아봄"으로 기록돼요.', 4500);
  }

  async function run() {
    const page = ctx.page;
    if (page === 'product') return runProduct();
    if (page === 'search') return runSearch();
    if (page === 'home') return runHome();
    if (page === 'checkout' || page === 'cart') return runCheckout();
    if (page === 'complete') return runComplete();
    if (page === 'orders') return runOrders();
    return null;
  }

  // ---- 새로고침 없이 화면이 바뀔 때 (네이버 스마트스토어·쇼핑 검색처럼 주소만 바꾸는 쇼핑몰)
  //  같은 상품의 옵션만 바뀐 것(쿠팡 itemId 등)이면 그대로 두고(가격은 watchChanges가 다시 읽음), 다른 상품·다른 화면이면 처음부터
  let navBusy = false;
  let navAgain = false;
  async function navigate() {
    if (navBusy) {
      navAgain = true;
      return;
    }
    navBusy = true;
    try {
      const page = ctx.site.pageType();
      if (page === 'product' && ctx.page === 'product' && ctx.product) {
        const fresh = await poll(() => ctx.site.extractProduct(), (r) => r && r.name && r.price, 6000);
        if (!fresh || !fresh.key || fresh.key === ctx.product.key) return;
      }
      const keep = { site: ctx.site, state: ctx.state };
      for (const k of Object.keys(ctx)) delete ctx[k];
      Object.assign(ctx, freshCtx(), keep, { page });
      specRescans = 0;
      lastTableCount = 0;
      buttonCache = { at: 0, list: [] };
      U.unmount('panel');
      U.unmount('decision');
      await refreshState();
      await run();
    } catch (e) {
      console.warn('[소비가드] 화면 전환 처리 중 오류', e);
    } finally {
      navBusy = false;
      if (navAgain) {
        navAgain = false;
        navigate();
      }
    }
  }

  return { init, run, navigate, onGuardedClick, onCart, ctx };
})();
