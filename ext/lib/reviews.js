// 리뷰 분석: 실제 구매자 리뷰(별점·본문·설문 응답)에서 자주 나온 불만을 찾아
// "단점"과 "확인 질문"을 만든다. AI 없이도 동작하는 규칙 기반 분석.
globalThis.SGReviews = (() => {
  const T = globalThis.SGText;

  // 쿠팡 리뷰 설문 응답 중 부정적인 답 (예: "생각보다 좋지 않아요", "기대에 못 미쳐요")
  const NEG_ANSWER = /(별로|좋지 않|못 미쳐|미흡|비싸|잡음|불편|아쉬|작아요|커요|약해|약한|없어요|느려|어두|무거|짧아|부족|안 좋|나빠|그저 그|떨어져|심해|불만|실망|맞지 않|안 맞|딱딱|거칠|흐려|흐릿)/;
  const POS_ANSWER = /(좋아요|만족|훌륭|최고|적당|딱 맞|편해요|가벼워|빨라|선명|괜찮|충분|마음에)/;

  function sentenceAround(text, word, max = 70) {
    const s = String(text || '').replace(/\s+/g, ' ');
    const i = s.indexOf(word);
    if (i < 0) return T.truncate(s, max);
    const start = Math.max(0, s.lastIndexOf('.', i - 1) + 1, i - 35);
    return T.truncate(s.slice(start), max);
  }

  /** 설문 응답 통계: [{question, total, negative, share, topNegative}] (부정 비율 높은 순) */
  function surveyStats(reviews) {
    const by = new Map();
    for (const r of reviews) {
      for (const a of r.survey || []) {
        const q = String(a.question || '').trim();
        const ans = String(a.answer || '').trim();
        if (!q || !ans) continue;
        const s = by.get(q) || { question: q, total: 0, negative: 0, answers: new Map() };
        s.total += 1;
        const negative = NEG_ANSWER.test(ans) && !POS_ANSWER.test(ans);
        if (negative) {
          s.negative += 1;
          s.answers.set(ans, (s.answers.get(ans) || 0) + 1);
        }
        by.set(q, s);
      }
    }
    return [...by.values()]
      .filter((s) => s.total >= 3)
      .map((s) => {
        const top = [...s.answers.entries()].sort((a, b) => b[1] - a[1])[0];
        return { question: s.question, total: s.total, negative: s.negative, share: s.negative / s.total, topNegative: top ? top[0] : null };
      })
      .sort((a, b) => b.share - a.share);
  }

  // 낱말만 맞는 칭찬 문장("크기는 1인용으로 딱입니다", "설치 쉬워요")을 불만으로 세지 않기 위한 표시
  const POS_SENT = /(좋아|좋고|좋네|좋습|좋은|딱|만족|괜찮|편해|편하고|편안|쉬워|쉽고|쉽게|가벼워|가볍고|적당|훌륭|최고|튼튼|추천|문제\s?없|오래\s?가|오래\s?써|오래\s?쓰|선명|깨끗|조용|따뜻|든든|예뻐|예쁘|이뻐|이쁘|강추|짱)/;
  const NEG_SENT = /(않|못\s?|별로|불편|아쉬|무거|무겁|어렵|어려|힘들|새요|샌다|샜|약해|약하|실망|부족|불만|단점|최악|고장|불량|비싸|작아|커서|좁|끊|느려|짧아|안\s?돼|안\s?되|안\s?좋|안\s?맞)/;
  const NOT_BAD = /(안\s?나요|안\s?나고|안\s?납니다|없어요|없고|없네|없습니다|없음|없이)/g;
  // 나쁜 성질을 부정하면 칭찬: "향이 강하지 않아", "정전기 발생하지 않아", "귀가 안 아파요" — '않'·'안'이 있다고 불만이 아님
  const NEGATED_BAD = /(강하|세|자극적이|무겁|비싸|부담스럽|발생하|생기|아프|끈적이|끈적거리|시끄럽|뜨겁|번지|불편하|어렵|복잡하|느리|미끄럽|흘러내리|뭉치|새|깨지|끊기|튀|날리|건조하|당기|따갑|가렵|눅눅하|비리|느끼하|냄새나|역하|거슬리|흔들리|헐렁하|답답하|날아가|옅어지)지\s?(않|안\s)|안\s?(아파|아프|불편|무거|비싸|시끄러|새요|새고|끊겨|끊기|거슬려|답답)/g;
  // 아직 안 써 봐서 모른다는 말은 불만이 아님: "향은 써보지 않아서 모르지만"
  const NOT_TRIED = /(써|사용해|먹어|발라|입어|맡아|돌려)\s?보지\s?(않|못)[가-힣]*|아직\s?(안|못)\s?(써|사용|뜯)[가-힣]*|모르(겠|지만|겠지만|겠어요)/g;
  const calm = (s) => String(s || '').replace(NOT_BAD, ' ').replace(NEGATED_BAD, ' ').replace(NOT_TRIED, ' ');
  // 예전에 쓰던 다른 제품 이야기 ("다른 회사 거 쓰다가 향이 별로라 바꿨어요") — 4~5점 리뷰에서는 이 상품의 불만이 아님
  const OTHER_PRODUCT = /(쓰다가|쓰던\s?(거|것|제품)|사용하다가|원래\s?쓰던|전에\s?쓰던|타사|다른\s?(제품|브랜드|회사)|꺼\s?쓰다)/;

  /** 이 문장이 불만인지: 칭찬 표시만 있고 불만 표시가 없으면 불만이 아님 ("냄새 안 나요"처럼 없다는 말은 칭찬) */
  function isComplaint(sentence) {
    const s = String(sentence || '');
    const neg = NEG_SENT.test(calm(s));
    const pos = POS_SENT.test(s) || NOT_BAD.test(s) || NEGATED_BAD.test(s);
    NOT_BAD.lastIndex = 0;
    NEGATED_BAD.lastIndex = 0;
    return neg || !pos;
  }

  // 연결 어미·쉼표에서 절로 나눔: "향이 너무 강하지 않아 / 부담 없이 사용할 수 있고 / 사용하기 간편해서 / 전반적으로 만족합니다"
  const clausesOf = (sentence) => String(sentence || '').split(/,|(?<=(?:고|서|며|지만|는데|은데|인데|니까|아|어))\s+/).map((x) => x.trim()).filter(Boolean);
  // 띄어쓰기 없이 이어 쓴 문장도 나눔: "가격이 저렴하네요건조기 돌리면…" → "가격이 저렴하네요" / "건조기 돌리면…"
  const sentencesOf = (text) => String(text || '')
    .split(/[.!?。\n~^]+|(?<=[요다])\s+|(?<=지만|는데|은데|한데|인데)\s+|(?<=네요|해요|어요|아요|예요|에요|구요|군요|대요|니다|했다|었다|았다|ㅎㅎ|ㅋㅋ)(?=[가-힣])/)
    .map((s) => s.trim()).filter(Boolean);

  /** 본문에서 불만 종류 세기: [{aspect, count, example}] — 그 낱말이 든 문장이 실제 불만일 때만 셈 */
  function textAspects(reviews, aspects) {
    const counts = new Map();
    for (const r of reviews) {
      const sentences = sentencesOf(`${r.title ? `${r.title}. ` : ''}${r.content || ''}`);
      if (!sentences.length) continue;
      for (const a of aspects) {
        const found = sentences.find((s) => (a.words || []).some((w) => s.toLowerCase().includes(w)) && isComplaint(s));
        if (!found) continue;
        const c = counts.get(a.id) || { aspect: a, count: 0, example: null };
        c.count += 1;
        if (!c.example) c.example = T.truncate(found, 70);
        counts.set(a.id, c);
      }
    }
    return [...counts.values()].sort((x, y) => y.count - x.count);
  }

  // ---------------------------------------------------------------- 좋은 리뷰 vs 나쁜 리뷰
  // 상품 종류와 상관없이 칭찬·불만에 자주 나오는 점 (상품 종류별 항목은 지식베이스의 aspects)
  const COMMON_ASPECTS = [
    { id: 'value', label: '가격 대비 만족(가성비)', words: ['가성비', '가격 대비', '저렴', '착한 가격', '이 가격', '가격이 싸', '비싸'] },
    { id: 'quality', label: '품질·마감', words: ['품질', '마감', '튼튼', '견고', '허접', '조잡', '싸구려'] },
    { id: 'design', label: '디자인', words: ['디자인', '예뻐', '예쁘', '색감', '이뻐', '이쁘'] },
    { id: 'easy', label: '쓰기 편함', words: ['사용하기 편', '사용이 편', '쓰기 편', '사용하기 불편', '쓰기 불편', '간편', '조작', '편리'] },
    { id: 'defect', label: '불량·고장', words: ['고장', '불량', '망가', '부러', '작동 안', '안 켜'] },
    { id: 'durability', label: '내구성', words: ['금방', '얼마 안 가', '수명', '오래 써', '오래 쓰', '닳아', '닳았'] },
    { id: 'delivery', label: '배송·포장', words: ['배송', '포장', '택배'] },
    // 세제·섬유유연제·화장품·방향제처럼 '향'이 중요한 상품 (쿠팡 설문의 '향 만족도'·'향 지속력'과 같은 기준)
    { id: 'scent', label: '향', words: ['향이 좋', '향기', '향도', '향은', '향이 별로', '향이 강', '냄새'] },
    { id: 'scentLast', label: '향 지속력', words: ['잔향', '지속', '오래가', '오래 가', '오래남', '오래 남', '옅어', '날아가'] },
    // 옷·이불·난방용품에서 가장 많이 칭찬·불만하는 점 (지식베이스의 '보온'·'소재·마감'과 합쳐짐)
    { id: 'warm', label: '보온', words: ['따뜻', '보온', '추워', '춥'] },
    { id: 'finish', label: '소재·마감', words: ['털이 빠', '털이 계속', '털 날', '털날림', '보풀'] },
  ];
  const SCENT_IDS = ['scent', 'scentLast'];
  // 향 이야기 ('방향·취향·영향·지향'의 '향'은 빼고)
  const SCENT_TALK = /(?<![방취영지])향(이|기|도|은|을|이요|이에요)|잔향|향\s?지속/;
  // 산 지 얼마 안 돼 망가졌다는 말 (내구성 경고)
  const EARLY_FAIL = /(한\s?달|두\s?달|몇\s?주|일주일|며칠|개월|얼마\s?(안|못)\s?가|금방)[^.!?]{0,20}(고장|망가|안\s?(돼|되|나)|끊|부러|찢|터지|벗겨)/;

  function isPraise(sentence) {
    const s = String(sentence || '');
    const pos = POS_SENT.test(s) || NEGATED_BAD.test(s) || /(만족|최고|강추|대박|재구매|좋아요|좋습니다|좋네요)/.test(s);
    NOT_BAD.lastIndex = 0;
    NEGATED_BAD.lastIndex = 0;
    return pos && !NEG_SENT.test(calm(s));
  }

  // 좋은 평점 리뷰 안의 '진짜 불만' 표현 — "비싸서 다른 걸 섞어 써요", "비싸도 좋은 걸로"처럼 지나가는 말은 불만이 아님
  const HIGH_STAR_NEG = /(아쉬|별로|불편|실망|단점|최악|불량|고장|안\s?좋|부족|약해요|약하네|짧아|옅어|금방\s?(닳|떨어|날아)|않(아요|네요|습니다|더라|음|지만)|않아(?!요)|안\s?(돼요|되네요|나요)|비싸(요|네요|다\.?$)|비쌉니다|비싼\s?편)/;

  /** 분명한 불만 표현이 있는 문장인지 — 칭찬 표시가 없다는 것만으로는 불만이 아님 (4~5점 리뷰용) */
  function isExplicitComplaint(sentence) {
    NOT_BAD.lastIndex = 0;
    NEGATED_BAD.lastIndex = 0;
    return HIGH_STAR_NEG.test(calm(sentence));
  }

  /**
   * 리뷰 한 개가 칭찬·불만한 항목 — 별점을 같이 봄
   *  4~5점 리뷰: 분명한 불만 표현이 있을 때만 불만 ("건조기에 넣어 쓰기 시작했어요" 같은 담담한 문장을 불만으로 세지 않음)
   *  1~2점 리뷰: 그 항목을 말한 문장이 칭찬이 아니면 불만
   */
  function reviewPoints(r, aspects) {
    const sentences = sentencesOf(`${r.title ? `${r.title}. ` : ''}${r.content || ''}`);
    const lowStar = r.rating && r.rating <= 2;
    const good = [];
    const bad = [];
    const has = (s, a) => (a.words || []).some((w) => s.toLowerCase().includes(w));
    const lastWords = (COMMON_ASPECTS.find((x) => x.id === 'scentLast') || {}).words || [];
    for (const a of aspects) {
      // 4~5점 리뷰는 그 낱말이 든 절만 봄 ("사용하기 간편해서"가 같은 문장의 "강하지 않아" 때문에 불만이 되지 않게)
      // '잔향이 오래가진 않네요'처럼 지속력 이야기는 '향 지속력'으로만 셈 ('향'에 겹쳐 세지 않음)
      const hit = sentences
        .filter((s) => lowStar || !OTHER_PRODUCT.test(s))
        .flatMap((s) => (lowStar ? [s] : clausesOf(s)))
        .filter((s) => has(s, a) && !(a.id === 'scent' && !lowStar && lastWords.some((w) => s.includes(w))));
      if (!hit.length) continue;
      const complaint = hit.some((s) => (lowStar ? isComplaint(s) : isExplicitComplaint(s)) && !isPraise(s));
      if (complaint) bad.push(a.id);
      else if (hit.some((s) => isPraise(s))) good.push(a.id);
    }
    return { good, bad };
  }

  /**
   * 좋은 리뷰(4~5점)와 나쁜 리뷰(1~2점) 비교
   * @param {Array} reviews     별점과 상관없이 모은 리뷰 (항목별 수는 이것으로 셈 — 1점만 따로 모은 리뷰를 섞으면 실제보다 부정적으로 보임)
   * @param {Array} aspects
   * @param {object|null} distribution 쇼핑몰이 준 전체 별점 분포
   * @param {Array} [lowExtra]  1~2점만 따로 모은 리뷰 (가장 나쁜 리뷰 고르기에만 씀)
   * @returns {{best, worst, praises, complaints, versus, dist, distFrom, earlyFail, verdict, positiveShare}|null}
   */
  function compareReviews(reviews, aspects, distribution, lowExtra = []) {
    const list = dedupe(reviews).filter((r) => r.content && String(r.content).trim().length >= 4);
    const extra = dedupe(lowExtra).filter((r) => r.content && String(r.content).trim().length >= 4 && !list.some((x) => (x.id && x.id === r.id) || x.content === r.content));
    if (!list.length && !extra.length) return null;
    // 상품 종류별 항목(지식베이스)에 공통 항목의 낱말을 합침 (예: '가격 대비 만족'에 칭찬 낱말 '가성비'·'이 가격')
    const base = (aspects || []).map((a) => {
      const c = COMMON_ASPECTS.find((x) => x.id === a.id);
      return c ? { ...a, words: [...new Set([...(a.words || []), ...c.words])] } : a;
    });
    // 향 항목은 향이 중요한 상품(세제·섬유유연제·샴푸·향수…)이거나 리뷰에 향 이야기가 많을 때만 — "배터리가 오래가요"를 '향 지속력'으로 세지 않게
    const scentTalk = list.filter((r) => SCENT_TALK.test(r.content || '')).length;
    const scentProduct = base.some((a) => a.id === 'scent') || scentTalk >= Math.max(2, list.length * 0.2);
    const all = [...base, ...COMMON_ASPECTS.filter((c) => !base.some((a) => a.id === c.id) && (scentProduct || !SCENT_IDS.includes(c.id)))];
    const labelOf = (id) => (all.find((a) => a.id === id) || {}).label || id;
    // 별점과 상관없이 모은 리뷰가 너무 적으면(5개 미만) 1~2점 리뷰까지 합쳐서 셈
    const counted = list.length >= 5 ? list : [...list, ...extra];
    const scored = counted.map((r) => ({ r, ...reviewPoints(r, all) }));
    const scoredExtra = counted === list ? extra.map((r) => ({ r, ...reviewPoints(r, all) })) : [];
    const tally = new Map();
    const bump = (id, side) => {
      const c = tally.get(id) || { good: 0, bad: 0 };
      c[side] += 1;
      tally.set(id, c);
    };
    for (const s of scored) {
      s.good.forEach((id) => bump(id, 'good'));
      s.bad.forEach((id) => bump(id, 'bad'));
    }
    const versus = [...tally.entries()].map(([id, c]) => ({ id, label: labelOf(id), good: c.good, bad: c.bad }))
      .filter((v) => v.good + v.bad >= 2 || counted.length < 8)
      .sort((a, b) => (b.good + b.bad) - (a.good + a.bad))
      .slice(0, 6);
    const praises = versus.filter((v) => v.good > v.bad).sort((a, b) => b.good - a.good).slice(0, 3);
    // 좋다·아쉽다가 한 번씩이면 어느 쪽도 아님
    const complaints = versus.filter((v) => v.bad > v.good || (v.bad >= 2 && v.bad === v.good)).sort((a, b) => b.bad - a.bad).slice(0, 3);
    // 좋다·아쉽다가 둘 다 2번 이상이고, 적은 쪽이 35% 이상일 때만 '평가가 갈림'
    const contested = versus.filter((v) => v.good >= 2 && v.bad >= 2 && Math.min(v.good, v.bad) / (v.good + v.bad) >= 0.35);

    // 대표 리뷰: 내용이 구체적인(항목을 많이 말하고 길이가 적당한) 리뷰
    const richness = (s, side) => s[side].length * 30 + Math.min(String(s.r.content).length, 160);
    const high = scored.filter((s) => s.r.rating >= 4).sort((a, b) => (b.r.rating - a.r.rating) || richness(b, 'good') - richness(a, 'good'));
    const low = [...scored, ...scoredExtra].filter((s) => s.r.rating && s.r.rating <= 2).sort((a, b) => (a.r.rating - b.r.rating) || richness(b, 'bad') - richness(a, 'bad'));
    const pickQuote = (s, side) => s && { rating: s.r.rating, text: T.truncate(s.r.content, 120), points: s[side].map(labelOf) };
    const best = pickQuote(high[0], 'good');
    const worst = pickQuote(low[0] || scored.filter((s) => s.r.rating === 3).sort((a, b) => richness(b, 'bad') - richness(a, 'bad'))[0], 'bad');

    // 별점 분포: 쇼핑몰이 준 전체 분포가 있으면 그것, 없으면 가져온 리뷰로
    let dist = distribution && Object.values(distribution).some((n) => n > 0) ? distribution : null;
    const distFrom = dist ? 'site' : 'sample';
    if (!dist) {
      dist = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
      for (const r of list) if (r.rating >= 1 && r.rating <= 5) dist[Math.round(r.rating)] += 1;
    }
    const earlyFail = low.filter((s) => EARLY_FAIL.test(s.r.content)).length;
    const total = Object.values(dist).reduce((n, v) => n + v, 0);
    const positiveShare = total ? Math.round((((dist[4] || 0) + (dist[5] || 0)) / total) * 100) : null;
    const lowShareAll = total ? (((dist[1] || 0) + (dist[2] || 0)) / total) * 100 : null;

    const parts = [];
    const names = (vs) => vs.map((v) => v.label).join('·');
    // 아쉬운 점은 좋은 평점 리뷰 안에서 나오기도 하므로 '나쁜 리뷰는'이 아니라 '아쉽다는 말이 나온 점'
    if (praises.length) parts.push(`칭찬이 많은 점은 ${names(praises)}`);
    if (complaints.length) parts.push(`아쉽다는 말이 나온 점은 ${names(complaints)}`);
    // 전체 별점부터: 대부분 만족한 상품을 "부정적"으로 보이게 하지 않도록
    let verdict = positiveShare != null && total >= 10
      ? `${distFrom === 'site' ? `리뷰 ${total.toLocaleString('ko-KR')}개` : `가져온 리뷰 ${total}개`} 중 ${positiveShare}%가 4~5점이에요${lowShareAll != null && lowShareAll < 5 ? ' (불만은 소수)' : ''}. `
      : '';
    verdict += parts.length ? `${T.josa(parts.join(', '), '이에요', '예요')}.` : '리뷰에서 여러 사람이 공통으로 말하는 점은 찾지 못했어요.';
    if (contested.length) verdict += ` ${T.josa(contested[0].label, '은', '는')} 평가가 갈려요 (좋다 ${contested[0].good} · 아쉽다 ${contested[0].bad}) — 사람마다 다르게 느낄 수 있어요.`;
    if (earlyFail >= 2) verdict += ` 나쁜 리뷰 ${earlyFail}개가 '얼마 못 가 고장'을 말해요 — 오래 쓸 물건이면 보증 기간을 확인하세요.`;
    return { best, worst, praises, complaints, versus, dist, distFrom, earlyFail, verdict, positiveShare, sample: counted.length };
  }

  /**
   * 구매자 설문 요약 (예: 향 만족도 — 아주만족해요 66% · 보통이에요 27% · 기대에 못 미쳐요 7%)
   * 별점과 상관없이 모은 리뷰의 설문 답으로 셈 (1점만 모은 리뷰는 넣지 않음)
   * @returns {Array<{question, total, answers: [{answer, share, negative}]}>}
   */
  function surveySummary(reviews) {
    const by = new Map();
    for (const r of dedupe(reviews || [])) {
      for (const a of r.survey || []) {
        const q = String(a.question || '').trim();
        const ans = String(a.answer || '').trim();
        if (!q || !ans) continue;
        const s = by.get(q) || { question: q, total: 0, counts: new Map() };
        s.total += 1;
        s.counts.set(ans, (s.counts.get(ans) || 0) + 1);
        by.set(q, s);
      }
    }
    return [...by.values()]
      .filter((s) => s.total >= 5)
      .map((s) => ({
        question: s.question,
        total: s.total,
        answers: [...s.counts.entries()].sort((a, b) => b[1] - a[1]).map(([answer, n]) => ({ answer, share: Math.round((n / s.total) * 100), negative: NEG_ANSWER.test(answer) && !POS_ANSWER.test(answer) })),
      }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 4);
  }

  function aspectForSurvey(question, aspects) {
    const q = T.normalize(question);
    return aspects.find((a) => T.normalize(a.label).includes(q) || q.includes(T.normalize(a.label).split('·')[0]) || (a.words || []).some((w) => q.includes(w)));
  }

  /**
   * @param {object} input
   * @param {Array} input.all   별점 상관없이 모은 리뷰 (설문 통계용)
   * @param {Array} input.low   1~2점 리뷰 (불만 분석용)
   * @param {object|null} input.distribution  {1: n, 2: n, ..., 5: n}
   * @param {number|null} input.rating 평균 별점
   * @param {number|null} input.reviewCount 전체 리뷰 수
   * @param {object} profile    SGKB.profile() 결과
   */
  function analyze({ all = [], low = [], distribution = null, rating = null, reviewCount = null } = {}, profile) {
    const aspects = (profile && profile.aspects) || [];
    const total = distribution ? Object.values(distribution).reduce((s, n) => s + n, 0) : 0;
    const lowShare = total ? ((distribution[1] || 0) + (distribution[2] || 0)) / total : null;

    // 낮은 별점 리뷰가 거의 없으면 3점 리뷰까지 불만 분석에 씀
    const lowPool = low.length >= 5 ? low : [...low, ...all.filter((r) => r.rating <= 3)];
    const fromText = textAspects(dedupe(lowPool), aspects.filter((a) => a.question !== null || a.id === 'delivery'));
    const fromSurvey = surveyStats(all.length ? all : lowPool);

    const concerns = [];
    for (const s of fromSurvey) {
      if (s.share < 0.15 || s.negative < 2) continue;
      const a = aspectForSurvey(s.question, aspects);
      concerns.push({
        id: a ? a.id : `survey:${s.question}`,
        label: a ? a.label : s.question,
        source: 'survey',
        count: s.negative,
        share: s.share,
        detail: `구매자 ${Math.round(s.share * 100)}%가 '${s.question}'에 "${s.topNegative}"라고 답했어요`,
        question: a && a.question ? a.question : `구매자 ${Math.round(s.share * 100)}%가 '${s.question}'이(가) 아쉽다고 했어요. 괜찮으신가요?`,
      });
    }
    for (const t of fromText) {
      if (t.aspect.id === 'delivery') continue; // 배송 불만은 상품 문제가 아니므로 질문하지 않음
      if (t.count < 2) continue; // 한 사람만 말한 것은 '자주 나온 불만'이 아님
      const existing = concerns.find((c) => c.id === t.aspect.id);
      if (existing) {
        existing.count += t.count;
        existing.example = existing.example || t.example;
        continue;
      }
      concerns.push({
        id: t.aspect.id,
        label: t.aspect.label,
        source: 'text',
        count: t.count,
        share: lowPool.length ? t.count / lowPool.length : null,
        detail: `낮은 별점 리뷰 ${lowPool.length}개 중 ${t.count}개에서 '${t.aspect.label}' 불만`,
        example: t.example,
        question: t.aspect.question,
      });
    }
    concerns.sort((a, b) => (b.share || 0) * 10 + b.count - ((a.share || 0) * 10 + a.count));

    const top = concerns.slice(0, 3);
    let summary;
    if (!all.length && !low.length) summary = '리뷰를 가져오지 못했어요.';
    else if (!top.length && all.length + low.length < 5) summary = `리뷰가 ${all.length + low.length}개뿐이라 공통된 불만을 찾기 어려워요.`;
    else if (!top.length) summary = `리뷰 ${all.length + low.length}개를 살펴봤는데 눈에 띄는 공통 불만은 없었어요.`;
    else summary = `구매자들이 자주 말한 아쉬운 점: ${top.map((c) => `'${c.label}'`).join(', ')}`;

    return {
      sampleSize: dedupe([...all, ...low]).length,
      lowSample: lowPool.length,
      rating,
      reviewCount,
      lowShare,
      distribution,
      concerns: top,
      surveys: fromSurvey.slice(0, 5),
      summary,
      lowQuotes: dedupe(low).filter((r) => r.content).slice(0, 3).map((r) => ({ rating: r.rating, text: T.truncate(r.content, 90) })),
      compare: compareReviews(all, aspects, distribution, low),
      surveySummary: surveySummary(all),
    };
  }

  function dedupe(list) {
    const seen = new Set();
    return list.filter((r) => {
      const k = r.id || `${r.rating}:${(r.content || '').slice(0, 40)}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }

  return { analyze, surveyStats, surveySummary, textAspects, isComplaint, isPraise, compareReviews, NEG_ANSWER, POS_ANSWER };
})();
