// 네이버 쇼핑 검색 API (선택 기능)
// developers.naver.com에서 무료로 받은 Client ID/Secret을 설정에 넣으면,
// 상품을 볼 때 네이버 쇼핑 전체의 최저가·비슷한 상품을 바로 비교할 수 있다.
const ENDPOINT = 'https://openapi.naver.com/v1/search/shop.json';

const strip = (s) => String(s || '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();

export async function naverShopSearch({ clientId, clientSecret, query, display = 30, sort = 'sim' }) {
  const url = `${ENDPOINT}?query=${encodeURIComponent(query)}&display=${display}&sort=${sort}&exclude=used:rental:cbshop`;
  const res = await fetch(url, { headers: { 'X-Naver-Client-Id': clientId, 'X-Naver-Client-Secret': clientSecret } });
  if (res.status === 401) throw new Error('네이버 API 키가 올바르지 않아요.');
  if (res.status === 429) throw new Error('네이버 API 하루 사용량을 넘었어요.');
  if (!res.ok) throw new Error(`네이버 API 오류 (${res.status})`);
  const json = await res.json();
  return (json.items || []).map((it) => ({
    key: `naver:${it.productId}`,
    site: 'naver',
    name: strip(it.title),
    price: Number(it.lprice) || null,
    url: it.link,
    mall: it.mallName || null,
    brand: it.brand || null,
    categoryPath: [it.category1, it.category2, it.category3, it.category4].filter(Boolean),
    rating: null,
    reviewCount: null,
    source: 'naver-api',
  })).filter((i) => i.price);
}

export async function testNaver({ clientId, clientSecret }) {
  const items = await naverShopSearch({ clientId, clientSecret, query: '생수', display: 1 });
  return { ok: true, sample: items[0] ? items[0].name : null };
}
