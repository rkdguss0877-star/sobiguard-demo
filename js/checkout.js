(async () => {
  const p = await Moa.getProduct(Moa.param('id'));
  const root = document.getElementById('checkout-root');
  if (!p) {
    root.innerHTML = '<div class="empty">주문할 상품이 없습니다.</div>';
    return;
  }

  let qty = Math.max(1, parseInt(Moa.param('qty') || '1', 10));
  const item = document.getElementById('order-item');

  function render() {
    item.innerHTML = `
      ${Moa.thumb(p)}
      <div style="flex:1">
        <div class="notice">${Moa.escapeHtml(p.brand)} · ${Moa.escapeHtml(p.category)}</div>
        <div><strong>${Moa.escapeHtml(p.name)}</strong></div>
        ${Moa.priceRow(p)}
      </div>
      <div class="qty">
        <button type="button" data-d="-1" aria-label="수량 줄이기">−</button>
        <span id="qty-value">${qty}</span>
        <button type="button" data-d="1" aria-label="수량 늘리기">+</button>
      </div>`;
    document.getElementById('sum-items').textContent = Moa.won(p.price * qty);
    document.getElementById('sum-total').textContent = Moa.won(p.price * qty);
    root.dataset.productId = p.id;
    root.dataset.qty = qty;
    root.dataset.total = p.price * qty;
  }

  item.addEventListener('click', (e) => {
    const d = e.target.closest('button[data-d]');
    if (!d) return;
    qty = Math.max(1, qty + Number(d.dataset.d));
    render();
  });
  render();

  document.getElementById('pay-btn').addEventListener('click', () => {
    const order = {
      orderId: 'MO-' + Date.now().toString().slice(-8),
      productId: p.id,
      name: p.name,
      category: p.category,
      price: p.price,
      qty,
      orderedAt: Date.now(),
    };
    Moa.saveLocalOrder(order);
    // 쇼핑몰 → 확장프로그램 등에 결제 완료 알림 (전자영수증 역할)
    window.postMessage({ type: 'MOA_PURCHASE_COMPLETE', order }, location.origin);
    setTimeout(() => { location.href = `complete.html?order=${order.orderId}`; }, 300);
  });
})();
