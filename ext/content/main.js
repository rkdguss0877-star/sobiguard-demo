// 소비가드 콘텐츠 스크립트 시작점
// guard.js가 document_start에 결제 클릭을 먼저 잡아 두고, 여기서는 화면이 준비되면
// 쇼핑몰을 알아보고(어댑터) 사용자 상태를 읽어 화면별 기능을 켠다.
(async () => {
  const S = globalThis.SGSites;
  const U = globalThis.SGUI;
  const site = S.current();
  if (!site) {
    globalThis.SGGuard.setEnabled(false);
    return;
  }
  await U.domReady();

  // 시연용 쇼핑몰의 설치 안내·체험 가이드가 '설치됨'을 알 수 있게 표시
  const version = (chrome.runtime.getManifest && chrome.runtime.getManifest().version) || 'dev';
  if (site.id === 'moa') {
    document.documentElement.dataset.sobiguard = version;
    window.postMessage({ type: 'SOBIGUARD_READY', version }, location.origin);
    window.addEventListener('message', (e) => {
      if (e.source !== window || !e.data) return;
      if (e.data.type === 'SOBIGUARD_OPEN_LOGIN') globalThis.SGOnboarding.open();
    });
  }

  let state;
  try {
    state = await U.send('GET_STATE');
  } catch (e) {
    console.warn('[소비가드] 초기화 실패 — 결제를 막지 않습니다.', e);
    globalThis.SGGuard.setEnabled(false);
    return;
  }

  const siteOn = !state.loggedIn || state.db.settings.sites[site.id] !== false;
  globalThis.SGGuard.setEnabled(state.loggedIn && siteOn);
  if (!siteOn) return; // 설정에서 이 쇼핑몰을 끈 경우 아무것도 하지 않음

  globalThis.SGPages.init(site, state);
  globalThis.SGGuard.setHandler((kind, el) => globalThis.SGPages.onGuardedClick(kind, el));
  globalThis.SGGuard.setCartHandler((el) => globalThis.SGPages.onCart(el));

  if (site.id === 'moa') {
    document.documentElement.dataset.sobiguardLogin = state.loggedIn ? '1' : '0';
    window.postMessage({ type: 'SOBIGUARD_STATE', loggedIn: state.loggedIn }, location.origin);
    // 모아마켓 결제 완료 신호(전자영수증) → 구매 기록
    window.addEventListener('message', (e) => {
      if (e.source !== window || !e.data || e.data.type !== 'MOA_PURCHASE_COMPLETE' || !state.loggedIn) return;
      const o = e.data.order;
      U.send('ADD_PURCHASE', { order: { ...o, key: `moa:${o.productId}`, site: 'moa' }, source: 'live' }).catch(() => {});
    });
  }

  await globalThis.SGWidget.mount(state, site);

  // 처음 온 사람에게 시작하기 창 (탭마다 한 번, 결제 화면에서는 띄우지 않음)
  const page = site.pageType();
  if (!state.loggedIn) {
    const meta = state.meta || {};
    const firstTime = !meta.onboardShown;
    if (!sessionStorage.getItem('sg_onboard_dismissed') && page !== 'checkout' && (site.id === 'moa' || firstTime)) {
      U.send('SET_META', { meta: { onboardShown: true } }).catch(() => {});
      globalThis.SGOnboarding.open();
    }
    return;
  }
  if (state.db.budget == null && !state.db.settings.budgetSkipped && !sessionStorage.getItem('sg_onboard_dismissed') && page !== 'checkout') {
    globalThis.SGOnboarding.open({ startAt: 'budget' });
  }

  globalThis.SGNudge.attach(site);
  // 산 지 며칠 지난 물건이 있으면 "잘 쓰고 있나요?" (결제 화면에서는 묻지 않음)
  if (page !== 'checkout' && page !== 'cart') globalThis.SGCheckin.maybeShow().catch(() => {});
  try {
    await globalThis.SGPages.run();
  } catch (e) {
    console.warn('[소비가드] 화면 처리 중 오류', e);
  }

  // 새로고침 없이 주소만 바뀌는 쇼핑몰(네이버 스마트스토어·쇼핑 검색 등): 다른 상품·검색으로 바뀌면 다시 읽음
  let lastUrl = location.href;
  setInterval(() => {
    if (document.hidden || location.href === lastUrl) return;
    lastUrl = location.href;
    globalThis.SGPages.navigate();
  }, 1000);
  window.addEventListener('popstate', () => setTimeout(() => {
    if (location.href === lastUrl) return;
    lastUrl = location.href;
    globalThis.SGPages.navigate();
  }, 300));
})();
