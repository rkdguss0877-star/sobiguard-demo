// 가입할 때 고르는 '나의 특징' — 위험도 공식이 사람마다 다르게 작동하도록 쓰는 값
// (화면·크롬 API에 의존하지 않음: 시작하기 창, 설정 화면, 판단 엔진이 함께 씀)
globalThis.SGProfile = (() => {
  const AGES = ['10대', '20대', '30대', '40대', '50대 이상'];
  const JOBS = ['학생', '직장인', '자영업·프리랜서', '주부', '쉬는 중', '기타'];
  const HABITS = [
    { id: 'often', label: '충동구매를 자주 해요' },
    { id: 'sometimes', label: '가끔 해요' },
    { id: 'rarely', label: '거의 안 해요' },
  ];
  // id는 지식베이스(SGKB) 상품 그룹 이름과 같아야 함
  const WEAK_GROUPS = [
    { id: '패션', label: '옷·신발·가방' },
    { id: '뷰티', label: '화장품·뷰티' },
    { id: '전자기기', label: '전자기기' },
    { id: '가전', label: '가전' },
    { id: '식품', label: '식품·간식' },
    { id: '완구/취미', label: '취미·게임·굿즈' },
    { id: '생활용품', label: '생활용품' },
    { id: '가구/인테리어', label: '가구·인테리어' },
    { id: '주방', label: '주방용품' },
    { id: '스포츠/레저', label: '운동·레저' },
    { id: '캠핑', label: '캠핑' },
    { id: '도서/문구', label: '책·문구' },
    { id: '반려동물', label: '반려동물' },
    { id: '유아동', label: '유아동' },
  ];
  const WEAK_MOMENTS = [
    { id: 'late_night', label: '늦은 밤 (23시~새벽)' },
    { id: 'evening', label: '퇴근·하교 후 저녁' },
    { id: 'weekend', label: '주말' },
    { id: 'payday', label: '월급·용돈 받은 직후' },
    { id: 'stress', label: '스트레스 받을 때' },
  ];
  const WEAK_TRIGGERS = [
    { id: 'urgency', label: '타임딜·한정 수량·마감 임박' },
    { id: 'discount', label: '큰 할인율' },
    { id: 'social', label: '리뷰·SNS·인플루언서 추천' },
    { id: 'freebie', label: '사은품·1+1·묶음 혜택' },
  ];

  function emptyTraits() {
    return { age: null, job: null, habit: null, weakGroups: [], weakMoments: [], weakTriggers: [] };
  }

  /** 들어온 값을 허용된 값만 남겨 정리 */
  function sanitize(t = {}) {
    const ids = (list) => new Set(list.map((x) => x.id));
    const pick = (arr, allowed) => (Array.isArray(arr) ? [...new Set(arr)].filter((v) => allowed.has(v)) : []);
    return {
      age: AGES.includes(t.age) ? t.age : null,
      job: JOBS.includes(t.job) ? t.job : null,
      habit: HABITS.some((h) => h.id === t.habit) ? t.habit : null,
      weakGroups: pick(t.weakGroups, ids(WEAK_GROUPS)),
      weakMoments: pick(t.weakMoments, ids(WEAK_MOMENTS)),
      weakTriggers: pick(t.weakTriggers, ids(WEAK_TRIGGERS)),
    };
  }

  function sanitizeGoal(g) {
    if (!g) return null;
    const amount = Math.round(Number(g.amount) || 0);
    const name = String(g.name || '').trim().slice(0, 20);
    return amount >= 10000 ? { name: name || '저축', amount } : null;
  }

  function sanitizePayday(d) {
    const n = Math.round(Number(d) || 0);
    return n >= 1 && n <= 31 ? n : null;
  }

  /** 마지막 월급날로부터 며칠 지났는지 (월급날이 그 달에 없으면 말일로) */
  function daysSincePayday(now, payday) {
    if (!payday) return null;
    const d = new Date(now);
    const dayIn = (y, m) => Math.min(payday, new Date(y, m + 1, 0).getDate());
    let y = d.getFullYear();
    let m = d.getMonth();
    if (d.getDate() < dayIn(y, m)) {
      m -= 1;
      if (m < 0) {
        m = 11;
        y -= 1;
      }
    }
    const last = new Date(y, m, dayIn(y, m)).getTime();
    return Math.floor((new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() - last) / (24 * 60 * 60 * 1000));
  }

  // ---------------------------------------------------------------- 자기소개 글 → 특징 (AI가 없을 때도 동작하는 규칙 분석)
  const GROUP_WORDS = {
    패션: /옷|신발|가방|패션|코디|원피스|운동화|니트|코트|자켓|청바지|모자/,
    뷰티: /화장품|뷰티|립스틱|틴트|향수|스킨케어|쿠션|메이크업|네일/,
    전자기기: /전자기기|전자제품|이어폰|헤드폰|헤드셋|스마트폰|휴대폰|노트북|태블릿|아이패드|키보드|마우스|게이밍 기어|카메라|스마트워치|가젯/,
    가전: /가전|청소기|에어프라이어|공기청정기|세탁기|건조기|커피머신|전자레인지/,
    식품: /야식|간식|배달|식품|과자|디저트|커피|밀키트|음식|라면|술/,
    '완구/취미': /게임|피규어|굿즈|레고|프라모델|취미|덕질|카드|보드게임|앨범/,
    생활용품: /생활용품|세제|휴지|샴푸|치약|생필품/,
    '가구/인테리어': /가구|인테리어|조명|소품|러그|커튼/,
    주방: /주방|그릇|냄비|프라이팬|컵|텀블러/,
    '스포츠/레저': /운동|헬스|골프|자전거|러닝|요가|등산|스포츠/,
    캠핑: /캠핑|텐트|차박|캠핑용품/,
    // '문구'는 "마감 문구"처럼 '글귀'라는 뜻도 있어서 문구류·문방구만, '노트'는 노트북 제외, '책'은 산책·책상 제외
    '도서/문구': /(?<![가-힣])책(?![상임장])|도서|문구류|문방구|다이어리|필기구|볼펜|노트(?!북)/,
    반려동물: /강아지|고양이|반려|펫|댕댕|냥이/,
    유아동: /아기|육아|유아|아이 옷|아이들|기저귀|분유|장난감/,
  };
  const MOMENT_WORDS = {
    late_night: /늦은 밤|밤에|밤늦|새벽|야식|자기 전|잠들기 전|밤마다|밤\s?1[0-2]시|자정|침대에서|누워서/,
    evening: /퇴근|저녁|하교|학교 끝나고|일 끝나고/,
    weekend: /주말|토요일|일요일|휴일/,
    payday: /(월급|급여|용돈|보너스|상여금?)\s?(받으면|받는 날|받고 나면|들어오면|타면|나오면|날마다)|월급날만 되면/,
    stress: /스트레스|우울|기분 전환|짜증|힘들 때|지칠 때|화날 때/,
  };
  const TRIGGER_WORDS = {
    urgency: /타임딜|한정|마감|품절|오늘만|특가|선착순/,
    discount: /할인|세일|쿠폰|싸게|최저가|핫딜/,
    social: /리뷰|후기|인스타|유튜브|sns|인플루언서|블로그|틱톡|추천/,
    freebie: /사은품|1\s?\+\s?1|증정|덤|묶음/,
  };
  const KOR_TENS = { 열: 1, 스물: 2, 스무: 2, 서른: 3, 마흔: 4, 쉰: 5, 예순: 6 };

  function ageFrom(t) {
    let m = t.match(/(\d{2})\s?(?:살|세)/);
    if (m) return decade(Number(m[1]));
    m = t.match(/(\d)0\s?대/);
    if (m) return decade(Number(m[1]) * 10);
    m = t.match(/(열|스물|스무|서른|마흔|쉰|예순)/);
    if (m) return decade(KOR_TENS[m[1]] * 10);
    if (/고등학생|중학생|고딩|중딩/.test(t)) return '10대';
    if (/대학생|대딩/.test(t)) return '20대';
    return null;
  }
  const decade = (n) => (n < 20 ? '10대' : n < 30 ? '20대' : n < 40 ? '30대' : n < 50 ? '40대' : '50대 이상');

  function jobFrom(t) {
    if (/학생|대학생|고등학생|중학생|대학원/.test(t)) return '학생';
    if (/자영업|프리랜서|사장|가게|창업|사업/.test(t)) return '자영업·프리랜서';
    if (/주부|살림|전업/.test(t)) return '주부';
    if (/취준|취업 준비|구직|백수|휴직|쉬고 있|쉬는 중|퇴사/.test(t)) return '쉬는 중';
    if (/직장인|회사원|회사|출근|퇴근|사무실|직장/.test(t)) return '직장인';
    return null;
  }

  function habitFrom(t) {
    if (/충동\s?구매를?\s?(자주|많이)|자주\s?(지르|사|질러)|많이\s?(지르|질러)|지름신|충동적|못 참/.test(t)) return 'often';
    if (/가끔|종종|때때로/.test(t)) return 'sometimes';
    if (/거의 안|잘 안 사|절약|아껴 쓰|계획적|필요한 것만/.test(t)) return 'rarely';
    return null;
  }

  function moneyFrom(numText, unit) {
    const n = Number(String(numText).replace(/,/g, ''));
    if (!n) return 0;
    if (/억/.test(unit)) return Math.round(n * 100000000);
    if (/만/.test(unit)) return Math.round(n * 10000);
    return Math.round(n);
  }

  const GOAL_WORDS = /(여행|자동차|결혼|이사|보증금|노트북|비상금|적금|목돈|등록금|유학|전세|대출|내 집|집)/g;

  function goalFrom(t) {
    // "200만 원", "3천만 원", "5백만원", "1억" + 모으/저축/목표/준비
    const m = t.match(/(\d[\d,.]*)\s?(억|천\s?만\s?원?|백\s?만\s?원?|만\s?원|만원|만|원)[^.]{0,10}?(모으|모아|저축|목표|준비)/);
    if (!m) return null;
    const unit = m[2].replace(/\s/g, '');
    const amount = /^천만/.test(unit) ? Math.round(Number(m[1].replace(/,/g, '')) * 10000000)
      : /^백만/.test(unit) ? Math.round(Number(m[1].replace(/,/g, '')) * 1000000)
        : moneyFrom(m[1], m[2]);
    // 금액 바로 앞(같은 문장 안)에 나온 목적 낱말을 이름으로 (예: "여행 가려고 200만 원 모으는 중")
    const before = t.slice(Math.max(0, m.index - 24), m.index).split(/[.!?\n]/).pop();
    const names = before.match(GOAL_WORDS);
    return amount >= 10000 ? { name: names ? names[names.length - 1] : '저축', amount } : null;
  }

  function paydayFrom(t) {
    let m = t.match(/(?:월급|급여|용돈|월급날|급여일)[^\d]{0,8}(\d{1,2})\s?일/);
    if (!m) m = t.match(/(\d{1,2})\s?일(?:에|이|날)?\s?(?:월급|급여|용돈)/);
    return m ? sanitizePayday(m[1]) : null;
  }

  /**
   * 자기소개 글에서 특징 뽑기 (규칙 분석). AI가 있으면 AI 결과로 대신하고, 없으면 이것만 씀.
   * @returns {{traits, goal, payday, summary, found: number}}
   */
  // "생활용품은 필요한 것만 사요"처럼 안 산다는 문장의 낱말은 약한 부분으로 세지 않음
  const NOT_WEAK = /필요한\s?\S*\s?만|안 사|거의 안|절대 안|잘 안|사지 않|관심 없/;

  function parseIntro(text) {
    const t = String(text || '').toLowerCase();
    const sentences = t.split(/[.!?,\n]+|(?<=[요다])\s+|(?<=인데|지만|는데|은데)\s+/).filter(Boolean);
    const pick = (map) => Object.keys(map).filter((k) => sentences.some((s) => map[k].test(s) && !NOT_WEAK.test(s)));
    const traits = sanitize({
      age: ageFrom(t),
      job: jobFrom(t),
      habit: habitFrom(t),
      weakGroups: pick(GROUP_WORDS),
      weakMoments: pick(MOMENT_WORDS),
      weakTriggers: pick(TRIGGER_WORDS),
    });
    const goal = sanitizeGoal(goalFrom(t));
    const payday = paydayFrom(t);
    const found = [traits.age, traits.job, traits.habit].filter(Boolean).length + traits.weakGroups.length + traits.weakMoments.length + traits.weakTriggers.length + (goal ? 1 : 0) + (payday ? 1 : 0);
    return { traits, goal, payday, summary: summaryOf(traits, goal), found };
  }

  // ---------------------------------------------------------------- AI가 고른 것 확인 (글에 근거가 있는지)
  // 작은 AI는 글에 없는 것(예: "늦은 밤", "스트레스", 모으는 돈)을 지어내 고르기도 함 → 아래 낱말이 글에 있을 때만 받아들임.
  // 규칙 분석보다 넓게 잡아서, 규칙이 놓친 다른 표현("힘든 날엔 보상 심리로")은 AI 덕분에 찾을 수 있게 함
  const EV_GROUP = {
    패션: /옷|신발|가방|패션|코디|의류|바지|티셔츠|셔츠|스커트|원피스|운동화|구두|부츠|패딩|코트|자켓|니트|모자|액세서리|악세사리|주얼리/,
    뷰티: /화장|뷰티|립|틴트|향수|스킨|로션|선크림|쿠션|파운데이션|마스카라|네일|팩/,
    전자기기: /전자|기기|이어폰|헤드폰|헤드셋|스마트폰|휴대폰|노트북|태블릿|아이패드|키보드|마우스|카메라|워치|충전기|게임기|닌텐도|플스|가젯|컴퓨터|모니터/,
    가전: /가전|청소기|에어프라이어|공기청정기|세탁기|건조기|커피머신|전자레인지|냉장고|선풍기|에어컨|밥솥|믹서|드라이기|안마기/,
    식품: /야식|간식|배달|식품|과자|디저트|커피|밀키트|음식|라면|술|먹을|과일|고기|음료|빵|치킨|피자/,
    '완구/취미': /게임|피규어|굿즈|레고|프라모델|취미|덕질|보드게임|앨범|장난감|키덜트|캐릭터|포토카드/,
    생활용품: /생활용품|세제|휴지|물티슈|샴푸|치약|생필품|청소용품/,
    '가구/인테리어': /가구|인테리어|조명|소품|러그|커튼|침대|소파|책상|의자|수납/,
    주방: /주방|그릇|냄비|프라이팬|컵|텀블러|식기|도마|밀폐용기/,
    '스포츠/레저': /운동|헬스|골프|자전거|러닝|요가|등산|스포츠|운동복/,
    캠핑: /캠핑|텐트|차박|타프|버너|침낭/,
    '도서/문구': GROUP_WORDS['도서/문구'],
    반려동물: /강아지|고양이|반려|펫|댕댕|냥이|사료|간식/,
    유아동: /아기|육아|유아|아이 옷|아이들|기저귀|분유|장난감|아이 거/,
  };
  const EV_MOMENT = {
    late_night: /밤|새벽|야식|자기 전|잠들기|잠 안|침대|누워|자정|12시/,
    evening: /저녁|퇴근|하교|일 끝나|학교 끝나|수업 끝나/,
    weekend: /주말|토요일|일요일|휴일|쉬는 날/,
    payday: /(월급|급여|용돈|보너스|상여금?)[^.!?]{0,12}(받으면|받는 날|받고 나면|받고 나서|들어오면|들어온 날|타면|나오면|날마다|날만 되면|직후)|월급날만 되면/,
    stress: /스트레스|우울|기분 전환|짜증|힘든|힘들|지칠|지친|화날|화가 나|외로|보상 심리|보상심리/,
  };
  const EV_TRIGGER = {
    urgency: /타임딜|한정|마감|품절|오늘만|선착순|임박|놓칠|마지막 기회|급해/,
    discount: /할인|세일|쿠폰|싸게|싼 |최저가|핫딜|특가|가격이 내려|떨이/,
    social: /리뷰|후기|인스타|유튜브|sns|인플루언서|블로그|틱톡|추천|광고|협찬|연예인|친구가/,
    freebie: /사은품|1\s?\+\s?1|증정|덤|묶음|샘플|기획 세트/,
  };

  /** 글에 근거가 있는 항목 (자주 사는 것은 "필요한 것만 산다" 같은 문장 제외) */
  function evidence(text) {
    const t = String(text || '').toLowerCase();
    const sentences = t.split(/[.!?,\n]+|(?<=[요다])\s+|(?<=인데|지만|는데|은데)\s+/).filter(Boolean);
    const has = (map, notWeak) => new Set(Object.keys(map).filter((k) => sentences.some((s) => map[k].test(s) && !(notWeak && NOT_WEAK.test(s)))));
    return { groups: has(EV_GROUP, true), moments: has(EV_MOMENT, true), triggers: has(EV_TRIGGER, false) };
  }

  /** AI가 찾은 모으는 돈·월급날이 글에 근거가 있는지 */
  const MONEY_RE = /\d[\d,.]*\s?(억|천|백|만|원)|[일이삼사오육칠팔구십백천]+\s?(만|억)\s?원?/;
  function goalSupported(text, goal) {
    const t = String(text || '');
    if (!goal || !/모으|모아|저축|목표|준비|적금|마련/.test(t) || !MONEY_RE.test(t)) return false;
    const name = String(goal.name || '').replace(/\s/g, '');
    return !name || name.length <= 12 && (t.replace(/\s/g, '').includes(name) || /^(여행|자동차|차|결혼|이사|보증금|노트북|비상금|적금|목돈|등록금|유학|전세|대출|집|저축)$/.test(name));
  }
  function paydaySupported(text, day) {
    return !!day && /(월급|급여|용돈|월급날|급여일)/.test(String(text || '')) && new RegExp(`(^|\\D)${Number(day)}\\s?일`).test(String(text || ''));
  }

  const SHORT = {
    late_night: '늦은 밤', evening: '퇴근 후 저녁', weekend: '주말', payday: '월급 직후', stress: '스트레스 받을 때',
    urgency: '마감·한정 문구', discount: '큰 할인', social: '리뷰·SNS 추천', freebie: '사은품·묶음 혜택',
  };

  // 받침에 맞는 조사 (이 파일은 다른 모듈 없이도 돌아야 해서 따로 둠)
  const objectJosa = (word) => {
    const last = [...String(word)].reverse().find((ch) => /[가-힣]/.test(ch));
    return `${word}${last && (last.charCodeAt(0) - 0xac00) % 28 !== 0 ? '을' : '를'}`;
  };

  /** 소비 성향 한두 문장 요약 */
  function summaryOf(t, goal) {
    if (!t) return '';
    const label = (list, ids) => ids.map((id) => SHORT[id] || (list.find((x) => x.id === id) || {}).label).filter(Boolean);
    const who = [t.age, t.job].filter(Boolean).join(' ');
    const parts = [];
    if (t.weakGroups.length) parts.push(`${objectJosa(label(WEAK_GROUPS, t.weakGroups).slice(0, 3).join(', '))} 자주 사는 편`);
    if (t.weakMoments.length) parts.push(`${label(WEAK_MOMENTS, t.weakMoments).slice(0, 2).join('·')}에 지갑이 잘 열림`);
    if (t.weakTriggers.length) parts.push(`${label(WEAK_TRIGGERS, t.weakTriggers).slice(0, 2).join('·')}에 끌림`);
    const habit = { often: '충동구매가 잦은', sometimes: '가끔 충동구매하는', rarely: '계획적으로 사는' }[t.habit];
    let s = `${who ? `${who}, ` : ''}${habit ? `${habit} 사람` : '쇼핑 습관을 알아 가는 중'}`;
    if (parts.length) s += ` — ${parts.join(', ')}`;
    if (goal) s += `. '${goal.name}'에 ${Math.round(goal.amount / 10000).toLocaleString('ko-KR')}만 원 모으는 중`;
    return `${s}.`;
  }

  /** 사람이 읽는 요약 (설정 화면·메뉴) */
  function describe(t, goal, payday) {
    if (!t) return '아직 정하지 않았어요';
    const label = (list, ids) => ids.map((id) => (list.find((x) => x.id === id) || {}).label).filter(Boolean);
    const parts = [];
    if (t.age || t.job) parts.push([t.age, t.job].filter(Boolean).join(' · '));
    const habit = HABITS.find((h) => h.id === t.habit);
    if (habit) parts.push(habit.label);
    if (t.weakGroups.length) parts.push(`자주 사게 되는 것: ${label(WEAK_GROUPS, t.weakGroups).join(', ')}`);
    if (t.weakMoments.length) parts.push(`약해지는 때: ${label(WEAK_MOMENTS, t.weakMoments).join(', ')}`);
    if (t.weakTriggers.length) parts.push(`끌리는 것: ${label(WEAK_TRIGGERS, t.weakTriggers).join(', ')}`);
    if (goal) parts.push(`모으는 돈: ${goal.name} ${Math.round(goal.amount / 10000).toLocaleString('ko-KR')}만 원`);
    if (payday) parts.push(`월급날 매달 ${payday}일`);
    return parts.join(' / ') || '아직 정하지 않았어요';
  }

  return { AGES, JOBS, HABITS, WEAK_GROUPS, WEAK_MOMENTS, WEAK_TRIGGERS, emptyTraits, sanitize, sanitizeGoal, sanitizePayday, daysSincePayday, describe, parseIntro, summaryOf, evidence, goalSupported, paydaySupported };
})();
