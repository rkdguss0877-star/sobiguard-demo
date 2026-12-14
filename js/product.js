(async () => {
  const root = document.getElementById('product-root');
  const p = await Moa.getProduct(Moa.param('id'));
  if (!p) {
    root.innerHTML = '<div class="empty">상품을 찾을 수 없습니다.</div>';
    return;
  }
  document.title = `${p.name} - 모아마켓`;

  const specs = Object.entries(p.specs)
    .map(([k, v]) => `<tr><th>${Moa.escapeHtml(k)}</th><td>${Moa.escapeHtml(v)}</td></tr>`)
    .join('');
  const reviews = p.reviews
    .map((r) => `<div class="review"><span class="rating">${'★'.repeat(r.rating)}${'☆'.repeat(5 - r.rating)}</span> ${Moa.escapeHtml(r.text)}</div>`)
    .join('');

  root.innerHTML = `
    <section class="detail" id="product-detail" data-product-id="${p.id}">
      ${Moa.thumb(p)}
      <div>
        <div class="brand notice">${Moa.escapeHtml(p.brand)} · ${Moa.escapeHtml(p.category)} &gt; ${Moa.escapeHtml(p.subcategory)}</div>
        <h1>${Moa.escapeHtml(p.name)}</h1>
        <div class="rating">${Moa.stars(p.rating)}</div>
        ${Moa.priceRow(p)}
        <div class="core">💡 ${Moa.escapeHtml(p.coreValue)}</div>
        <div class="notice">🚚 ${p.price >= 19800 ? '무료배송 · 내일 도착 예정' : '배송비 3,000원 · 내일 도착 예정'}</div>
        <table class="spec-table">${specs}</table>
        <div class="notice">기능: ${p.tags.map((t) => `#${Moa.escapeHtml(t)}`).join(' ')}</div>
        <div class="actions">
          <a class="btn btn-primary" id="buy-now" href="checkout.html?id=${p.id}&from=product">바로 구매</a>
          <a class="btn btn-outline" href="./">쇼핑 계속하기</a>
        </div>
      </div>
    </section>
    <section class="reviews">
      <h2>구매 후기 (${p.reviews.length})</h2>
      ${reviews}
    </section>`;
})();
