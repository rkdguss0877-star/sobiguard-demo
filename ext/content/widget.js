// 오른쪽 아래 소비가드 버튼 + 펼침 메뉴
//  - 시작 전: "소비가드 시작하기" → 화면 안에서 바로 시작
//  - 시작 후: 이번 달 쓴 돈·예산, 아낀 돈, 점수 기준, 설정·예산·처음부터 다시·로그아웃
globalThis.SGWidget = (() => {
  const T = globalThis.SGText;
  const E = globalThis.SGEngine;
  const U = globalThis.SGUI;
  const I = (name, o) => globalThis.SGIcons.svg(name, o);

  let avoid = () => []; // 가리면 안 되는 쇼핑몰 버튼(구매·결제·장바구니) 위치
  let fab = null;
  let menu = null;
  let fitTimer = null;

  async function mount(state, site) {
    const { el } = await U.mount('widget');
    const on = state.loggedIn;
    fab = U.html(`<button type="button" class="sg-fab ${on ? '' : 'off'}" aria-expanded="false" aria-label="${on ? '소비가드 메뉴 (보호 중)' : '소비가드 시작하기'}">${I('brand', { size: 18 })}${on ? '소비가드' : '소비가드 시작하기'}<span class="dot" aria-hidden="true"></span></button>`);
    el.append(fab);
    window.addEventListener('scroll', scheduleFit, { passive: true });
    window.addEventListener('resize', scheduleFit);
    setInterval(() => document.hidden || fit(), 1500); // 늦게 그려지는 고정 구매 버튼 대비
    scheduleFit();
    if (!on) {
      fab.addEventListener('click', () => globalThis.SGOnboarding.open());
      return;
    }
    menu = buildMenu(state, site);
    menu.hidden = true;
    el.append(menu);
    const toggle = (show) => {
      menu.hidden = !show;
      fab.setAttribute('aria-expanded', String(show));
    };
    fab.addEventListener('click', (e) => {
      e.stopPropagation();
      toggle(menu.hidden);
    });
    document.addEventListener('click', (e) => {
      if (!menu.hidden && !e.composedPath().includes(menu) && !e.composedPath().includes(fab)) toggle(false);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') toggle(false);
    });
  }

  function setAvoid(fn) {
    avoid = fn;
    scheduleFit();
  }

  function scheduleFit() {
    clearTimeout(fitTimer);
    fitTimer = setTimeout(fit, 150);
  }

  const hit = (a, b) => !(b.right < a.left || b.left > a.right || b.bottom < a.top || b.top > a.bottom);

  // 쇼핑몰이 화면 구석에 고정해 둔 버튼(맨 위로·최근 본 상품·채팅 상담 등)도 가리면 안 됨
  //  (실제 11번가 2026-11-08: 오른쪽 날개의 '최상단으로 이동' 버튼 아래쪽을 소비가드 버튼이 덮고 있었음)
  const CLICKABLE = 'a[href],button,[role="button"],input,select,textarea,label,summary,iframe,[onclick]';
  const ours = (el) => !!(el.closest && el.closest('[data-sobiguard-ui]'));
  function pinned(el) {
    for (let n = el, i = 0; n && n !== document.body && i < 12; n = n.parentElement, i++) {
      const pos = getComputedStyle(n).position;
      if (pos === 'fixed' || pos === 'sticky') return true;
    }
    return false;
  }
  /** box 안 9곳에서 맨 위에 있는 쇼핑몰 요소가 '스크롤해도 그 자리에 있는 누를 수 있는 것'이면 그 위치를 돌려줌 */
  function pinnedControls(box) {
    const out = [];
    for (const x of [box.left + 2, (box.left + box.right) / 2, box.right - 2]) {
      for (const y of [box.top + 2, (box.top + box.bottom) / 2, box.bottom - 2]) {
        if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
        const top = document.elementsFromPoint(x, y).find((el) => el !== document.documentElement && el !== document.body && !ours(el));
        const c = top && top.closest(CLICKABLE);
        if (!c || ours(c) || !pinned(c)) continue;
        const r = c.getBoundingClientRect();
        if (r.width * r.height > 160000) continue; // 화면을 크게 덮는 고정 영역(광고 창 등)은 버튼으로 보지 않음
        out.push(r);
      }
    }
    return out;
  }

  /** 떠 있는 버튼이 쇼핑몰의 구매·결제·장바구니 버튼이나 고정된 구석 버튼을 가리면 다른 자리로 옮김 (11번가는 오른쪽 아래에 '구매하기'가 붙어 있음) */
  function fit() {
    if (!fab) return;
    let targets;
    try {
      targets = avoid().filter((r) => r && r.width && r.height && r.bottom > 0 && r.top < innerHeight);
    } catch {
      return;
    }
    const seen = [];
    const covers = () => {
      const r = fab.getBoundingClientRect();
      const box = { left: r.left - 10, right: r.right + 10, top: r.top - 10, bottom: r.bottom + 10 };
      let under = [];
      try {
        under = pinnedControls(box);
      } catch {
        // 화면 검사 실패는 무시 (구매 버튼 피하기만 함)
      }
      seen.push(...under);
      return under.length > 0 || targets.some((t) => hit(box, t));
    };
    const place = (spot, bottom = null) => {
      for (const n of [fab, menu]) if (n) n.dataset.spot = spot;
      fab.style.bottom = bottom == null ? '' : `${bottom}px`;
      if (menu) menu.style.bottom = bottom == null ? '' : `${bottom + 56}px`;
    };
    place('right');
    if (!covers()) return;
    place('left');
    if (!covers()) return;
    // 양쪽 아래가 다 막혀 있으면 오른쪽에서 그 버튼들 위로 올림
    const all = targets.concat(seen);
    place('right', Math.min(innerHeight - 60, innerHeight - Math.min(...all.map((t) => t.top)) + 12));
  }

  function accountLine(state) {
    const acc = state.account || {};
    if (acc.provider === 'google') {
      const at = state.backup && state.backup.at;
      const ago = at ? (Date.now() - at < 60000 ? '방금' : Date.now() - at < 3600000 ? `${Math.round((Date.now() - at) / 60000)}분 전` : new Date(at).toLocaleDateString('ko-KR')) : null;
      return `<div class="sg-sub" style="display:flex;gap:6px;align-items:center">${I('lock', { size: 14 })}<span>Google 계정 ${T.esc(acc.email || '')} · ${ago ? `백업 ${ago}` : '백업 준비 중'}</span></div>`;
    }
    return '<div class="sg-sub">이 컴퓨터 전용 계정이에요 · <button type="button" class="sg-link" data-act="link">Google 계정 연결해서 백업하기</button></div>';
  }

  function buildMenu(state, site) {
    const { db, user } = state;
    const PF = globalThis.SGProfile;
    const traitsText = PF.describe(db.profile.traits, db.profile.goal, db.profile.payday);
    const spent = E.monthSpent(db.purchases);
    const saved = db.savings.reduce((t, x) => t + x.amount, 0);
    const ratio = db.budget ? spent / db.budget : 0;
    const cold = E.isColdStart(db);
    const budget = db.budget
      ? `<div class="sg-between"><span>이번 달 쓴 돈</span><b>${T.won(spent)} <span class="sg-sub">/ ${T.won(db.budget)}</span></b></div>
         <div class="sg-bar"><div class="${ratio > 1 ? 'over' : ''}" style="width:${Math.min(100, ratio * 100)}%"></div></div>
         <div class="sg-sub">${ratio > 1 ? `예산을 ${T.won(spent - db.budget)} 넘었어요` : `남은 예산 ${T.won(db.budget - spent)}`}</div>`
      : `<div class="sg-between"><span>이번 달 쓴 돈</span><b>${T.won(spent)}</b></div><div class="sg-sub">예산을 정하면 넘을 때 알려 드려요.</div>`;

    const menu = U.html(`<div class="sg-menu" role="dialog" aria-label="소비가드 메뉴">
      <div class="sg-menu-hello">${T.esc(user.displayName)}님, ${T.esc(site ? site.name : '')}에서 보호 중이에요</div>
      ${accountLine(state)}
      <div class="sg-sub">${cold ? '아직 검색 기록이 적어서 지난 구매 습관 위주로 판단해요. 쓸수록 정확해져요.' : '검색·조회·구매 기록을 바탕으로 판단하고 있어요.'}
        구매 기록 ${db.purchases.length}건 · 검색 기록 ${db.searchLogs.length}건${db.model && db.model.n ? ` · 만족도 답변 ${db.model.n}건으로 맞춤` : ''}${state.ai && state.ai.enabled ? ' · AI 분석 켜짐' : ''}</div>
      ${state.checkinsDue ? `<button type="button" class="sg-btn block" data-act="checkin">${I('box')}산 물건 확인 ${state.checkinsDue}건 답하기</button>` : ''}
      <div class="sg-card"><div class="sg-between"><b>나의 특징</b><button type="button" class="sg-link" data-act="traits">${db.profile.traits ? '바꾸기' : '입력하기'}</button></div>
        ${db.profile.aiProfile && db.profile.aiProfile.summary ? `<div style="margin:6px 0 2px">${T.esc(db.profile.aiProfile.summary)}</div>` : ''}<div class="sg-sub">${T.esc(traitsText)}</div></div>
      <div class="sg-card good sg-center">
        <div class="sg-sub">충동구매를 참아서 아낀 돈</div>
        <div class="sg-big-money">${T.won(saved)}</div>
        <div class="sg-sub">${db.savings.length ? `${db.savings.length}번 참았어요` : '결제 확인 창에서 "이번엔 안 살게요"를 누르면 쌓여요'}</div>
      </div>
      <div class="sg-card">${budget}</div>
      <details class="sg-card sg-more"><summary>점수는 어떻게 보나요?</summary>
        <div class="sg-legend">
          <div><span class="sg-pill safe">안심 0~39</span> 그대로 결제</div>
          <div><span class="sg-pill caution">주의 40~69</span> 이유만 보여 줘요</div>
          <div><span class="sg-pill danger">위험 70~100</span> 결제를 잠시 멈춰요</div>
        </div>
        <p class="sg-sub">미리 알아봤는지, 평소에 사던 종류·금액인지, 비슷한 걸 최근에 샀는지, 얼마나 빨리 결제하는지, 서두르게 만드는 문구, 예산, 시간대를 보고 계산해요.</p>
      </details>
      <div class="sg-actions">
        <button type="button" class="sg-btn ghost" data-act="settings">${I('sliders')}설정·기록 관리</button>
        <button type="button" class="sg-btn ghost" data-act="budget">예산 ${db.budget ? '바꾸기' : '정하기'}</button>
        <button type="button" class="sg-link" data-act="logout">로그아웃</button>
      </div>
    </div>`);
    menu.querySelector('[data-act="settings"]').addEventListener('click', () => U.send('OPEN_OPTIONS', {}).catch(() => {}));
    menu.querySelector('[data-act="traits"]').addEventListener('click', () => globalThis.SGOnboarding.open({ startAt: 'traits' }));
    const link = menu.querySelector('[data-act="link"]');
    if (link) link.addEventListener('click', () => U.send('OPEN_OPTIONS', { section: 'account' }).catch(() => {}));
    const ci = menu.querySelector('[data-act="checkin"]');
    if (ci) ci.addEventListener('click', () => {
      sessionStorage.removeItem('sg_checkin_later');
      menu.hidden = true;
      globalThis.SGCheckin.maybeShow();
    });
    menu.querySelector('[data-act="budget"]').addEventListener('click', () => globalThis.SGOnboarding.open({ startAt: 'budget' }));
    menu.querySelector('[data-act="logout"]').addEventListener('click', async () => {
      await U.send('LOGOUT');
      location.reload();
    });
    return menu;
  }

  return { mount, setAvoid };
})();
