// 모아마켓 공통 스크립트: 헤더, 상품 데이터 로딩, 카드 렌더링
const Moa = (() => {
  const DAY = 24 * 60 * 60 * 1000;
  let productsCache = null;

  async function loadProducts() {
    if (!productsCache) {
      const res = await fetch('data/products.json');
      productsCache = await res.json();
    }
    return productsCache;
  }

  async function getProduct(id) {
    const list = await loadProducts();
    return list.find((p) => p.id === id) || null;
  }

  function won(n) {
    return Number(n).toLocaleString('ko-KR') + '원';
  }

  function discountRate(p) {
    if (!p.originalPrice || p.originalPrice <= p.price) return 0;
    return Math.round((1 - p.price / p.originalPrice) * 100);
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function param(name) {
    return new URLSearchParams(location.search).get(name);
  }

  function thumb(p, extraClass = '') {
    return `<div class="thumb ${extraClass}" style="background:${p.color}">${p.emoji}</div>`;
  }

  function stars(r) {
    return '★'.repeat(Math.round(r)) + '☆'.repeat(5 - Math.round(r)) + ` ${r.toFixed(1)}`;
  }

  function priceRow(p) {
    const d = discountRate(p);
    return `<div class="price-row">
      ${d ? `<span class="discount">${d}%</span>` : ''}
      <span class="price">${won(p.price)}</span>
      ${d ? `<span class="original">${won(p.originalPrice)}</span>` : ''}
    </div>`;
  }

  function card(p, from = 'list') {
    return `<a class="card" href="product.html?id=${p.id}&from=${from}" data-product-id="${p.id}">
      ${thumb(p)}
      <div class="body">
        <div class="brand">${escapeHtml(p.brand)} · ${escapeHtml(p.category)}</div>
        <div class="name">${escapeHtml(p.name)}</div>
        ${priceRow(p)}
        <div class="rating">${stars(p.rating)}</div>
      </div>
    </a>`;
  }

  function renderHeader() {
    const q = param('q') || '';
    const header = document.createElement('header');
    header.className = 'site-header';
    header.innerHTML = `<div class="container">
      <a class="logo" href="./">모아마켓<small>가상 쇼핑몰</small></a>
      <form id="search-form" action="search.html" method="get" role="search">
        <input id="search-input" name="q" type="search" autocomplete="off"
               placeholder="찾고 싶은 상품을 검색해 보세요" value="${escapeHtml(q)}">
        <button type="submit">검색</button>
      </form>
      <nav class="header-nav">
        <a href="./">홈</a>
        <a href="orders.html">주문내역</a>
        <a href="install.html" class="nav-install">🛡️ 확장프로그램 설치</a>
      </nav>
    </div>`;
    document.body.prepend(header);

    const footer = document.createElement('footer');
    footer.className = 'site-footer';
    footer.textContent = '모아마켓은 충동구매 방지 확장프로그램 시연을 위한 가상 쇼핑몰입니다. 실제 결제는 일어나지 않습니다.';
    document.body.append(footer);
  }

  // 쇼핑몰 자체 주문 기록 (가상 결제 후 저장)
  function localOrders() {
    try { return JSON.parse(localStorage.getItem('moa_orders') || '[]'); } catch { return []; }
  }

  function saveLocalOrder(order) {
    const list = localOrders();
    list.unshift(order);
    localStorage.setItem('moa_orders', JSON.stringify(list));
  }

  // 확장프로그램 없이 미리보기(개발자 모드): ?sgdev=1 로 켜고 ?sgdev=0 으로 끔
  function maybeLoadDevExtension() {
    const flag = param('sgdev');
    if (flag === '1') sessionStorage.setItem('sg_dev', '1');
    if (flag === '0') sessionStorage.removeItem('sg_dev');
    if (sessionStorage.getItem('sg_dev') === '1') {
      const s = document.createElement('script');
      s.src = '__dev/loader.js';
      document.head.append(s);
    }
  }

  // 소비가드 확장프로그램 설치 여부 (확장프로그램이 <html data-sobiguard="버전">을 남김)
  function extensionVersion() {
    return document.documentElement.dataset.sobiguard || null;
  }

  function whenExtensionChecked(cb, waitMs = 1500) {
    let done = false;
    const finish = () => { if (!done) { done = true; cb(extensionVersion()); } };
    window.addEventListener('message', (e) => {
      if (e.source === window && e.data && e.data.type === 'SOBIGUARD_READY') finish();
    });
    if (extensionVersion()) return finish();
    setTimeout(finish, waitMs);
  }

  // 설치 안 된 상태면 화면 위에 설치 안내 띠를 보여줌
  function installBanner() {
    if (location.pathname.startsWith('install')) return;
    whenExtensionChecked((v) => {
      if (v) return;
      const bar = document.createElement('div');
      bar.className = 'install-banner';
      bar.innerHTML = '🛡️ 충동구매 방지 확장프로그램 <strong>소비가드</strong>가 아직 설치되지 않았어요. <a href="install.html">설치 방법 보기 →</a>';
      document.body.prepend(bar);
    });
  }

  maybeLoadDevExtension();
  document.addEventListener('DOMContentLoaded', () => {
    renderHeader();
    installBanner();
  });

  return { DAY, loadProducts, getProduct, won, discountRate, escapeHtml, param, thumb, stars, priceRow, card, localOrders, saveLocalOrder, whenExtensionChecked };
})();
