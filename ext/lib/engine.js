// 소비가드 판단 엔진 v8 (설계도 v6.7 + 실제 쇼핑몰용 신호 + 개인 맞춤)
// 화면(DOM)·크롬 API에 의존하지 않는 순수 계산 함수 모음.
//
// 위험도 = 여러 신호의 점수 합 (0~100)
//   미리 알아봤는지 · 평소 구매 습관 · 결제 속도 · 마케팅 압박 · 예산 · 시간대 · 연속 결제 · 리뷰 평가
//   + (v8) 나의 약한 부분(가입할 때 고른 특징) · 이 종류를 산 뒤 후회 · 모으는 돈 · 가격 판단(가격 기록·다른 쇼핑몰)
// 각 신호 점수에 '개인 가중치'(기본 1, 0.5~2)를 곱함. 가중치는 구매 후 만족도 답변("괜히 샀어요" 등)으로 배움:
//   후회 확률 = σ(b + Σ 가중치ᵢ × 4 × 기본점수ᵢ/100) 을 온라인 로지스틱 회귀로 맞춤 (기본값 쪽으로 당기는 규제 포함)
// 등급: 0~39 안심 / 40~69 주의(표시만) / 70~100 위험(결제 일시 보류 + 목적 질문)
globalThis.SGEngine = (() => {
  const T = globalThis.SGText;
  const K = globalThis.SGKB;
  const P = globalThis.SGProfile;
  const DAY = T.DAY;
  const HOUR = 60 * 60 * 1000;

  const CONFIG = {
    SEARCH_WINDOW_DAYS: 7,       // 결제 전 사전 검색을 찾는 기간
    COLD_START_MIN_SEARCHES: 3,  // 누적 검색이 이보다 적으면 '기록 쌓는 중'(콜드스타트)
    MIN_HISTORY: 3,              // 구매 습관을 판단하려면 필요한 최소 구매 기록 수
    FAMILIAR_MIN_COUNT: 2,       // '자주 사던 종류' 기준
    SAFE_RATIO: 1.5,             // 평소 1회 금액(P_base)의 150% 이내
    DANGER_RATIO: 2.0,           // 200% 초과
    CAUTION_MIN: 40,
    DANGER_MIN: 70,
    PASS_RATIONALITY: 70,        // 답변 점수가 이 이상이면 보류 해제
    DUPLICATE_DAYS: 90,          // 같은 종류(소모품 제외)를 이 기간 안에 또 사면 '중복 구매'
    SMALL_AMOUNT: 10000,         // 이보다 싼 결제는 '안심' 이상으로 올리지 않음 (예산 초과 제외)
    MEDIUM_AMOUNT: 30000,        // 이보다 싼 결제는 결제를 막지 않음 (최대 '주의')
  };

  function levelOf(score) {
    if (score >= CONFIG.DANGER_MIN) return { key: 'danger', label: '위험', desc: '결제를 잠시 멈췄어요' };
    if (score >= CONFIG.CAUTION_MIN) return { key: 'caution', label: '주의', desc: '한 번 더 생각해 보세요 (결제는 가능)' };
    return { key: 'safe', label: '안심', desc: '계획적인 구매로 보여요' };
  }

  // ---------------------------------------------------------------- 기록 정리
  /** 구매 기록 → 그룹별/종류별 통계 (중간값 기준이라 큰 지출 한 번에 휘둘리지 않음) */
  function buildBaseline(purchases) {
    const byGroup = {};
    const byType = {};
    for (const o of purchases || []) {
      const cls = o.typeId ? { typeId: o.typeId, group: o.group } : K.classify({ name: o.name, categoryPath: o.categoryPath || (o.category ? [o.category] : []) });
      const group = o.group || cls.group;
      const g = (byGroup[group] ||= { group, count: 0, prices: [], dates: [] });
      g.count += 1;
      g.prices.push(Number(o.price) || 0);
      g.dates.push(o.orderedAt);
      const t = (byType[cls.typeId] ||= { typeId: cls.typeId, count: 0, dates: [], names: [] });
      t.count += 1;
      t.dates.push(o.orderedAt);
      t.names.push(o.name);
    }
    for (const g of Object.values(byGroup)) {
      g.pBase = Math.round(T.median(g.prices.filter((p) => p > 0)) || 0);
      g.lastAt = Math.max(...g.dates);
      g.familiar = g.count >= CONFIG.FAMILIAR_MIN_COUNT;
    }
    for (const t of Object.values(byType)) {
      const d = [...t.dates].sort((a, b) => a - b);
      t.lastAt = d[d.length - 1];
      t.lastName = t.names[t.dates.indexOf(t.lastAt)] || t.names[t.names.length - 1];
      t.cycleDays = d.length >= 2 ? Math.round((d[d.length - 1] - d[0]) / (d.length - 1) / DAY) : null;
    }
    return { byGroup, byType, total: (purchases || []).length };
  }

  function monthSpent(purchases, now = Date.now()) {
    const d = new Date(now);
    const start = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
    return (purchases || [])
      .filter((o) => o.orderedAt >= start && o.orderedAt <= now)
      .reduce((s, o) => s + (Number(o.price) || 0) * (o.qty || 1), 0);
  }

  /** 이 상품과 관련된 최근 검색 */
  function relatedSearches(logs, product, cls, now = Date.now()) {
    const since = now - CONFIG.SEARCH_WINDOW_DAYS * DAY;
    return (logs || []).filter((l) => {
      if (l.ts < since) return false;
      if (cls && cls.type && l.typeId === cls.typeId) return true;
      const q = T.stripResearchWords(l.keyword);
      if (!q) return false;
      return T.coverage(q, product.name) >= 0.6 || T.similarity(q, product.name) >= 0.35;
    });
  }

  function isColdStart(db) {
    return ((db && db.searchLogs) || []).length < CONFIG.COLD_START_MIN_SEARCHES;
  }

  // ---------------------------------------------------------------- 구매 후 만족도
  const RATING_LABEL = { good: 0, meh: 0.5, regret: 1 };

  /** 이 그룹 상품을 산 뒤 답한 만족도 집계 (아직 안 써 봤어요는 제외) */
  function feedbackStats(feedback, group) {
    const list = (feedback || []).filter((f) => f.group === group && f.rating in RATING_LABEL);
    const regret = list.filter((f) => f.rating === 'regret').length;
    const good = list.filter((f) => f.rating === 'good').length;
    return { n: list.length, regret, good, rate: list.length ? regret / list.length : 0 };
  }

  const LEARN = { beta: 4, bias: -2, lr: 0.25, l2: 0.02, min: 0.5, max: 2 };

  /** 지금 가중치로 본 후회 확률 (items: 위험도 항목, base가 있으면 가중치 곱하기 전 점수) */
  function regretProbability(model, items) {
    const w = (model && model.w) || {};
    let z = model && Number.isFinite(model.bias) ? model.bias : LEARN.bias;
    for (const it of items || []) {
      const x = (it.base ?? it.points) / 100;
      if (x > 0) z += (w[it.key] || 1) * LEARN.beta * x;
    }
    return 1 / (1 + Math.exp(-z));
  }

  /**
   * 만족도 답변 하나로 개인 가중치 고치기 (온라인 로지스틱 회귀 한 걸음)
   * @param {object} model {n, bias, w: {신호키: 가중치}}
   * @param {Array} items  그 구매를 결정할 때의 위험도 항목 [{key, points, base?}]
   * @param {number} y     1 = 괜히 샀어요, 0.5 = 그저 그래요, 0 = 잘 쓰고 있어요
   */
  function learn(model, items, y) {
    const m = { n: 0, bias: LEARN.bias, w: {}, ...(model || {}) };
    m.w = { ...m.w };
    const before = regretProbability(m, items);
    for (const it of items || []) {
      const x = (it.base ?? it.points) / 100;
      if (!(x > 0)) continue;
      const cur = m.w[it.key] || 1;
      const next = cur + LEARN.lr * (y - before) * LEARN.beta * x - LEARN.l2 * (cur - 1);
      m.w[it.key] = Math.round(T.clamp(next, LEARN.min, LEARN.max) * 100) / 100;
    }
    m.bias = Math.round((m.bias + LEARN.lr * (y - before) * 0.5) * 1000) / 1000;
    m.n += 1;
    m.updatedAt = Date.now();
    return { model: m, before, after: regretProbability(m, items) };
  }

  // ---------------------------------------------------------------- 위험도
  /**
   * @param {object} ctx
   * @param {object} ctx.product  {key, name, price, listPrice, discountPct, rating, reviewCount, urgency[], site}
   * @param {object} [ctx.cls]    SGKB.classify 결과 (없으면 계산)
   * @param {number} [ctx.qty]
   * @param {object} ctx.db       사용자 기록 {searchLogs, purchases, views, cart, budget}
   * @param {object} [ctx.insight] 리뷰 분석 결과 (SGReviews.analyze)
   * @param {number} [ctx.now]
   */
  function computeRisk(ctx) {
    const now = ctx.now || Date.now();
    const product = ctx.product;
    const db = ctx.db || {};
    const qty = Math.max(1, Number(ctx.qty) || 1);
    const cls = ctx.cls || K.classify({ name: product.name, categoryPath: product.categoryPath });
    const prof = K.profile(cls);
    const amount = (Number(product.price) || 0) * qty;
    const purchases = db.purchases || [];
    const items = [];
    const tags = [];
    const okTags = [];
    const add = (key, label, points, detail) => items.push({ key, label, points: Math.round(points), detail });

    // (1) 미리 알아봤는지 ------------------------------------------------
    const related = relatedSearches(db.searchLogs, product, cls, now);
    const research = related.filter((l) => l.type === 'research' || l.type === 'verify' || T.isResearchQuery(l.keyword));
    const view = (db.views || {})[product.key];
    const viewedBeforeMs = view && view.firstSeenAt ? now - view.firstSeenAt : 0;
    const viewedEarlier = viewedBeforeMs >= 12 * HOUR;
    const cartItem = (db.cart || {})[product.key];
    const inCartMs = cartItem ? now - cartItem.addedAt : 0;
    const cold = isColdStart(db) && !viewedEarlier;
    if (cold) {
      add('search', '미리 알아봤는지', 0, `아직 검색 기록이 적어서(${(db.searchLogs || []).length}건) 이 항목은 점수에 넣지 않았어요`);
    } else if (research.length || related.length >= 2 || viewedEarlier || inCartMs >= HOUR) {
      const why = [];
      if (research.length) why.push(`후기·단점 검색 ${research.length}번`);
      if (related.length) why.push(`관련 검색 ${related.length}번`);
      if (viewedEarlier) why.push(`${Math.max(1, Math.round(viewedBeforeMs / DAY))}일 전부터 본 상품`);
      if (inCartMs >= HOUR) why.push(`장바구니에 담아 둔 지 ${inCartMs >= DAY ? `${Math.round(inCartMs / DAY)}일` : `${Math.round(inCartMs / HOUR)}시간`}`);
      add('search', '미리 알아봤는지', 0, `충분히 알아봤어요: ${why.join(', ')}`);
      okTags.push('미리 알아봄');
    } else if (related.length === 1) {
      add('search', '미리 알아봤는지', 15, `최근 7일 동안 관련 검색이 1번뿐이에요 ("${T.truncate(related[0].keyword, 20)}")`);
    } else {
      add('search', '미리 알아봤는지', 30, '최근 7일 동안 이 상품·종류를 검색하거나 미리 본 적이 없어요');
      tags.push('검색해 본 적 없음');
    }

    // (2) 평소 구매 습관 --------------------------------------------------
    const base = buildBaseline(purchases);
    const g = base.byGroup[cls.group];
    const t = base.byType[cls.typeId];
    const enoughHistory = base.total >= CONFIG.MIN_HISTORY;
    const ratio = g && g.pBase ? product.price / g.pBase : null;
    let duplicate = null;
    let restock = null;
    if (!enoughHistory) {
      add('history', '평소 구매 습관', 0, base.total ? `구매 기록이 ${base.total}건뿐이라 판단을 미뤘어요` : '구매 기록이 없어서 판단을 미뤘어요 (설정에서 불러올 수 있어요)');
    } else {
      let pts = 0;
      let detail;
      if (!g) {
        pts = 20;
        detail = `지금까지 '${cls.group}' 상품을 산 기록이 없어요`;
        tags.push('처음 사 보는 종류');
      } else {
        if (ratio > 3) pts = 25;
        else if (ratio > CONFIG.DANGER_RATIO) pts = 18;
        else if (ratio > CONFIG.SAFE_RATIO) pts = 10;
        if (!g.familiar) pts += 4;
        detail = `평소 '${cls.group}'에 한 번에 ${T.won(g.pBase)} 정도 썼는데 이번엔 ${ratio >= 10 ? Math.round(ratio) : ratio.toFixed(1)}배 (지금까지 ${g.count}번 구매)`;
        if (ratio > CONFIG.DANGER_RATIO) tags.push(`평소 쓰던 금액의 ${ratio >= 10 ? Math.round(ratio) : ratio.toFixed(1)}배`);
      }
      add('history', '평소 구매 습관', pts, detail);

      if (t && t.lastAt && !prof.consumable && cls.type) {
        const days = Math.round((now - t.lastAt) / DAY);
        if (days <= CONFIG.DUPLICATE_DAYS) {
          duplicate = { name: t.lastName, daysAgo: days };
          const when = days === 0 ? '오늘' : `${days}일 전에`;
          add('duplicate', '비슷한 물건 중복', 15, `${when} 비슷한 '${T.truncate(t.lastName, 24)}'을(를) 샀어요`);
          tags.push(`${days === 0 ? '오늘' : `${days}일 전`} 비슷한 상품 구매`);
        }
      }
      if (t && t.lastAt && prof.consumable) {
        const cycle = t.cycleDays || prof.cycleDays || 30;
        const days = Math.round((now - t.lastAt) / DAY);
        if (days >= cycle * 0.8) {
          restock = { daysAgo: days, cycle };
          add('restock', '재구매 시기', -10, `${days}일 전에 산 소모품이라 다시 살 때가 됐어요 (주기 약 ${cycle}일)`);
          okTags.push('재구매 시기');
        } else if (days < cycle * 0.4) {
          add('restock', '재구매 시기', 8, `${days}일 전에 샀는데 평소 주기(약 ${cycle}일)보다 빨라요. 집에 남은 게 있을 수 있어요`);
          tags.push('재고가 남아 있을 수 있음');
        }
      }
    }

    // (3) 결제 속도 ------------------------------------------------------
    const sinceFirstView = view && view.firstSeenAt ? now - view.firstSeenAt : (ctx.dwellMs || 0);
    let speed = 0;
    let speedDetail;
    if (!sinceFirstView) {
      speed = 20;
      speedDetail = ctx.preview ? '상품 설명을 본 기록이 없어요' : '상품 설명을 보지 않고 바로 결제하려고 해요';
      tags.push(ctx.preview ? '상품 설명 확인 전' : '상품 설명 안 보고 바로 결제');
    } else if (sinceFirstView < 30 * 1000) {
      speed = 20;
      const secs = Math.round(sinceFirstView / 1000);
      // 미리보기에서 '본 지 0초'는 어색하므로 10초 안이면 '방금 처음 본 상품'
      speedDetail = ctx.preview ? `${secs < 10 ? '방금 처음 본 상품이에요' : `상품을 본 지 ${secs}초예요`}. 지금 결제하면 서두르는 구매로 봐요` : `상품을 본 지 ${secs}초 만에 결제하려고 해요`;
      tags.push(ctx.preview ? (secs < 10 ? '방금 처음 본 상품' : `본 지 ${secs}초`) : `${secs}초 만에 결제 시도`);
    } else if (sinceFirstView < 3 * 60 * 1000) {
      speed = 10;
      speedDetail = `상품을 본 지 ${Math.round(sinceFirstView / 60000) || 1}분 만에 결제하려고 해요`;
    } else if (sinceFirstView < 30 * 60 * 1000) {
      speed = 4;
      speedDetail = `상품을 본 지 ${Math.round(sinceFirstView / 60000)}분이 지났어요`;
    } else {
      speedDetail = sinceFirstView >= DAY ? `${Math.round(sinceFirstView / DAY)}일 전부터 본 상품이에요` : `상품을 본 지 ${Math.round(sinceFirstView / HOUR) || 1}시간이 지났어요`;
    }
    add('speed', '얼마나 빨리 결제하는지', speed, speedDetail);

    // (4) 마케팅 압박 ------------------------------------------------------
    const urgency = (product.urgency || []).filter(Boolean);
    let mk = 0;
    const mkWhy = [];
    if (urgency.length) {
      mk += 8;
      mkWhy.push(`"${urgency.slice(0, 2).join('", "')}" 같은 서두르게 만드는 문구`);
      tags.push('마감·한정 문구');
    }
    const discount = product.discountPct || (product.listPrice && product.price ? Math.round((1 - product.price / product.listPrice) * 100) : 0);
    if (discount >= 50) {
      mk += 4;
      mkWhy.push(`할인율 ${discount}% (원래 가격이 기준점이 되어 싸게 느껴져요)`);
    }
    if (ctx.from === 'timedeal') {
      mk += 4;
      mkWhy.push('타임딜 광고를 보고 들어왔어요');
      if (!tags.includes('마감·한정 문구')) tags.push('타임딜 광고 보고 구매');
    }
    if (prof.randomBox && prof.randomBox.some((w) => T.normalize(product.name).includes(w))) {
      mk += 8;
      mkWhy.push('무엇이 나올지 모르는 랜덤 상품이에요');
      tags.push('랜덤 상품');
    }
    if (ctx.from === 'sns') {
      mk += 4;
      mkWhy.push('SNS·블로그 추천 글을 보고 들어왔어요');
    }
    const freebie = /사은품|증정|1\s?\+\s?1|2\s?\+\s?1|덤\s|묶음\s?할인/.test(`${product.name} ${urgency.join(' ')}`);
    if (mk) add('marketing', '서두르게 만드는 요소', Math.min(mk, 16), mkWhy.join(' · '));

    // (5) 예산 ------------------------------------------------------------
    if (db.budget) {
      const spent = monthSpent(purchases, now);
      const after = spent + amount;
      let pts = 0;
      if (after > db.budget) {
        pts = 20;
        tags.push('이번 달 예산 초과');
      } else if (after > db.budget * 0.8) pts = 8;
      if (amount >= db.budget * 0.3) pts += 6;
      add('budget', '이번 달 예산', Math.min(pts, 20), `이번 달 ${T.won(spent)} 썼고, 결제하면 ${T.won(after)} (예산 ${T.won(db.budget)}${amount >= db.budget * 0.3 ? `, 한 번에 예산의 ${Math.round((amount / db.budget) * 100)}%` : ''})`);
    }

    // (6) 시간대 ----------------------------------------------------------
    const hour = new Date(now).getHours();
    if (hour < 5) {
      add('time', '결제 시간대', 10, `새벽 ${hour}시예요. 늦은 밤에는 충동구매가 늘어요`);
      tags.push('새벽 결제');
    } else if (hour >= 23) {
      add('time', '결제 시간대', 5, `밤 ${hour}시예요. 늦은 밤에는 충동구매가 늘어요`);
    }

    // (7) 연속 결제 ---------------------------------------------------------
    const live = purchases.filter((o) => o.source === 'live' || o.source === 'site');
    const last24 = live.filter((o) => now - o.orderedAt < DAY).length;
    const last7 = live.filter((o) => now - o.orderedAt < 7 * DAY).length;
    if (last24 >= 2) {
      add('streak', '연속 결제', 10, `최근 24시간 동안 ${last24}번 결제했어요`);
      tags.push('하루에 여러 번 결제');
    } else if (last7 >= 4) {
      add('streak', '연속 결제', 6, `최근 일주일 동안 ${last7}번 결제했어요`);
    }

    // (8) 리뷰 평가 ---------------------------------------------------------
    const insight = ctx.insight;
    let rv = 0;
    const rvWhy = [];
    if (product.rating && product.reviewCount >= 20 && product.rating < 4.0) {
      rv += 4;
      rvWhy.push(`평점 ${product.rating}점으로 낮은 편`);
    }
    if (insight && insight.lowShare != null && insight.lowShare >= 0.15) {
      rv += 4;
      rvWhy.push(`1~2점 리뷰가 ${Math.round(insight.lowShare * 100)}%`);
    }
    if (rv) add('reviews', '리뷰 평가', rv, rvWhy.join(' · '));

    // (9) 나의 약한 부분 (가입할 때 고른 특징) ---------------------------------
    const profile = db.profile || {};
    const traits = profile.traits;
    if (traits) {
      let pts = 0;
      const why = [];
      const day = new Date(now).getDay();
      const moments = traits.weakMoments || [];
      const triggers = traits.weakTriggers || [];
      if ((traits.weakGroups || []).includes(cls.group)) {
        pts += 8;
        why.push(`'${cls.group}'은(는) 자주 사게 된다고 고른 종류예요`);
        tags.push('내가 약한 종류');
      }
      if (moments.includes('late_night') && (hour >= 23 || hour < 5)) {
        pts += 6;
        why.push('약해진다고 고른 늦은 밤이에요');
      } else if (moments.includes('evening') && hour >= 18 && hour < 23) {
        pts += 4;
        why.push('약해진다고 고른 저녁 시간이에요');
      }
      if (moments.includes('weekend') && (day === 0 || day === 6)) {
        pts += 4;
        why.push('약해진다고 고른 주말이에요');
      }
      const sincePay = P ? P.daysSincePayday(now, profile.payday) : null;
      if (moments.includes('payday') && sincePay != null && sincePay <= 3) {
        pts += 5;
        why.push(sincePay === 0 ? '오늘이 월급(용돈)날이에요' : `월급(용돈) 받은 지 ${sincePay}일째예요`);
      }
      if (triggers.includes('urgency') && urgency.length) {
        pts += 4;
        why.push('마감·한정 문구에 끌린다고 했어요');
      }
      if (triggers.includes('discount') && discount >= 30) {
        pts += 4;
        why.push(`할인율에 끌린다고 했어요 (지금 ${discount}%)`);
      }
      if (triggers.includes('social') && ctx.from === 'sns') {
        pts += 4;
        why.push('추천 글에 끌린다고 했어요');
      }
      if (triggers.includes('freebie') && freebie) {
        pts += 4;
        why.push('사은품·묶음 혜택에 끌린다고 했어요');
      }
      if (traits.habit === 'often' && pts) {
        pts += 3;
        why.push('충동구매를 자주 한다고 했어요');
      }
      if (pts) add('traits', '나의 약한 부분', Math.min(pts, 18), why.join(' · '));
    }

    // (10) 이 종류를 산 뒤 만족했는지 ------------------------------------------
    const fb = feedbackStats(db.feedback, cls.group);
    if (fb.regret >= 1 && fb.rate >= 0.4) {
      add('regret', '이 종류를 산 뒤 후회', Math.min(6 + fb.regret * 3, 14), `'${cls.group}'을(를) 사고 '괜히 샀다'고 답한 적이 ${fb.regret}번 있어요 (답변 ${fb.n}번 중)`);
      tags.push('전에 후회한 종류');
    } else if (fb.good >= 2 && fb.rate < 0.2) {
      add('regret', '이 종류를 산 뒤 후회', -4, `'${cls.group}'은(는) 사고 잘 쓰고 있다고 답한 적이 ${fb.good}번 있어요`);
      okTags.push('만족했던 종류');
    }

    // (11) 모으는 돈에 미치는 영향 --------------------------------------------
    const goal = profile.goal;
    if (goal && goal.amount > 0 && amount > 0 && amount / goal.amount >= 0.1) {
      const share = Math.round((amount / goal.amount) * 100);
      add('goal', '모으는 돈', share >= 30 ? 8 : 4, `'${goal.name}' 목표 ${T.won(goal.amount)}의 ${share}%예요`);
      if (share >= 30) tags.push(`'${T.truncate(goal.name, 8)}' 목표의 ${share}%`);
    }

    // (12) 가격 판단 (가격 기록·다른 쇼핑몰 같은 상품) ------------------------------
    const pi = ctx.priceInfo;
    if (pi) {
      let pts = 0;
      const why = [];
      if (pi.cheaper && pi.cheaper.pct >= 5) {
        pts += pi.cheaper.pct >= 15 ? 8 : 5;
        why.push(`다른 쇼핑몰에서 같은 상품이 ${pi.cheaper.pct}% 싸요`);
        tags.push('다른 곳이 더 쌈');
      }
      if (pi.position === 'highest') {
        pts += 5;
        why.push('최근 30일 중 가장 비싼 가격이에요');
      }
      if (pi.fakeDiscount) {
        pts += 4;
        why.push('할인 전 가격이 부풀려졌을 수 있어요');
        tags.push('부풀린 할인 의심');
      }
      if (pts) add('price', '가격 판단', Math.min(pts, 12), why.join(' · '));
      else if (pi.position === 'lowest') okTags.push('최근 30일 최저가');
    }

    // 개인 가중치 (구매 후 만족도로 배운 값) --------------------------------------
    const model = db.model && db.model.n > 0 ? db.model : null;
    if (model) {
      for (const it of items) {
        const w = model.w && model.w[it.key];
        if (it.points > 0 && w && w !== 1) {
          it.base = it.points;
          it.points = Math.round(it.points * w);
          it.weight = w;
        }
      }
    }

    // 합계 + 보정 규칙 -------------------------------------------------------
    let score = T.clamp(items.reduce((s, i) => s + i.points, 0), 0, 100);
    let rule = null;

    // 설계도 2-다: 신규 사용자(콜드스타트) 보정 — 구매 기록이 있을 때만 적용
    if (cold && enoughHistory && g) {
      if (g.familiar && ratio <= CONFIG.SAFE_RATIO && !duplicate) {
        if (score > CONFIG.CAUTION_MIN - 1) {
          score = CONFIG.CAUTION_MIN - 1;
          rule = '자주 사던 종류이고 평소 쓰던 금액과 비슷해서, 평소 습관대로의 구매로 봤어요';
        }
      } else if (ratio > CONFIG.DANGER_RATIO) {
        score = Math.max(score, CONFIG.DANGER_MIN);
        rule = '평소 쓰던 금액의 2배가 넘는데 미리 알아보지 않고 바로 사려고 해요';
      }
    } else if (cold && enoughHistory && !g) {
      score = Math.max(score, CONFIG.DANGER_MIN);
      rule = '지난 기록에 한 번도 없는 종류의 상품이에요';
    }

    // 소액 결제는 막지 않음 (예산을 넘는 경우만 예외)
    const overBudget = tags.includes('이번 달 예산 초과');
    if (amount > 0 && amount < CONFIG.SMALL_AMOUNT && !overBudget && score >= CONFIG.CAUTION_MIN) {
      score = CONFIG.CAUTION_MIN - 1;
      rule = `${T.won(amount)} 소액 결제라 막지 않아요`;
    } else if (amount > 0 && amount < CONFIG.MEDIUM_AMOUNT && !overBudget && score >= CONFIG.DANGER_MIN) {
      score = CONFIG.DANGER_MIN - 1;
      rule = `${T.won(amount)}이라 결제는 막지 않고 주의만 드려요`;
    }

    // 판단 근거 충분한지
    const confReasons = [];
    let confPoints = 0;
    if (base.total >= 5) confPoints += 2; else if (base.total) confPoints += 1; else confReasons.push('구매 기록 없음');
    if ((db.searchLogs || []).length >= CONFIG.COLD_START_MIN_SEARCHES) confPoints += 1; else confReasons.push('검색 기록 적음');
    if (product.price && cls.typeId && !cls.typeId.startsWith('other:')) confPoints += 1; else confReasons.push('상품 종류를 정확히 몰라요');
    if (insight && insight.sampleSize) confPoints += 1;
    if (traits) confPoints += 1; else confReasons.push('나의 특징 미입력');
    if (model && model.n >= 3) confPoints += 1;
    const confidence = { level: confPoints >= 5 ? '높음' : confPoints >= 3 ? '보통' : '낮음', missing: confReasons };

    return {
      score: Math.round(score),
      level: levelOf(score),
      items,
      tags,
      okTags,
      rule,
      coldStart: cold,
      newCategory: enoughHistory && !g,
      duplicate,
      restock,
      cls,
      profile: prof,
      amount,
      searchCount: related.length,
      researchCount: research.length,
      baseline: g ? { group: g.group, count: g.count, pBase: g.pBase, ratio } : null,
      confidence,
      personal: model ? { n: model.n, regretProb: model.n >= 5 ? Math.round(regretProbability(model, items) * 100) : null } : null,
      priceInfo: pi || null,
    };
  }

  // ---------------------------------------------------------------- 사용 목적 답변 채점
  const RE = {
    schedule: /(오늘|내일|모레|글피|이번\s?주|다음\s?주|다다음|주말|평일|매일|매주|매달|날마다|이번\s?달|다음\s?달|월요일|화요일|수요일|목요일|금요일|토요일|일요일|아침|점심|저녁|밤|새벽|출근|퇴근|출퇴근|통학|등교|하교|방학|휴가|연휴|명절|추석|설날|시험|개강|개학|입학|졸업|이사|결혼식|생일|기념일|출장|여행|캠핑|겨울|여름|봄|가을|장마|하루|매번|자주|틈틈이|평소|당장|곧|다음번|크리스마스|어린이날|어버이날|\d+\s?(일|월|주|시간|시|분|번|회|잔|박|달))/,
    place: /(집|자취|원룸|방에서|내\s?방|방\s?안|거실|주방|부엌|욕실|화장실|베란다|사무실|회사|직장|학교|교실|강의실|도서관|독서실|스터디\s?카페|카페|헬스장|체육관|수영장|운동장|공원|한강|캠핑장|야외|실내|등산|산에서|바다|해변|지하철|버스|기차|ktx|차에서|차\s?안|자동차|비행기|기내|공항|호텔|숙소|출장지|현장|매장|가게|병원|본가|부모님\s?댁|시골|해외|동네|책상|침대|현관)/,
    purpose: /(용으로|용도|용이에요|용이|위해|위한|려고|하려|하기 위해|할 때|할때|쓸 |쓸거|쓰려|사용|교체|바꾸|고장|망가|부서|분실|잃어|다 써|다 먹|작아져|낡아|해져|선물|필요|업무|공부|운동|러닝|요리|촬영|게임|통화|회의|수업|작업|세척|마시|먹으|입으|신으|보려고|듣|감상|연습|준비|대비|관리|보관|정리|수납|청소|빨래|출력|기록|측정|필기|연락)/,
  };
  const REPLACEMENT = /(고장|망가|부서|깨져|깨짐|분실|잃어|작아져|낡아|해져|수명|오래돼|오래 돼|안 돼서|안돼서|다 써|다 먹|떨어져서|교체|바꿀 때|바꾸려|안 맞아|못 쓰)/;
  const FRIVOLOUS = /(그냥|예뻐|이뻐|예쁘|귀여워|귀엽|갖고\s?싶|가지고\s?싶|사고\s?싶|할인|세일|특가|타임딜|싸서|싸길래|저렴해서|싸니까|충동|기분|스트레스|우울|자랑|인스타|유행|심심|모르겠|있어\s?보|플렉스|flex|지름|질러|홧김|구경하다|광고\s?보고|한정판이라|품절될까|마지막 기회|없으면 불안)/i;
  const ELEMENT_LABEL = { schedule: '언제', place: '어디서', purpose: '무엇에' };

  /**
   * @param {string} answer
   * @param {object} prof  SGKB.profile
   * @param {object} [ctx] {duplicate}
   */
  function scoreAnswer(answer, prof, ctx = {}) {
    const text = String(answer || '').trim();
    const lower = text.toLowerCase();
    const elements = { schedule: RE.schedule.test(lower), place: RE.place.test(lower), purpose: RE.purpose.test(lower) };
    const essenceHits = ((prof && prof.essence) || []).filter((k) => lower.includes(k));
    const essenceMatch = essenceHits.length > 0;
    const frivolous = FRIVOLOUS.test(lower);
    const replacement = REPLACEMENT.test(lower);
    const mismatch = frivolous && !essenceMatch && !replacement;

    let score = (elements.schedule ? 25 : 0) + (elements.place ? 25 : 0) + (elements.purpose ? 30 : 0) + (essenceMatch ? 20 : 0);
    if (frivolous) score -= 40;
    if (ctx.duplicate && !replacement) score -= 15;
    if (text.replace(/\s/g, '').length < 5) score = 0;
    score = T.clamp(score, 0, 100);

    const missing = Object.keys(elements).filter((k) => !elements[k]).map((k) => ELEMENT_LABEL[k]);
    return { text, score, elements, missing, essenceHits, essenceMatch, frivolous, replacement, mismatch, source: 'rules' };
  }

  function needsFollowUp(result, ctx = {}) {
    if (result.mismatch) return false;
    if (result.missing.length >= 2) return true;
    return !!(ctx.duplicate && !result.replacement);
  }

  function followUpQuestion(result, ctx = {}) {
    if (ctx.duplicate && !result.replacement) return `최근에 비슷한 '${T.truncate(ctx.duplicate.name, 20)}'을(를) 사셨는데, 그건 어떻게 되었나요? (고장·분실 등)`;
    const m = result.missing;
    if (m.includes('언제') && m.includes('어디서')) return '조금만 더 알려 주세요. 언제, 어디서 쓰실 건가요?';
    if (m.includes('무엇에')) return '어떤 용도로 쓰실 건가요? (예: 출퇴근, 공부, 고장 난 것 교체)';
    if (m.includes('언제')) return '언제부터, 얼마나 자주 쓰실 건가요?';
    return '어디서 주로 쓰실 건가요?';
  }

  function finalizeAfterAnswer(baseScore, result) {
    let final = baseScore - Math.round((result.score - 50) * 0.5);
    let released = false;
    if (result.mismatch) {
      final = Math.max(final, CONFIG.DANGER_MIN);
    } else if (result.score >= CONFIG.PASS_RATIONALITY) {
      final = Math.min(final, CONFIG.DANGER_MIN - 1);
      released = true;
    }
    final = T.clamp(final, 0, 100);
    if (final < CONFIG.DANGER_MIN) released = true;
    return { score: final, level: levelOf(final), released };
  }

  // ---------------------------------------------------------------- 질문 만들기
  /** 질문 우선순위: AI 질문 → 중복 구매 → 리뷰 불만 → 종류별 기본 질문 */
  function buildQuestion({ prof, risk, insight, ai } = {}) {
    if (ai && ai.question) return { text: ai.question, basis: 'AI가 상품 정보와 리뷰를 보고 만든 질문' };
    if (risk && risk.duplicate) {
      const when = risk.duplicate.daysAgo === 0 ? '오늘' : `${risk.duplicate.daysAgo}일 전에`;
      return { text: `${when} 비슷한 '${T.truncate(risk.duplicate.name, 22)}'을(를) 사셨어요. 또 필요한 이유가 있나요?`, basis: '구매 기록' };
    }
    const lead = risk && risk.newCategory ? '처음 사 보는 종류네요. ' : '';
    const concern = insight && insight.concerns && insight.concerns.find((c) => c.question);
    if (concern) {
      const head = concern.source === 'survey' ? `구매자 ${Math.round((concern.share || 0) * 100)}%가 '${concern.label}'을(를) 아쉬워했어요. ` : `구매자 리뷰에서 '${concern.label}' 불만이 ${concern.count}건 나왔어요. `;
      // 지식베이스 질문은 "…후기가 있어요. 질문?" 형태 → 앞 문장은 위 head와 겹치므로 마지막 질문만 사용
      const sentences = String(concern.question || '').split(/(?<=[.!?])\s+/).filter(Boolean);
      const last = sentences.length ? sentences[sentences.length - 1] : '';
      const q = concern.source === 'survey' && concern.question.startsWith('구매자') ? '그래도 괜찮은 이유가 있나요?' : last || concern.question;
      return { text: lead + head + q, basis: '실제 구매자 리뷰' };
    }
    return { text: lead + ((prof && prof.question) || '언제, 어디서, 무엇에 쓰실 계획인가요?'), basis: '상품 종류별 체크 포인트' };
  }

  function guideChips(prof) {
    return ((prof && prof.contexts) || []).filter((c) => c.length <= 25).slice(0, 4);
  }

  // ---------------------------------------------------------------- 홈 화면 추천
  /** 재구매 시기가 된 소모품 + 남은 예산 */
  function homeRecommendations(purchases, now = Date.now()) {
    const { byType } = buildBaseline(purchases);
    const recs = [];
    for (const t of Object.values(byType)) {
      const type = K.BY_ID[t.typeId];
      if (!type || !type.consumable) continue;
      const cycle = t.cycleDays || type.cycleDays || 30;
      const dueIn = Math.round((t.lastAt + cycle * DAY - now) / DAY);
      if (dueIn <= 7) {
        recs.push({
          type: 'repurchase', typeId: t.typeId, name: t.lastName, label: type.label, dueIn, cycle,
          daysAgo: Math.round((now - t.lastAt) / DAY),
          message: `${Math.round((now - t.lastAt) / DAY)}일 전에 산 '${T.truncate(t.lastName, 22)}' 다시 살 때가 ${dueIn <= 0 ? '됐어요' : `${dueIn}일 남았어요`} (주기 약 ${cycle}일)`,
        });
      }
    }
    return recs.sort((a, b) => a.dueIn - b.dueIn).slice(0, 4);
  }

  return {
    DAY, CONFIG, levelOf, buildBaseline, monthSpent, relatedSearches, isColdStart, computeRisk,
    scoreAnswer, needsFollowUp, followUpQuestion, finalizeAfterAnswer, buildQuestion, guideChips,
    homeRecommendations, feedbackStats, regretProbability, learn, LEARN, RATING_LABEL, won: T.won,
  };
})();
