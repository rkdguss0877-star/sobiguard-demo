// 가격 데이터 모으기 (백그라운드)
//  (1) 상품별 가격 기록: 상품 화면·검색 결과에서 본 가격을 날짜별로 저장 (이 컴퓨터에만, 계정과 무관한 상품 정보)
//  (2) 다른 쇼핑몰에서 같은 상품 찾기
//      - 11번가: 검색 화면이 스스로 부르는 공개 API(apis.11st.co.kr/search/api/tab). 로그인 필요 없음.
//        같은 검색어는 12시간에 한 번만 부르고, 실패하면 1시간 쉼 (쇼핑몰에 부담을 주지 않도록)
//      - 네이버 쇼핑: 공식 검색 API (설정에서 키를 넣은 경우) — 11번가·G마켓·SSG 등 여러 쇼핑몰의 최저가가 함께 나옴
//      - 쿠팡: 사용자가 직접 본 쿠팡 검색 결과만 씀. 쿠팡은 자동 요청을 막기 때문에 백그라운드에서 부르지 않음
const P = globalThis.SGPrice;
const T = globalThis.SGText;
const API_11ST = 'https://apis.11st.co.kr';

async function base11st() {
  // 개발·테스트 전용: devPriceBaseURL이 있으면 가짜 11번가 API로 보냄 (일반 사용자에게는 없음)
  const { devPriceBaseURL } = await chrome.storage.local.get('devPriceBaseURL');
  return devPriceBaseURL || API_11ST;
}

const num = (v) => Number(String(v ?? '').replace(/[^\d.]/g, '')) || null;

/**
 * 여러 상품의 가격을 한 번에 기록 — 일봉 + 가격이 바뀐 때 + 리뷰 수 (다이나믹 프라이싱 판단에 씀)
 *  variant: 어디서 본 가격인지 (상품 화면이면 'page' 또는 옵션 번호, 검색 목록이면 'list') — 같은 곳끼리만 '바뀜'으로 셈
 */
export async function recordPrices(items, storage = chrome.storage.local, now = Date.now()) {
  const list = (items || []).filter((i) => i && i.key && i.price > 0);
  if (!list.length) return 0;
  const keys = list.map((i) => `ph:${i.key}`);
  const cur = await storage.get(keys);
  const next = {};
  for (const i of list) {
    const k = `ph:${i.key}`;
    const prev = next[k] || cur[k] || { points: [] };
    const rec = P.observe(prev, { price: i.price, variant: i.variant || 'list', reviewCount: i.reviewCount }, now);
    next[k] = { ...rec, key: i.key, site: i.site || prev.site || null, name: T.truncate(i.name || prev.name || '', 100), url: i.url || prev.url || null };
  }
  await storage.set(next);
  return list.length;
}

export async function priceHistory(key) {
  const k = `ph:${key}`;
  return (await chrome.storage.local.get(k))[k] || null;
}

/** 사용자가 상품 화면을 직접 연 마지막 때 (상품 화면·옵션에서 본 가격이 있으면) — 없으면 0 (검색 목록에서만 본 상품) */
export function viewedAt(rec) {
  let t = 0;
  for (const [variant, x] of Object.entries((rec && rec.last) || {})) {
    if ((variant === 'page' || variant.startsWith('opt:')) && x && x.t > t) t = x.t;
  }
  return t;
}

/**
 * 가격 기록이 너무 많아지면 오래 안 본 것부터 지움.
 *  사용자가 직접 연 상품(최대 1,500개)과 검색 목록·비교 검색에서만 본 상품(최대 4,000개)을 따로 셈.
 *  예전에는 합쳐서 2,000개였는데, 상품 하나를 볼 때마다 비교용 검색 결과가 수십 개씩 기록돼서
 *  다른 상품을 스무 개쯤 보고 나면 직접 본 상품의 가격 추세까지 지워졌음 (실제 11번가, 2026-11-08: 4일 기록 → 1일째)
 */
export async function prunePrices({ maxViewed = 1500, maxList = 4000 } = {}, storage = chrome.storage.local) {
  const all = await storage.get(null);
  const viewed = [];
  const listed = [];
  for (const [k, v] of Object.entries(all)) {
    if (!k.startsWith('ph:')) continue;
    const seen = ((v && v.points) || []).reduce((m, p) => Math.max(m, (p && p.t) || 0), 0);
    const va = viewedAt(v);
    (va ? viewed : listed).push({ k, t: Math.max(va, seen) });
  }
  const over = (arr, max) => arr.sort((a, b) => a.t - b.t).slice(0, Math.max(0, arr.length - max)).map((x) => x.k);
  const drop = [...over(viewed, maxViewed), ...over(listed, maxList)];
  if (drop.length) await storage.remove(drop);
  return drop.length;
}

/** 11번가 검색 → 상품 목록 (광고 클릭 추적 주소 대신 상품 주소를 씀) */
export async function search11st(query) {
  const res = await fetch(`${await base11st()}/search/api/tab?kwd=${encodeURIComponent(query)}&tabId=TOTAL_SEARCH`, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`11번가 검색 실패 (HTTP ${res.status})`);
  const j = await res.json();
  const out = [];
  const seen = new Set();
  for (const block of j.data || []) {
    for (const it of block.items || []) {
      if (!it || !it.id || seen.has(String(it.id))) continue;
      seen.add(String(it.id));
      const price = num(it.finalPrc);
      if (!price || it.soldOut || it.isSoldOut) continue;
      out.push({
        key: `11st:${it.id}`,
        site: '11st',
        mall: '11번가',
        name: T.truncate(String(it.title || '').replace(/<[^>]+>/g, ''), 120),
        price,
        listPrice: num(it.selPrc),
        rating: num(it.satisfactionScore),
        reviewCount: num(it.reviewCountText),
        url: `https://www.11st.co.kr/products/${it.id}`,
        ad: !!it.adProduct,
        lowest30: !!it.is30DayLowPrcPrd,
      });
    }
  }
  return out;
}
