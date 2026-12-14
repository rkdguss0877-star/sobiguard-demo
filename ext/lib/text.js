// 소비가드 텍스트 도구: 한국어 토큰화, 유사도, 가격·날짜 파싱
// 화면(DOM)·크롬 API에 의존하지 않음 → 콘텐츠 스크립트·백그라운드·Node 테스트에서 함께 사용
globalThis.SGText = (() => {
  const DAY = 24 * 60 * 60 * 1000;

  // 검색어에 붙는 '알아보기' 단어 (후기·단점 검색 = 신중한 탐색 신호)
  const RESEARCH_WORDS = ['후기', '리뷰', '단점', '장단점', '추천', '비교', 'vs', '가성비', '내돈내산', '사용기',
    '언박싱', '실사용', '평가', '고장', '불량', '내구성', '솔직', '구매가이드', '차이'];
  const RESEARCH_RE = new RegExp(`(${RESEARCH_WORDS.join('|')})`, 'i');

  // 상품명·검색어에서 의미 없는 단어 (매칭에서 제외)
  const STOP_WORDS = new Set([
    ...RESEARCH_WORDS, '정품', '국내', '정식', '공식', '신상', '신제품', '무료배송', '당일발송', '로켓배송', '특가',
    '할인', '세일', '최신', '최신형', '인기', '베스트', '단독', '증정', '사은품', '세트', '구성', '1개', '1+1',
    '블랙', '화이트', '그레이', '실버', '네이비', '베이지', '핑크', '레드', '블루', '그린', '옐로우', '퍼플',
    '색상', '컬러', '사이즈', '선택', '옵션', '모델', '용량', '개입', '세트상품', 'the', 'and', 'for', 'with',
  ]);
  const PARTICLES = /(으로|에서|에게|한테|까지|부터|이랑|하고|은|는|이|가|을|를|의|에|도|로|랑|와|과|만)$/;

  function normalize(s) {
    return String(s ?? '')
      .normalize('NFC')
      .toLowerCase()
      .replace(/[ \s]+/g, ' ')
      .trim();
  }

  /** 단어 단위 토큰 (조사 떼기, 불용어 제거) */
  function tokens(s) {
    return normalize(s)
      .replace(/[^\p{L}\p{N}+\s]/gu, ' ')
      .split(' ')
      .map((t) => (t.length > 2 ? t.replace(PARTICLES, '') : t))
      .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
  }

  /** 띄어쓰기와 무관한 비교를 위한 글자 2개 묶음 (예: '블루투스헤드폰' ≈ '블루투스 헤드폰') */
  function bigrams(s) {
    const compact = normalize(s).replace(/[^\p{L}\p{N}]/gu, '');
    const out = new Set();
    for (let i = 0; i < compact.length - 1; i++) out.add(compact.slice(i, i + 2));
    return out;
  }

  function jaccard(a, b) {
    if (!a.size || !b.size) return 0;
    let inter = 0;
    for (const x of a) if (b.has(x)) inter += 1;
    return inter / (a.size + b.size - inter);
  }

  /** 두 문자열이 얼마나 비슷한지 (0~1): 단어 겹침과 글자 겹침 중 큰 값 */
  function similarity(a, b) {
    const ta = new Set(tokens(a));
    const tb = new Set(tokens(b));
    return Math.max(jaccard(ta, tb), jaccard(bigrams(a), bigrams(b)));
  }

  /** 검색어의 단어가 대상 문자열에 얼마나 들어 있는지 (0~1) — 검색어가 짧고 상품명이 길 때 사용 */
  function coverage(query, target) {
    const q = tokens(query);
    if (!q.length) return 0;
    const t = normalize(target).replace(/\s+/g, '');
    const hits = q.filter((w) => t.includes(w)).length;
    return hits / q.length;
  }

  function isResearchQuery(q) {
    return RESEARCH_RE.test(String(q || ''));
  }

  function stripResearchWords(q) {
    return normalize(q).replace(new RegExp(RESEARCH_RE.source, 'gi'), ' ').replace(/\s+/g, ' ').trim();
  }

  // ------------------------------------------------------------------ 가격
  /** "42,600원", "₩42,600", "42600" → 42600. 실패하면 null */
  function parsePrice(text) {
    if (text == null) return null;
    if (typeof text === 'number') return Number.isFinite(text) && text > 0 ? Math.round(text) : null;
    const m = String(text).replace(/\s/g, '').match(/(\d{1,3}(?:,\d{3})+|\d+)(?=원|$|\D)/);
    if (!m) return null;
    const n = Number(m[1].replace(/,/g, ''));
    return Number.isFinite(n) && n > 0 ? n : null;
  }

  /** 문자열 안의 모든 'N원' 금액 */
  function findPrices(text) {
    const out = [];
    const re = /(\d{1,3}(?:,\d{3})+|\d{3,9})\s*원/g;
    let m;
    while ((m = re.exec(String(text || '')))) out.push(Number(m[1].replace(/,/g, '')));
    return out;
  }

  /** 상품 가격 후보만: 괄호 속 단위 가격 '(1개입당 67원)'·'10g당 1,234원'·배송비·적립금은 뺌 (검색 결과 카드에서 단위 가격을 상품 가격으로 읽지 않게) */
  function mainPrices(text) {
    const s = String(text || '')
      .replace(/\([^)]*\)/g, ' ')
      .replace(/[^\s()]*당\s*[\d,]+\s*원/g, ' ')
      .replace(/(배송비|적립|최대|캐시|포인트)\s*[\d,]+\s*원/g, ' ');
    return findPrices(s);
  }

  // ------------------------------------------------------------------ 날짜
  /** 주문내역 등에서 쓰는 날짜 표현 → 타임스탬프. 실패하면 null */
  function parseKoreanDate(text, now = Date.now()) {
    const s = String(text || '');
    const today = new Date(now);
    let m = s.match(/(20\d{2})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})/);
    if (m) return new Date(+m[1], +m[2] - 1, +m[3], 12).getTime();
    m = s.match(/(?:^|\D)(\d{2})\.\s?(\d{1,2})\.\s?(\d{1,2})(?:\D|$)/);
    if (m) return new Date(2000 + +m[1], +m[2] - 1, +m[3], 12).getTime();
    m = s.match(/(\d{1,2})\s*월\s*(\d{1,2})\s*일/) || s.match(/(?:^|\s)(\d{1,2})\.(\d{1,2})\s*\(/);
    if (m) {
      const d = new Date(today.getFullYear(), +m[1] - 1, +m[2], 12);
      if (d.getTime() > now + DAY) d.setFullYear(d.getFullYear() - 1);
      return d.getTime();
    }
    if (/어제/.test(s)) return now - DAY;
    m = s.match(/(\d+)\s*일\s*전/);
    if (m) return now - +m[1] * DAY;
    return null;
  }

  // ------------------------------------------------------------------ 표시
  function won(n) {
    return `${Math.round(Number(n) || 0).toLocaleString('ko-KR')}원`;
  }

  /** 349000 → "34.9만원" (좁은 칸용) */
  function shortWon(n) {
    const v = Math.round(Number(n) || 0);
    if (v >= 100000000) return `${(v / 100000000).toFixed(1).replace(/\.0$/, '')}억원`;
    if (v >= 10000) return `${(v / 10000).toFixed(1).replace(/\.0$/, '')}만원`;
    return won(v);
  }

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function median(nums) {
    const a = nums.filter((n) => Number.isFinite(n)).sort((x, y) => x - y);
    if (!a.length) return null;
    const mid = a.length >> 1;
    return a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2;
  }

  /** 정렬된 목록에서 value가 몇 %에 해당하는지 (0=가장 쌈, 100=가장 비쌈) */
  function percentile(nums, value) {
    const a = nums.filter((n) => Number.isFinite(n));
    if (!a.length) return null;
    const below = a.filter((n) => n < value).length;
    const equal = a.filter((n) => n === value).length;
    return Math.round(((below + equal / 2) / a.length) * 100);
  }

  function truncate(s, n) {
    const t = String(s ?? '').replace(/\s+/g, ' ').trim();
    return t.length > n ? `${t.slice(0, n - 1)}…` : t;
  }

  /** AI가 쓴 글 다듬기: 숫자와 단위 사이 띄어쓰기("34 살", "300 만 원" → "34살", "300만 원") */
  function tidy(s) {
    return String(s ?? '')
      .replace(/(\d)\s+(살|세|일|시간|시|분|초|개월|개|번|명|점|%|년|월|주|만|천|억|g|kg|ml|L|cm|mm|인치|형|W|mAh|GB|TB)(?![a-zA-Z])/g, '$1$2')
      .replace(/(\d)(만|천|억)\s+(만|원)/g, '$1$2 $3')
      .replace(/\s{2,}/g, ' ')
      .trim();
  }

  /** 받침에 맞는 조사 (예: josa('음질', '을', '를') → '음질을') — 마지막 한글 글자로 판단 */
  function josa(word, withFinal, withoutFinal) {
    const w = String(word ?? '');
    const last = [...w].reverse().find((ch) => /[가-힣0-9a-zA-Z]/.test(ch));
    let final = false;
    if (last && /[가-힣]/.test(last)) final = (last.charCodeAt(0) - 0xac00) % 28 !== 0;
    else if (last) final = /[013678lmnLMN]/.test(last); // 일·삼·육·칠·팔·영, 엘·엠·엔
    return `${w}${final ? withFinal : withoutFinal}`;
  }

  return {
    DAY, RESEARCH_WORDS, normalize, tokens, bigrams, jaccard, similarity, coverage, isResearchQuery,
    stripResearchWords, parsePrice, findPrices, mainPrices, parseKoreanDate, won, shortWon, esc, clamp, median,
    percentile, truncate, josa, tidy,
  };
})();
