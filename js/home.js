(async () => {
  const products = await Moa.loadProducts();

  const deal = products.find((p) => p.timedeal);
  if (deal) {
    const box = document.getElementById('timedeal');
    box.innerHTML = `
      ${Moa.thumb(deal)}
      <div class="deal-info">
        <span class="deal-badge">타임딜 ${Moa.discountRate(deal)}% OFF</span>
        <h3>${Moa.escapeHtml(deal.name)}</h3>
        ${Moa.priceRow(deal)}
        <div>마감까지 <span class="countdown" id="deal-countdown">--:--:--</span></div>
      </div>
      <div class="deal-actions">
        <a class="btn btn-deal" href="checkout.html?id=${deal.id}&from=timedeal">지금 바로 구매</a>
        <a class="btn btn-outline" href="product.html?id=${deal.id}&from=timedeal">상품 자세히 보기</a>
      </div>`;

    // 자정까지 남은 시간 (긴박감 연출)
    const tick = () => {
      const now = new Date();
      const end = new Date(now);
      end.setHours(24, 0, 0, 0);
      const s = Math.floor((end - now) / 1000);
      const pad = (n) => String(n).padStart(2, '0');
      document.getElementById('deal-countdown').textContent =
        `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
    };
    tick();
    setInterval(tick, 1000);
  }

  document.getElementById('product-grid').innerHTML = products.map((p) => Moa.card(p, 'home')).join('');
})();
