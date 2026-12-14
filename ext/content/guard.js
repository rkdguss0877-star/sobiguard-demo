// 결제 가드: 페이지가 그려지기 전(document_start)부터 '바로구매·구매하기·결제하기' 클릭을 가로챔
// v6.7 버그("위험도 70~100인데 즉시 결제 가능") 수정을 실제 쇼핑몰까지 넓힌 것.
//  - 클릭을 캡처 단계에서 먼저 잡아 쇼핑몰의 결제 코드로 가지 않게 막고
//  - 위험도 확인이 끝나 '진행'으로 결정되면 같은 버튼을 다시 눌러 원래 동작을 이어 줌
//  - 초기화에 실패하면 사용자를 가두지 않고 그대로 진행
globalThis.SGGuard = (() => {
  let handler = null;
  let cartHandler = null;
  let enabled = true;
  let busy = false;
  const passOnce = new WeakSet();
  let passAgain = { el: null, until: 0 };
  const waiters = [];

  function kindOf(el) {
    if (!el) return null;
    const site = globalThis.SGSites && globalThis.SGSites.current();
    if (!site) return null;
    try {
      if (site.isBuyButton && site.isBuyButton(el)) return 'buy';
      if (site.isPayButton && site.isPayButton(el)) return 'pay';
      if (site.isCartButton && site.isCartButton(el)) return 'cart';
    } catch {
      return null;
    }
    return null;
  }

  function waitForHandler(ms) {
    if (handler) return Promise.resolve(handler);
    return new Promise((resolve) => {
      waiters.push(resolve);
      setTimeout(() => resolve(handler), ms);
    });
  }

  function proceed(el) {
    passOnce.add(el);
    passAgain = { el, until: Date.now() + 15000 }; // 쇼핑몰이 프로그램 클릭을 무시하면 사용자가 한 번 더 누를 수 있게
    el.click();
  }

  function onClick(e) {
    const el = globalThis.SGSites ? globalThis.SGSites.clickable(e.target) : null;
    if (!el) return;
    if (passOnce.has(el)) {
      passOnce.delete(el);
      return;
    }
    if (!enabled) return;
    const kind = kindOf(el);
    if (!kind) return;
    if (kind === 'cart') {
      if (cartHandler) cartHandler(el);
      return;
    }
    if (passAgain.el === el && Date.now() < passAgain.until) return;

    e.preventDefault();
    e.stopImmediatePropagation();
    if (busy) return;
    busy = true;
    (async () => {
      try {
        const h = await waitForHandler(8000);
        if (!h) return proceed(el);
        const decision = await h(kind, el);
        if (decision === 'proceed') proceed(el);
      } catch (err) {
        console.warn('[소비가드] 결제 확인 중 오류 — 결제를 막지 않습니다.', err);
        proceed(el);
      } finally {
        busy = false;
      }
    })();
  }

  window.addEventListener('click', onClick, true);
  // 실제 확장프로그램이 동작 중임을 표시 (개발용 복제 페이지가 미리보기용 스크립트를 또 올리지 않도록)
  if (chrome.runtime && chrome.runtime.id) document.documentElement.dataset.sgExt = '1';

  return {
    setHandler(h) {
      handler = h;
      while (waiters.length) waiters.shift()(h);
    },
    setCartHandler(h) {
      cartHandler = h;
    },
    setEnabled(v) {
      enabled = !!v;
    },
    isEnabled: () => enabled,
    kindOf,
    /** 테스트용: 이 요소를 누르면 가로챌지 */
    wouldIntercept: (el) => enabled && ['buy', 'pay'].includes(kindOf(globalThis.SGSites.clickable(el))),
  };
})();
