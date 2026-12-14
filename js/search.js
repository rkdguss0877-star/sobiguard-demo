(async () => {
  const q = (Moa.param('q') || '').trim();
  const products = await Moa.loadProducts();

  // '단점', '후기', 'vs' 같은 탐색어는 걸러내고 상품 키워드만으로 찾음
  const STOP = ['단점', '후기', '실사용', '실사용후기', '리뷰', '비교', 'vs', '내구성', '추천', '가격', '장점'];
  const tokens = q
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t && !STOP.includes(t));

  const haystack = (p) =>
    [p.name, p.brand, p.category, p.subcategory, ...p.tags, ...p.keywords].join(' ').toLowerCase();

  const scored = products
    .map((p) => {
      const h = haystack(p);
      const hits = tokens.filter((t) => h.includes(t)).length;
      return { p, hits };
    })
    .filter((x) => tokens.length && x.hits > 0)
    .sort((a, b) => b.hits - a.hits);

  document.getElementById('search-title').innerHTML =
    `'${Moa.escapeHtml(q)}' 검색 결과 <small>${scored.length}개</small>`;
  document.getElementById('search-results').innerHTML = scored.length
    ? scored.map((x) => Moa.card(x.p, 'search')).join('')
    : '<div class="empty">검색 결과가 없습니다.</div>';
})();
