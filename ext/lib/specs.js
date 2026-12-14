// 상품 핵심 정보(세부사항): 상품명·상세 정보 표에서 사양을 뽑고, 여러 상품을 같은 기준(단위 가격 등)으로 비교
// (화면·크롬 API에 의존하지 않음: 상품 패널·비교표·테스트가 함께 씀)
globalThis.SGSpecs = (() => {
  const T = globalThis.SGText;
  const num = (s) => Number(String(s).replace(/,/g, ''));
  const fmtNum = (n) => (Number.isInteger(n) ? n.toLocaleString('ko-KR') : String(Math.round(n * 10) / 10));

  const COLOR_RE = /(블랙|화이트|그레이|실버|골드|네이비|베이지|핑크|레드|블루(?!투스)|그린|퍼플|민트|아이보리|브라운|카키|오렌지|옐로우|크림|차콜|로즈골드|스페이스\s?그레이)/;
  // 상품명에서 '1+1', '2+1' 같은 묶음
  const BUNDLE_RE = /(\d)\s?\+\s?(\d)/;

  /**
   * 상품명에서 양 읽기: {ml, g, count, countUnit} (묶음 "500ml x 24개", "2L*6", "1+1"도 계산)
   * 옵션 묶음 "미스틱레인 120매, 1개+아이스플라워 120매, 1개"는 두 상품의 양을 더함 (실제 11번가 상품명 — 120매로 잘못 읽던 것)
   */
  function measure(name) {
    const t = String(name || '').replace(/[，]/g, ',');
    const parts = t.split(/\s*\+\s*(?=[^\d\s+])/).filter((x) => x.trim());
    if (parts.length >= 2) {
      const ms = parts.map(measureOne);
      const sum = (f) => ms.reduce((s, m) => s + f(m), 0);
      if (ms.every((m) => m.ml)) return { ml: sum((m) => m.ml * (m.count || 1)), g: null, count: null, countUnit: null };
      if (ms.every((m) => m.g)) return { ml: null, g: sum((m) => m.g * (m.count || 1)), count: null, countUnit: null };
      if (ms.every((m) => m.count && !m.ml && !m.g && m.countUnit === ms[0].countUnit)) return { ml: null, g: null, count: sum((m) => m.count), countUnit: ms[0].countUnit };
    }
    return measureOne(t);
  }

  function measureOne(name) {
    const t = String(name || '');
    const out = { ml: null, g: null, count: null, countUnit: null };
    const vol = t.match(/(\d+(?:[.,]\d+)?)\s?(ml|mL|ML|l|L|리터)(?![a-zA-Z])/);
    if (vol) out.ml = num(vol[1].replace(',', '.')) * (/^(l|L|리터)$/.test(vol[2]) ? 1000 : 1);
    const wt = t.match(/(\d+(?:[.,]\d+)?)\s?(kg|KG|Kg|g|그램|킬로)(?![a-zA-Z])/);
    if (wt) out.g = num(wt[1].replace(',', '.')) * (/k|킬로/i.test(wt[2]) ? 1000 : 1);
    // 묶음 수: "x 24", "*6", "24개입", "3팩"
    const amount = vol || wt;
    let count = null;
    let countUnit = null;
    if (amount) {
      const after = t.slice(amount.index + amount[0].length, amount.index + amount[0].length + 12);
      const m = after.match(/^\s?[x×X*]\s?(\d+)\s?(개|입|병|캔|팩|봉|박스)?/);
      if (m) {
        count = num(m[1]);
        countUnit = m[2] || '개';
      }
    }
    if (!count) {
      const units = [...t.matchAll(/(\d+)\s?(개입|매입|개|입|매|팩|롤|캡슐|정|포|병|캔|봉|구|족|켤레|장|박스|세트)(?![가-힣])/g)];
      if (units.length) {
        const [a, b] = units;
        count = num(a[1]);
        let unit = a[2];
        if (b) {
          const between = t.slice(a.index + a[0].length, b.index);
          // "[60매+60매]"처럼 같은 단위를 '+'로 이으면 더함, "100매 x 10팩"·"120매, 1개"처럼 단위가 다르면 곱함, 같은 말이 되풀이되면 하나만
          if (b[2] === a[2]) count = /\+/.test(between) ? count + num(b[1]) : count;
          else {
            count *= num(b[1]);
            if (/^(매|매입|입|개입|롤|캡슐|정|포|장|구)$/.test(b[2])) unit = b[2];
          }
        }
        countUnit = { 개입: '개', 매입: '매', 입: '개' }[unit] || unit;
      }
    }
    const bundle = t.match(BUNDLE_RE);
    if (bundle) count = (count || 1) * (num(bundle[1]) + num(bundle[2]));
    if (count && count > 0 && count < 10000) {
      out.count = count;
      out.countUnit = countUnit || '개';
    }
    return out;
  }

  /** 상품명에서 읽는 핵심 사양 [{label, value}] */
  function titleSpecs(name) {
    const t = String(name || '');
    const m = measure(t);
    const out = [];
    const add = (label, value) => value && out.push({ label, value, src: 'title' });
    if (m.ml) add('용량', m.ml >= 1000 ? `${fmtNum(m.ml / 1000)}L` : `${fmtNum(m.ml)}ml`);
    if (m.g) add('중량', m.g >= 1000 ? `${fmtNum(m.g / 1000)}kg` : `${fmtNum(m.g)}g`);
    if (m.count && m.count > 1) add('수량', `${fmtNum(m.count)}${m.countUnit}`);
    const storage = t.match(/(\d+)\s?(GB|TB|기가|테라)(?![a-zA-Z])/i);
    if (storage) add('저장 공간', `${storage[1]}${/t|테라/i.test(storage[2]) ? 'TB' : 'GB'}`);
    const mah = t.match(/(\d{3,5})\s?mAh/i);
    if (mah) add('배터리', `${num(mah[1]).toLocaleString('ko-KR')}mAh`);
    const watt = t.match(/(\d{2,5})\s?W(?![a-zA-Z])/);
    if (watt) add('출력', `${watt[1]}W`);
    const screen = t.match(/(\d{2,3}(?:\.\d)?)\s?(인치|형|")/);
    if (screen) add('화면', `${screen[1]}${screen[2] === '형' ? '형' : '인치'}`);
    const shoe = t.match(/(2[2-9]\d|3[0-2]\d)\s?mm/);
    if (shoe) add('사이즈', `${shoe[1]}mm`);
    const color = t.match(COLOR_RE);
    if (color) add('색상', color[1]);
    const P = globalThis.SGPrice;
    // 모델명은 상품명에 그대로 있는 것만 (띄어쓴 두 낱말이 붙어 버린 것 제외, 예: "S24 5G")
    const plain = t.toUpperCase().replace(/-/g, '');
    const code = P && P.modelCodes ? P.modelCodes(t).find((c) => plain.includes(c)) : null;
    if (code) add('모델', code);
    return out;
  }

  /**
   * 단위 가격 기준 정하기 (이 상품을 기준으로, 비교하는 상품도 같은 기준으로 계산)
   * @returns {{kind:'ml'|'g'|'count', per:number, label:string}|null}
   */
  function unitBasis(name) {
    const m = measure(name);
    // 양이 적으면 10ml(g)당, 많으면 1L(kg)당
    const per = (total) => (total < 50 ? 10 : total >= 3000 ? 1000 : 100);
    if (m.ml) {
      const p = per(m.ml * (m.count || 1));
      return { kind: 'ml', per: p, label: p === 1000 ? '1L당' : `${p}ml당` };
    }
    if (m.g) {
      const p = per(m.g * (m.count || 1));
      return { kind: 'g', per: p, label: p === 1000 ? '1kg당' : `${p}g당` };
    }
    if (m.count && m.count > 1) return { kind: 'count', per: m.count >= 100 ? 10 : 1, unit: m.countUnit, label: `${m.count >= 100 ? 10 : 1}${m.countUnit}당` };
    return null;
  }

  /** 기준에 맞춘 단위 가격 (양을 알 수 없거나 종류가 다르면 null) */
  function unitPrice(name, price, basis = unitBasis(name)) {
    if (!basis || !(price > 0)) return null;
    const m = measure(name);
    let total = null;
    if (basis.kind === 'ml' && m.ml) total = m.ml * (m.count || 1);
    if (basis.kind === 'g' && m.g) total = m.g * (m.count || 1);
    if (basis.kind === 'count' && m.count && !m.ml && !m.g) total = m.count;
    if (!total) return null;
    return { value: Math.round((price / total) * basis.per), label: basis.label };
  }

  // ---------------------------------------------------------------- 상세 정보 표에서 고르기
  // 구매 판단에 중요한 항목 (먼저 보여 줌)
  const KEY_LABEL = /(모델|품명|용량|중량|무게|크기|사이즈|치수|규격|배터리|재생|사용\s?시간|충전|소재|재질|색상|컬러|구성|수량|출력|소비\s?전력|정격|해상도|화면|저장|메모리|램|RAM|CPU|프로세서|연결|블루투스|방수|소음|노이즈|출시|제조\s?국|원산지|유통\s?기한|소비\s?기한|칼로리|열량|성분|원재료|전원|호환|보증|에너지|효율|등급|두께|높이|너비|길이|인원|사용\s?연령|맛|향)/i;
  // 판매·배송·상담 안내처럼 상품 비교와 상관없는 항목
  const NOISE_LABEL = /(상품\s?번호|판매자|사업자|상호|대표자|고객\s?센터|전화|연락처|문의|반품|교환|환불|배송\s?(방법|기간|지역)|택배|결제|카드|할부|포인트|적립|쿠폰|주의\s?사항|품질\s?보증\s?기준|소비자\s?상담|A\/S\s?(책임자|전화)|인증\s?(번호|정보)|신고|통신\s?판매|영수증|리뷰|평점|조회|찜|e-?mail|이메일|주소|홈페이지|공정\s?거래|상품\s?상태|배송\s?가능|A\/S\s?안내|해외\s?셀러|해외\s?거주|국내\s?거주|구매\s?대행|현금\s?영수증|세금\s?계산서|발송|출고|묶음\s?배송|도서\s?산간|제주)/i;
  const BOILERPLATE = /(관련\s?법|소비자\s?분쟁|상세\s?(페이지|설명)\s?참조|상품\s?상세|별도\s?표기|해당\s?(없음|사항\s?없음)|문의\s?바|참고\s?바|영수증|발행|판매자에게|불가|참조)/;

  /** 표·JSON-LD에서 모은 '항목: 값' 정리 (잡음 빼고, 중요한 항목 먼저) */
  function pickKeySpecs(pairs, max = 8) {
    const seen = new Set();
    const ok = [];
    for (const p of pairs || []) {
      const label = T.truncate(String(p.label || '').replace(/[:：]\s*$/, ''), 18);
      const value = T.truncate(String(p.value || ''), 60);
      // 값이 '.', '-'처럼 내용이 없거나 너무 긴 안내문이면 건너뜀
      if (!label || !value || value.replace(/[\s.\-·:]/g, '').length < 1 || value.length > 58 || seen.has(label)) continue;
      if (NOISE_LABEL.test(label) || BOILERPLATE.test(value)) continue;
      seen.add(label);
      ok.push({ label, value, src: p.src || 'page', key: KEY_LABEL.test(label) });
    }
    return [...ok.filter((p) => p.key), ...ok.filter((p) => !p.key)].slice(0, max).map(({ key, ...p }) => p);
  }

  /** 상세 정보 + 상품명 사양 합치기 (같은 뜻의 항목은 상세 정보를 우선) */
  function mergeSpecs(pagePairs, name, max = 10) {
    const page = pickKeySpecs(pagePairs, max);
    const same = { 용량: /용량/, 중량: /중량|무게/, 수량: /수량|구성/, '저장 공간': /저장|용량/, 배터리: /배터리/, 출력: /출력|전력/, 화면: /화면|크기/, 사이즈: /사이즈|크기/, 색상: /색상|컬러/, 모델: /모델|품번/ };
    const extra = titleSpecs(name).filter((s) => !page.some((p) => (same[s.label] || new RegExp(s.label)).test(p.label)));
    return [...page, ...extra].slice(0, max);
  }

  // ---------------------------------------------------------------- 상세 정보 전체 정리 (쇼핑몰의 표를 일일이 찾아보지 않도록)
  /** 긴 법정 표기 항목 이름 줄이기: "용도(표백제의 경우 …) 및 제형" → "용도 및 제형", "안전기준적합확인신고번호 또는 …" → "안전기준적합확인신고번호" */
  function cleanLabel(label) {
    const parts = String(label || '').replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').split(/\s또는\s/);
    // "용량 또는 수량"처럼 짧은 것은 '용량·수량'으로 둘 다, 긴 법정 문구는 앞부분만
    const words = parts.length === 2 ? parts.flatMap((x) => x.split(/\s*,\s*/)).map((x) => x.trim()).filter(Boolean) : [];
    const joined = words.length >= 2 && words.length <= 5 && words.every((x) => x.length <= 6) ? words.join('·') : parts[0];
    return joined
      .replace(/[ㆍ]/g, '·')
      .replace(/\s+,/g, ',')
      .replace(/\s*,\s*$/, '')
      .replace(/[:：]\s*$/, '')
      .replace(/\s+/g, ' ')
      .trim();
  }
  // 값이 '상세 설명(이미지)을 보라'는 뜻이거나 '해당 없음'인 경우 — 표시는 하되 흐리게
  const REF_VALUE = /(상세\s?(설명|페이지|정보|이미지)?\s?참조|상세설명\s?참조|컨텐츠\s?참조|콘텐츠\s?참조|이미지\s?참조|상품\s?상세\s?참조)/;
  /** 값이 아니라 '어디를 보라'는 안내 문구인지 (예: '상품상세설명 참조', '상세페이지 참고 바랍니다', '별도 표기') — AI가 이걸 값으로 옮겨 적기도 함 */
  const isRefValue = (v) => {
    const s = String(v || '').replace(/\s+/g, ' ').trim();
    if (!s) return false;
    if (REF_VALUE.test(s) && s.length <= 40) return true;
    return s.length <= 30 && /((상세|상품|설명|페이지|이미지|본문|컨텐츠|콘텐츠)\s?)+(참조|참고)|별도\s?(표기|표시)|^(참조|참고)/.test(s);
  };
  const NONE_VALUE = /^(해당\s?(사항)?\s?없음|없음|-|\.)$/;
  const MISSING_VALUE = /^(내용\s?없음|정보\s?없음|미기재|미표기|미입력)$/;
  // 브랜드·제조자로 쓸 수 없는 값 (실제 11번가: 브랜드 '기타')
  const GENERIC_NAME = /^(기타|기타\s?브랜드|없음|해당\s?없음|자체\s?(제작|브랜드)|노\s?브랜드|etc\.?|-)$/i;
  // 연락처·주소·사업자 번호처럼 비교에 쓸모없고 개인 정보에 가까운 줄
  const DROP_LABEL = /전화|연락처|고객\s?센터|e-?mail|이메일|주소|사업자\s?(등록)?\s?번호|사업자\s?구분|통신\s?판매|대표자|영수증|상품\s?번호|소재지|반품\/교환지|보내실\s?곳|받는\s?곳|반송지|출고지/i;

  /** 표 제목과 내용으로 묶음 종류 정하기 */
  function sectionKind(title, rows) {
    const t = String(title || '');
    const labels = (rows || []).map((r) => r.label).join(' ');
    if (/판매자\s?평가/.test(t)) return 'seller';
    if (/반품|교환|배송/.test(t)) return 'shipping';
    if (/판매자|사업자/.test(t)) return 'seller';
    if (/제공\s?고시|필수\s?표기|표기\s?정보|고시/.test(t)) return 'notice';
    if (/상품\s?상태|상품\s?번호|배송\s?방법|영수증|A\/S/.test(labels)) return 'sale';
    if (/상호|통신\s?판매|사업자/.test(labels)) return 'seller';
    if (/반품|교환\s?배송비/.test(labels)) return 'shipping';
    if (/품목|제조국|제조연월|신고번호|화학물질/.test(labels) && (rows || []).length >= 4) return 'notice';
    return 'spec';
  }
  const GROUPS = [
    { kind: 'spec', title: '주요 사양' },
    { kind: 'notice', title: '제품 정보 (법정 표기)' },
    { kind: 'sale', title: '판매 정보' },
    { kind: 'shipping', title: '배송·교환·반품' },
    { kind: 'seller', title: '판매자' },
  ];

  /**
   * 상세 정보 정리: 표 제목별로 묶고, 긴 항목 이름을 줄이고, '상세 참조'·'해당 없음'은 표시만, 연락처는 뺌
   * @param {Array<{title, rows:[{label, value}]}>} sections
   * @returns {{groups: [{kind, title, rows: [{label, value, ref, none}]}], count}}
   */
  function organize(sections) {
    const byKind = new Map();
    for (const s of sections || []) {
      const kind = sectionKind(s.title, s.rows || []);
      for (const r of s.rows || []) {
        const label = cleanLabel(r.label);
        let value = String(r.value || '').replace(/\s+/g, ' ').trim();
        if (!label || !value || label.length > 30 || DROP_LABEL.test(label)) continue;
        // 인증 안내문이 길면 인증번호만 (예: '제품안전 인증검색 인증번호: R-C-SEC-SMR640 인증번호를 클릭하시면…')
        if (value.length > 60 && factKeys(label).includes('cert')) {
          const kc = value.match(KC_RE);
          if (kc) value = kc[1];
        }
        // 고객센터 전화번호만 적힌 안내(A/S 안내 등)는 뺌
        if (/A\/S|상담|안내/.test(label) && /\d{2,4}-\d{3,4}(-\d{4})?/.test(value)) continue;
        if (kind === 'seller' && !/판매자|만족도|응답률/.test(label)) continue;
        const list = byKind.get(kind) || [];
        if (list.some((x) => x.label === label)) continue;
        // '내용없음'은 판매자가 적지 않은 것 — 다른 곳에서 찾으면 채움
        // generic: 브랜드·제조자를 '기타'·'자체 제작'처럼만 적은 것 (실제 11번가 버즈4 프로: 브랜드 '기타') — 정보가 아니라 '안 적음'에 가까움
        list.push({ label, value: T.truncate(value, 140), ref: REF_VALUE.test(value) && value.replace(REF_VALUE, '').replace(/[\s,·/]/g, '').length < 3, none: NONE_VALUE.test(value), missing: MISSING_VALUE.test(value), generic: /브랜드|제조(자|사|원)|수입(자|원)/.test(label) && GENERIC_NAME.test(value.trim()) });
        byKind.set(kind, list);
      }
    }
    const groups = GROUPS.map((g) => ({ ...g, rows: byKind.get(g.kind) || [] })).filter((g) => g.rows.length);
    return { groups, count: groups.reduce((n, g) => n + g.rows.length, 0) };
  }

  /** 한눈에 볼 핵심 사양: 주요 사양 전부 + 법정 표기·판매 정보 중 중요한 항목 (내용이 있는 것만) */
  function keyRows(organized) {
    const out = [];
    const seen = new Set();
    for (const g of (organized && organized.groups) || []) {
      if (g.kind === 'shipping' || g.kind === 'seller') continue;
      for (const r of g.rows) {
        if (r.ref || r.none || r.missing || r.generic || seen.has(r.label)) continue;
        if (g.kind !== 'spec' && !KEY_LABEL.test(r.label) && !/품목|용도|제형|제조사|제조국|브랜드|원산지|소비기한|유통기한|어린이/.test(r.label)) continue;
        seen.add(r.label);
        out.push({ label: r.label, value: r.value, src: 'table', via: r.inferred || null });
      }
    }
    return out;
  }

  // ---------------------------------------------------------------- 상품 비교표
  /**
   * 상품 여러 개를 같은 기준으로 비교 (첫 번째가 지금 보는 상품)
   * @param {Array} items [{name, price, rating, reviewCount, site, mall, specs?:[{label,value}], delivery?}]
   * @returns {{basis, rows: [{label, cells: [{text, best}]}]}}
   */
  function compareTable(items) {
    const list = (items || []).filter(Boolean);
    if (!list.length) return { basis: null, rows: [] };
    const basis = unitBasis(list[0].name);
    const rows = [];
    const row = (label, values, better, fmt) => {
      const vals = values.map((v) => (v == null || Number.isNaN(v) ? null : v));
      if (vals.filter((v) => v != null).length === 0) return;
      const nums = vals.filter((v) => typeof v === 'number');
      const best = better && nums.length >= 2 ? (better === 'min' ? Math.min(...nums) : Math.max(...nums)) : null;
      rows.push({ label, cells: vals.map((v) => ({ text: v == null ? '—' : fmt ? fmt(v) : String(v), best: best != null && v === best })) });
    };
    row('가격', list.map((i) => i.price || null), 'min', (v) => T.won(v));
    if (basis) row(`단위 가격 (${basis.label})`, list.map((i) => (unitPrice(i.name, i.price, basis) || {}).value ?? null), 'min', (v) => T.won(v));
    row('평점', list.map((i) => (i.rating ? Number(i.rating) : null)), 'max', (v) => `★${v}`);
    row('리뷰 수', list.map((i) => (i.reviewCount ? Number(i.reviewCount) : null)), 'max', (v) => `${v.toLocaleString('ko-KR')}개`);
    // 사양: 두 상품 이상에 있는 항목만 (한 상품에만 있는 항목은 '핵심 정보'에서 보여 줌)
    const specsOf = list.map((i) => mergeSpecs(i.specs || [], i.name, 12));
    const labels = [];
    for (const s of specsOf.flat()) if (!labels.includes(s.label)) labels.push(s.label);
    for (const label of labels) {
      const vals = specsOf.map((ss) => (ss.find((s) => s.label === label) || {}).value || null);
      if (vals.filter(Boolean).length >= 2) row(label, vals);
    }
    if (list.some((i) => i.delivery)) row('배송', list.map((i) => i.delivery || null));
    return { basis, rows };
  }

  // ---------------------------------------------------------------- '상세페이지 참조'로만 적힌 항목 채우기
  // 판매자가 법정 표기 표에 '상세페이지 참조'라고만 적어도, 다른 표·상품 데이터·상품 설명 글·상품명·브랜드에서 같은 정보를 찾아 채움
  // (실제 쿠팡 상품: 품명·KC 인증·출시년월·제조자·제조국·크기가 모두 '상세페이지 참조'라 정리한 의미가 없던 문제)
  const FACT_KEYS = [
    { key: 'name', re: /품명|제품명|상품명/ },
    { key: 'model', re: /모델|품번|형명/ },
    { key: 'maker', re: /제조(자|사|원|업자)|수입(자|원|업자)|판매원/ },
    { key: 'origin', re: /제조국|원산지|생산국|제조\s?국가/ },
    { key: 'size', re: /크기|치수|사이즈|규격/ },
    { key: 'weight', re: /중량|무게/ },
    { key: 'amount', re: /용량|수량|매수|개수/ },
    { key: 'cert', re: /KC|인증|신고\s?번호|승인\s?번호|적합성/ },
    { key: 'release', re: /출시|제조\s?(연월|년월|일)/ },
    { key: 'color', re: /색상|컬러/ },
    { key: 'material', re: /소재|재질|원단/ },
    { key: 'brand', re: /브랜드/ },
    { key: 'power', re: /소비\s?전력|정격\s?(전압|출력)/ },
  ];
  function factKeys(label) {
    const l = String(label || '');
    // '동일모델의 출시년월'은 출시일, 'KC 인증정보'는 인증 — 이름에 '모델'·'정보'가 들어 있어도 그것만 (실제 11번가에서 출시년월에 상품번호가 들어간 문제)
    if (/출시|제조\s?(연월|년월|일)/.test(l)) return ['release'];
    if (/KC|인증|신고\s?번호|승인\s?번호|적합성/.test(l)) return ['cert'];
    if (/상품\s?번호|주문\s?번호/.test(l)) return [];
    return FACT_KEYS.filter((f) => f.re.test(l)).map((f) => f.key);
  }

  // 상품 설명 글에서 '항목: 값'으로 적힌 줄 (항목 이름 → 종류)
  const LINE_LABELS = [
    ['origin', /^(제조국|원산지|생산국|제조\s?국가)$/],
    ['maker', /^(제조(사|자|원|업자)|수입(자|원|업자))$/],
    ['model', /^(모델명|모델|모델\s?번호|품번)$/],
    ['size', /^(크기|사이즈|치수|규격|제품\s?크기)$/],
    ['weight', /^(무게|중량|제품\s?무게)$/],
    ['color', /^(색상|컬러)$/],
    ['material', /^(소재|재질)$/],
    ['release', /^(출시\s?(년월|연월|일)?|제조\s?(년월|연월))$/],
    ['cert', /^(KC\s?(인증)?\s?(번호|정보)?|인증\s?번호|전파\s?인증)$/i],
    ['power', /^(소비\s?전력|정격\s?전압)$/],
  ];
  // 어디에 있든 알아볼 수 있는 값: KC 인증번호 모양, 'W x D x H mm' 크기
  const KC_RE = /\b(R-[RC]-[A-Za-z0-9]{2,6}-[A-Za-z0-9-]{2,24}|MSIP-[A-Z]{2,4}-[A-Za-z0-9-]{3,24}|[A-Z]{2}\d{5,6}-\d{4,6}[A-Z]?)\b/;
  const DIM_RE = /(\d{1,4}(?:\.\d+)?\s?[x×X*]\s?\d{1,4}(?:\.\d+)?(?:\s?[x×X*]\s?\d{1,4}(?:\.\d+)?)?\s?(?:mm|cm))\b/;

  /**
   * 채워 넣을 정보 모으기 (먼저 찾은 것이 우선: 다른 표 → 상품 데이터 → 상품 설명 글 → 상품명 → 브랜드)
   * @param {{name, brand, ldFacts:[{label,value}], text, sections:[{title, rows}]}} o
   * @returns {Array<{key, value, src}>}
   */
  function factsFrom({ name = '', brand = '', ldFacts = [], text = '', sections = [] } = {}) {
    const facts = [];
    const add = (key, value, src) => {
      const v = String(value || '').replace(/\s+/g, ' ').trim();
      if (!v || v.length > 80 || REF_VALUE.test(v) || NONE_VALUE.test(v) || MISSING_VALUE.test(v) || facts.some((f) => f.key === key)) return;
      if ((key === 'brand' || key === 'maker') && GENERIC_NAME.test(v)) return;
      facts.push({ key, value: v, src });
    };
    for (const s of sections || []) {
      for (const r of s.rows || []) {
        const label = cleanLabel(r.label);
        const v = String(r.value || '').replace(/\s+/g, ' ').trim();
        if (!v || DROP_LABEL.test(label) || REF_VALUE.test(v) || NONE_VALUE.test(v)) continue;
        const keys = factKeys(label);
        // 긴 안내문 속의 KC 인증번호 (실제 11번가: '적합성평가 … 인증번호: R-C-SEC-SMR640 인증번호를 클릭하시면…')
        if (keys.includes('cert') && v.length > 80) {
          const kc = v.match(KC_RE);
          if (kc) add('cert', kc[1], '다른 표');
          continue;
        }
        if (v.length > 80) continue;
        for (const k of keys) add(k, v, '다른 표');
      }
    }
    for (const f of ldFacts || []) for (const k of factKeys(f.label)) add(k, f.value, '상품 데이터');
    const lines = String(text || '').split(/\n+/).map((l) => l.trim()).filter((l) => l && l.length <= 240).slice(0, 600);
    for (const line of lines) {
      // "크기: 18 x 21 mm 무게: 4.8g"처럼 한 줄에 여러 항목이 있으면 다음 항목 이름 앞에서 나눔
      for (const part of line.split(/\s{2,}|\s[|/]\s|\t|·|\s(?=(?:무게|중량|크기|사이즈|치수|색상|컬러|제조국|원산지|제조사|제조자|수입자|모델명|모델|소재|재질|KC|출시|소비전력)\s*[:：])/)) {
        const m = part.match(/^\s*([가-힣A-Za-z][가-힣A-Za-z\s]{0,11}?)\s*[:：]\s*(.{1,60})$/);
        if (!m) continue;
        for (const [key, re] of LINE_LABELS) if (re.test(m[1].trim())) add(key, m[2], '상품 설명 글');
      }
    }
    const flat = lines.join(' ');
    const kc = flat.match(KC_RE);
    if (kc) add('cert', kc[1], '상품 설명 글');
    const dim = flat.match(DIM_RE);
    if (dim) add('size', dim[1], '상품 설명 글');
    const P = globalThis.SGPrice;
    if (P && name) {
      const code = P.modelCodes(name)[0];
      if (code) {
        // 'SM-R630'처럼 하이픈 앞부분까지 모델명이므로 그 낱말 전체를 씀
        const token = String(name).split(/[\s,()[\]/]+/).find((w) => w.toUpperCase().replace(/[\s-]/g, '').includes(code));
        add('model', token || code, '상품명');
      }
      add('name', P.cleanName(name, 8), '상품명');
    }
    const TITLE_KEY = { 용량: 'amount', 중량: 'weight', 수량: 'amount', 화면: 'size', 사이즈: 'size', 색상: 'color', 모델: 'model' };
    for (const s of titleSpecs(name)) if (TITLE_KEY[s.label]) add(TITLE_KEY[s.label], s.value, '상품명');
    if (brand) add('brand', brand, '브랜드');
    return facts;
  }

  /** 정리한 표의 '상세페이지 참조' 줄을 찾은 정보로 채움 (어디서 찾았는지 inferred에 적어 둠) */
  function fillRefs(organized, facts) {
    let filled = 0;
    for (const g of (organized && organized.groups) || []) {
      for (const r of g.rows) {
        if (!r.ref && !r.missing && !r.generic) continue;
        const keys = factKeys(r.label);
        if (!keys.length) continue;
        const pick = (k) => facts.find((f) => f.key === k) || (k === 'maker' ? facts.find((f) => f.key === 'brand') : null);
        const found = [...new Map(keys.map(pick).filter(Boolean).map((f) => [f.value, f])).values()];
        if (!found.length) continue;
        const nameF = found.find((f) => f.key === 'name');
        const modelF = found.find((f) => f.key === 'model');
        r.value = nameF && modelF ? (nameF.value.toUpperCase().replace(/[\s-]/g, '').includes(modelF.value.toUpperCase().replace(/[\s-]/g, '')) ? nameF.value : `${nameF.value} (모델 ${modelF.value})`) : found.map((f) => f.value).join(' · ');
        r.ref = false;
        r.missing = false;
        r.generic = false;
        r.inferred = [...new Set(found.map((f) => (f.key === 'brand' && keys.includes('maker') ? '브랜드 기준' : f.src)))].join(' · ');
        filled += 1;
      }
    }
    if (organized) organized.filled = (organized.filled || 0) + filled;
    return organized;
  }

  /** AI가 상세 이미지에서 읽은 값 넣기: 같은 항목(또는 같은 종류)의 '상세페이지 참조' 줄만 채움 */
  function applyImageFacts(organized, items, src = 'AI가 이미지에서 읽음') {
    let filled = 0;
    for (const it of items || []) {
      const value = String((it && it.value) || '').replace(/\s+/g, ' ').trim();
      if (!value || value.length > 80 || /^(없음|모름|알 수 없음|확인 불가|해당 없음|-)$/.test(value) || isRefValue(value)) continue;
      const keys = factKeys(it.label);
      for (const g of (organized && organized.groups) || []) {
        // '상세페이지 참조'·'내용없음'·브랜드 '기타'처럼 아직 값이 없는 줄만 채움 (이미 값이 있는 줄은 건드리지 않음)
        const r = g.rows.find((x) => (x.ref || x.missing || x.generic) && (x.label === it.label || factKeys(x.label).some((k) => keys.includes(k))));
        if (!r) continue;
        r.value = value;
        r.ref = false;
        r.missing = false;
        r.generic = false;
        r.inferred = src;
        filled += 1;
        break;
      }
    }
    if (organized) organized.filled = (organized.filled || 0) + filled;
    return filled;
  }

  /** 아직 이미지로만 남은 항목 이름 */
  const refLabels = (organized) => [...new Set(((organized && organized.groups) || []).flatMap((g) => g.rows.filter((r) => r.ref).map((r) => r.label)))];

  return { measure, titleSpecs, unitBasis, unitPrice, pickKeySpecs, mergeSpecs, compareTable, cleanLabel, organize, keyRows, factsFrom, fillRefs, applyImageFacts, refLabels, factKeys, isRefValue, KEY_LABEL, NOISE_LABEL };
})();
