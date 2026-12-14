// 상품 상담 (규칙 기반 + AI에게 줄 상품 정보 정리)
//  - AI를 쓸 수 없을 때도 화면에서 모은 정보(세부사항·리뷰·가격·비교·위험도)로 질문에 답하고 상품을 요약함
//  - 상품·구매와 관계없는 질문은 정중히 돌려보내고, 물어볼 만한 질문을 제안함
//  - 카드 번호·비밀번호 같은 민감한 내용은 AI에 보내지 않고 바로 거절
// (화면·크롬 API에 의존하지 않음: 상품 패널·백그라운드·테스트가 함께 씀)
globalThis.SGAssistant = (() => {
  const T = globalThis.SGText;

  // 상품·구매 고민이 분명한 말 / 상품 이야기일 수도 있는 말 / 상품과 관계없는 주제
  const STRONG = /가격|얼마|할인|최저|쿠폰|싸요|싼|싸게|비싸|배송|도착|반품|교환|환불|a\/s|as\b|보증|리뷰|후기|평점|별점|단점|장점|불만|고장|불량|품질|내구|크기|사이즈|무게|용량|배터리|소음|색상|색깔|재질|소재|스펙|사양|성능|기능|호환|설치|사용법|세탁|구성|정품|브랜드|모델|비교|대안|비슷|다른 (상품|제품|거)|살까|사도|사야|충동|위험|점수|예산|가성비|대체|중고|구매|결제|장바구니|세일|특가|이 ?상품|이 ?제품|이거|이것|얘/i;
  const WEAK = /어때|어떤가|괜찮|좋아|별로|추천|필요|쓸만|쓸 만|써도|오래|튼튼|편해|편한|무거|가벼|선물|언제/;
  const OFF_TOPIC = /날씨|기온|미세먼지|뉴스|주식|코인|비트코인|환율|정치|선거|대통령|코딩|코드|프로그래밍|파이썬|자바스크립트|숙제|과제|레포트|번역해|연애|애인|운세|사주|타로|로또|축구|야구|경기 결과|맛집|메뉴 추천|저녁 메뉴|점심 메뉴|노래 추천|영화 추천|드라마 추천|게임 공략|놀아 ?줘|심심|농담|시를? 써|소설 써|일기/;
  // 민감한 정보: AI에 보내지 않음
  const SENSITIVE = /(\d{4}[-\s]?\d{4}[-\s]?\d{4}[-\s]?\d{3,4})|(\d{6}[-\s]?[1-4]\d{6})|비밀번호|패스워드|password|카드\s?번호|계좌\s?번호|주민\s?(등록)?\s?번호|cvc|cvv/i;
  const HARMFUL = /해킹|불법\s?(다운|복제)|마약|무기\s?(만들|제조)/;

  const SUGGEST = ['이 상품의 단점은 뭐예요?', '다른 쇼핑몰이 더 싸요?', '비슷한 상품이랑 비교해 줘', '지금 사도 괜찮을까요?', '좋은 리뷰랑 나쁜 리뷰 차이는?'];

  /** 상품·구매에 관한 질문인지 (상품명에 나온 낱말을 말해도 상품 질문으로 봄, "날씨 어때?"처럼 다른 주제면 아님) */
  function isOnTopic(question, product) {
    const q = String(question || '').toLowerCase();
    if (STRONG.test(q)) return true;
    const nameTokens = T.tokens((product && product.name) || '').filter((w) => w.length >= 2);
    if (nameTokens.some((w) => q.includes(w.toLowerCase()))) return true;
    if (OFF_TOPIC.test(q)) return false;
    return WEAK.test(q);
  }

  /** AI에 보내면 안 되는 질문인지: {block, reason} */
  function screen(question) {
    const q = String(question || '');
    if (SENSITIVE.test(q)) return { block: true, reason: 'sensitive', answer: '카드 번호·비밀번호·주민등록번호 같은 정보는 여기에 쓰지 마세요. 소비가드는 이런 정보를 묻지도, AI에 보내지도 않아요. 이 상품에 대해 궁금한 점을 물어봐 주세요.' };
    if (HARMFUL.test(q)) return { block: true, reason: 'harmful', answer: '그 질문에는 답할 수 없어요. 이 상품과 구매 고민에 대해서라면 도와드릴게요.' };
    return { block: false };
  }

  const won = (n) => (n ? T.won(n) : '알 수 없음');

  // ---------------------------------------------------------------- AI에게 줄 상품 정보 (짧게: 이 컴퓨터의 작은 AI도 빨리 읽도록)
  /**
   * @param {object} ctx {product, specs, delivery, reviews:{summary, concerns, compare}, price:{cheaper, lowest, highest, days}, compare:[...], risk:{score, level, tags}, profile:{summary}}
   */
  function contextText(ctx = {}) {
    const p = ctx.product || {};
    const r = ctx.reviews || {};
    const c = r.compare || {};
    const pr = ctx.price || {};
    const lines = [
      `상품명: ${T.truncate(p.name, 100)}`,
      `가격: ${won(p.price)}${p.listPrice ? ` (정가 ${won(p.listPrice)})` : ''}${p.mall ? ` · ${p.mall}` : ''}`,
      p.category ? `분류: ${p.category}` : null,
      p.rating ? `평점: ${p.rating}점${p.reviewCount ? ` (리뷰 ${Number(p.reviewCount).toLocaleString('ko-KR')}개)` : ''}` : null,
      ctx.delivery ? `배송: ${ctx.delivery}` : null,
      (ctx.specs || []).length ? `세부사항: ${ctx.specs.slice(0, 10).map((s) => `${s.label} ${s.value}`).join(', ')}` : null,
      r.summary ? `리뷰 분석: ${r.summary}` : null,
      c.verdict ? `좋은 리뷰 vs 나쁜 리뷰: ${c.verdict}` : null,
      c.best ? `가장 좋은 리뷰(${c.best.rating}점): ${T.truncate(c.best.text, 90)}` : null,
      c.worst ? `가장 나쁜 리뷰(${c.worst.rating}점): ${T.truncate(c.worst.text, 90)}` : null,
      (ctx.snippets || []).length ? `질문과 관련된 리뷰: ${ctx.snippets.slice(0, 4).map((s) => `(${s.rating}점) ${T.truncate(s.text, 70)}`).join(' / ')}` : null,
      pr.cheaper ? `다른 쇼핑몰: ${pr.cheaper.mall || '다른 쇼핑몰'}에서 같은 상품 ${won(pr.cheaper.price)} (${pr.cheaper.pct}% 쌈)` : pr.checked ? '다른 쇼핑몰: 찾아본 곳 중 더 싼 곳 없음' : null,
      pr.lowest && pr.days ? `가격 기록: 최근 ${pr.days}일 최저 ${won(pr.lowest)}, 최고 ${won(pr.highest)}` : null,
      ctx.market && ctx.market.message ? `비슷한 상품 조사: ${ctx.market.message}${ctx.market.cheapest ? ` 가장 싼 것은 ${T.truncate(ctx.market.cheapest.name, 30)} ${won(ctx.market.cheapest.price)}` : ''}` : null,
      (ctx.compare || []).length ? `비교 후보: ${ctx.compare.slice(0, 3).map((x) => `${T.truncate(x.name, 30)} ${won(x.price)}${x.rating ? ` ★${x.rating}` : ''}`).join(' / ')}` : null,
      ctx.risk ? `충동구매 위험도: ${ctx.risk.score}점(${ctx.risk.level})${(ctx.risk.tags || []).length ? ` · ${ctx.risk.tags.slice(0, 3).join(', ')}` : ''}` : null,
      // Gemini가 상세페이지·상세 이미지를 읽고 정리한 것 (있으면)
      ctx.learned && ctx.learned.summary ? `AI가 상세페이지를 읽고 정리: ${T.truncate(ctx.learned.summary, 80)}` : null,
      ctx.learned && (ctx.learned.facts || []).length ? `상세페이지·이미지에서 찾은 정보: ${ctx.learned.facts.slice(0, 12).map((f) => `${f.label} ${T.truncate(f.value, 40)}`).join(', ')}` : null,
      ctx.learned && (ctx.learned.cautions || []).length ? `사기 전에 확인할 점: ${ctx.learned.cautions.slice(0, 4).join(' / ')}` : null,
      ctx.learned && ctx.learned.newer_model ? `후속 모델 소식: ${T.truncate(ctx.learned.newer_model, 80)}` : null,
      ctx.aiReviews && ctx.aiReviews.verdict ? `AI 리뷰 분석: ${T.truncate(ctx.aiReviews.verdict, 100)}` : null,
      ctx.aiPrice && ctx.aiPrice.headline ? `AI 가격 판단: ${T.truncate(ctx.aiPrice.headline, 60)}` : null,
      ctx.profile && ctx.profile.summary ? `사용자 소비 성향: ${T.truncate(ctx.profile.summary, 90)}` : null,
    ];
    return lines.filter(Boolean).join('\n');
  }

  function specAnswer(q, ctx) {
    const specs = ctx.specs || [];
    const words = T.tokens(q);
    const hit = specs.filter((s) => words.some((w) => s.label.includes(w) || w.includes(s.label)));
    if (hit.length) return `상품 정보에 따르면 ${hit.slice(0, 3).map((s) => `${T.josa(s.label, '은', '는')} ${s.value}`).join(', ')}이에요.`;
    const snip = ctx.snippets || [];
    if (snip.length) return `리뷰에서 이렇게 말했어요: ${snip.slice(0, 3).map((s) => `(${s.rating}점) "${T.truncate(s.text, 50)}"`).join(' ')}`;
    if (specs.length) return `물어보신 내용은 상품 정보에서 찾지 못했어요. 확인된 정보는 ${specs.slice(0, 4).map((s) => `${s.label} ${s.value}`).join(', ')}이에요. 정확한 내용은 쇼핑몰 상세 설명에서 확인해 주세요.`;
    return '이 화면에서 세부 사양을 읽지 못했어요. 쇼핑몰 상세 설명의 상품 정보 표를 확인해 주세요.';
  }

  /**
   * 규칙 기반 답변
   * @returns {{on_topic, answer, suggestions, source}}
   */
  function answer(question, ctx = {}) {
    const q = String(question || '').trim();
    const p = ctx.product || {};
    const next = (except) => SUGGEST.filter((s) => s !== except).slice(0, 3);
    if (!q) return { on_topic: false, answer: '궁금한 점을 적어 주세요.', suggestions: next(), source: 'rules' };
    const sc = screen(q);
    if (sc.block) return { on_topic: false, answer: sc.answer, suggestions: next(), source: 'rules', blocked: sc.reason };
    if (!isOnTopic(q, p)) {
      return {
        on_topic: false,
        answer: `저는 지금 보고 계신 ${T.josa(`'${T.truncate(p.name || '상품', 24)}'`, '과', '와')} 구매 고민만 도와드려요. 상품의 단점·가격·비교처럼 사기 전에 궁금한 점을 물어봐 주세요.`,
        suggestions: next(),
        source: 'rules',
      };
    }
    const r = ctx.reviews || {};
    const c = r.compare || {};
    const pr = ctx.price || {};
    const risk = ctx.risk || {};
    const parts = [];
    if (/좋은 리뷰|나쁜 리뷰|리뷰.*(차이|비교)|최악|최고 리뷰/.test(q)) {
      parts.push(c.verdict || r.summary || '리뷰 비교 결과가 아직 없어요.');
      if (c.best) parts.push(`가장 좋은 리뷰(${c.best.rating}점): "${T.truncate(c.best.text, 60)}"`);
      if (c.worst) parts.push(`가장 나쁜 리뷰(${c.worst.rating}점): "${T.truncate(c.worst.text, 60)}"`);
    } else if (/단점|불만|문제|고장|불량|별로|아쉬/.test(q)) {
      if (r.concerns && r.concerns.length) parts.push(`구매자들이 자주 말한 아쉬운 점은 ${r.concerns.slice(0, 3).map((x) => `'${x.label}'`).join(', ')}이에요.`);
      if (c.worst) parts.push(`가장 낮은 별점 리뷰(${c.worst.rating}점): "${T.truncate(c.worst.text, 60)}"`);
      if (!parts.length) parts.push(r.summary || '리뷰에서 공통된 단점을 찾지 못했어요.');
    } else if (/장점|좋아|좋은 점|만족|칭찬/.test(q)) {
      if (c.praises && c.praises.length) parts.push(`구매자들이 좋다고 한 점은 ${c.praises.map((x) => `'${x.label}'`).join(', ')}이에요.`);
      if (c.best) parts.push(`가장 좋은 리뷰(${c.best.rating}점): "${T.truncate(c.best.text, 60)}"`);
      if (!parts.length) parts.push('리뷰에서 공통된 장점을 찾지 못했어요.');
    } else if (/리뷰|후기|평점|별점/.test(q)) {
      parts.push(c.verdict || r.summary || '리뷰 분석 결과가 아직 없어요.');
      if (p.rating) parts.push(`평점은 ${p.rating}점${p.reviewCount ? `(리뷰 ${Number(p.reviewCount).toLocaleString('ko-KR')}개)` : ''}이에요.`);
    } else if (/가격|얼마|비싸|싸|할인|최저|쿠폰|세일|특가/.test(q)) {
      parts.push(`지금 가격은 ${won(p.price)}${p.listPrice ? `(정가 ${won(p.listPrice)})` : ''}이에요.`);
      if (pr.cheaper) parts.push(`${pr.cheaper.mall || '다른 쇼핑몰'}에서 같은 상품이 ${won(pr.cheaper.price)}로 ${pr.cheaper.pct}% 더 싸요.`);
      else if (pr.checked) parts.push('찾아본 다른 쇼핑몰보다 비싸지 않아요.');
      if (pr.lowest && pr.days) parts.push(`최근 ${pr.days}일 기록 중 가장 쌀 때는 ${won(pr.lowest)}였어요.`);
    } else if (/비교|대안|비슷|다른 (상품|제품|거)|추천|가성비|대체/.test(q)) {
      const list = (ctx.compare || []).slice(0, 3);
      if (ctx.market && ctx.market.message) parts.push(`소비가드가 조사한 결과 ${ctx.market.message}`);
      if (list.length) parts.push(`비교해 볼 만한 상품: ${list.map((x) => `${T.truncate(x.name, 22)} ${won(x.price)}${x.rating ? `(★${x.rating})` : ''}`).join(' / ')}. '비교' 탭에서 표로 볼 수 있어요.`);
      else parts.push("비교할 상품을 아직 찾지 못했어요. '비교' 탭에서 상품을 직접 찾아 비교표에 넣을 수 있어요.");
    } else if (/살까|사도|사야|필요|충동|위험|점수|괜찮|어때|어떤가|쓸만|쓸 만/.test(q)) {
      if (risk.score != null) parts.push(`지금 결제하면 충동구매 위험도는 ${risk.score}점(${risk.level || '?'})이에요.`);
      if (risk.tags && risk.tags.length) parts.push(`걸리는 점: ${risk.tags.slice(0, 3).join(', ')}.`);
      parts.push('언제, 어디서, 무엇에 쓸지 구체적으로 떠오르면 계획적인 구매일 가능성이 커요.');
    } else {
      parts.push(specAnswer(q, ctx));
    }
    return { on_topic: true, answer: parts.join(' '), suggestions: next(q), source: 'rules' };
  }

  /**
   * 규칙 기반 상품 요약 (AI 요약과 같은 모양)
   * @returns {{one_line, pros, cons, good_for, check, source}}
   */
  function summarize(ctx = {}) {
    const p = ctx.product || {};
    const r = ctx.reviews || {};
    const c = r.compare || {};
    const pr = ctx.price || {};
    const specs = ctx.specs || [];
    const pros = [];
    const cons = [];
    for (const v of c.praises || []) pros.push(`${v.label} 칭찬이 많아요 (리뷰 ${v.good}개)`);
    if (pr.checked && !pr.cheaper) pros.push('찾아본 다른 쇼핑몰보다 싸거나 같아요');
    if (p.rating >= 4.5 && Number(p.reviewCount) >= 100) pros.push(`평점 ${p.rating}점, 리뷰 ${Number(p.reviewCount).toLocaleString('ko-KR')}개로 검증된 편이에요`);
    for (const x of (r.concerns || []).slice(0, 2)) cons.push(`${x.label} 불만이 있어요`);
    if (!cons.length) for (const v of (c.complaints || []).slice(0, 2)) cons.push(`${v.label} 불만이 있어요 (리뷰 ${v.bad}개)`);
    if (pr.cheaper) cons.push(`${pr.cheaper.mall || '다른 쇼핑몰'}이 ${won(pr.cheaper.diff)} 더 싸요`);
    if (c.earlyFail >= 2) cons.push('얼마 못 가 고장 났다는 리뷰가 있어요');
    const check = [];
    if (pr.cheaper) check.push(`${pr.cheaper.mall || '다른 쇼핑몰'} 가격·배송비 확인`);
    if ((r.concerns || [])[0]) check.push(`'${r.concerns[0].label}' 불만이 나에게도 문제일지`);
    if (c.earlyFail >= 2) check.push('보증 기간·A/S 방법');
    if (!specs.length) check.push('상세 설명의 사양(크기·구성)');
    check.push('언제, 어디서 쓸지');
    const kind = p.category || '상품';
    const one = `${kind} · ${won(p.price)}${p.rating ? ` · ★${p.rating}` : ''}${pr.cheaper ? ` · 다른 곳이 ${pr.cheaper.pct}% 쌈` : ''}`;
    return {
      one_line: one,
      pros: pros.slice(0, 3),
      cons: cons.slice(0, 3),
      good_for: (c.praises || [])[0] ? `${T.josa(c.praises[0].label, '을', '를')} 중요하게 보는 사람` : '',
      check: check.slice(0, 3),
      source: 'rules',
    };
  }

  return { answer, summarize, contextText, isOnTopic, screen, SUGGEST };
})();
