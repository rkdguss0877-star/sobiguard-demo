// 옆 패널: 실제 쇼핑몰 화면을 가리지 않도록 오른쪽에 붙고, 접으면 점수 탭만 남는다.
// 상품 화면처럼 정보가 많으면 위쪽 탭(한눈에·리뷰·비교·AI 상담)으로 나눠 보여 줌
globalThis.SGPanel = (() => {
  const T = globalThis.SGText;
  const U = globalThis.SGUI;
  const OPEN_KEY = 'sg_panel_open';

  let state = null; // {title, badge, sections: [{id, title, html, onMount, tab}], tabs: [{id, label}], tab, open}
  let el = null;
  let side = 'right';
  let avoid = () => []; // 가리면 안 되는 쇼핑몰 버튼(구매·결제·장바구니) 위치
  let fitTimer = null;

  function isOpenPref() {
    const v = sessionStorage.getItem(OPEN_KEY);
    return v === null ? null : v === '1';
  }

  async function show({ title, badge, sections, tabs = null, autoOpen = false, onTab = null, menu = null }) {
    const pref = isOpenPref();
    const tab = tabs ? tabs[0].id : null; // 새 화면은 언제나 첫 탭(한눈에)부터
    state = { title, badge, sections, tabs, tab, onTab, menu, open: pref === null ? autoOpen : pref };
    ({ el } = await U.mount('panel'));
    render();
    window.addEventListener('scroll', scheduleFit, { passive: true });
    window.addEventListener('resize', scheduleFit);
    if (tab && onTab && state.open) onTab(tab);
  }

  function setAvoid(fn) {
    avoid = fn;
    scheduleFit();
  }

  function scheduleFit() {
    clearTimeout(fitTimer);
    fitTimer = setTimeout(fit, 200);
  }

  const hit = (a, b) => !(b.right < a.left || b.left > a.right || b.bottom < a.top || b.top > a.bottom);

  /** 패널이 쇼핑몰의 구매·결제 버튼을 가리면 반대쪽으로 옮기고, 그래도 가리면 접어 둠 */
  function fit() {
    const node = el && el.querySelector('.sg-panel, .sg-tab');
    if (!node) return;
    let targets = [];
    try {
      targets = avoid().filter((r) => r && r.width && r.height && r.bottom > 0 && r.top < innerHeight);
    } catch {
      return;
    }
    if (!targets.length || !targets.some((t) => hit(node.getBoundingClientRect(), t))) return;
    side = side === 'right' ? 'left' : 'right';
    node.classList.toggle('left', side === 'left');
    if (!targets.some((t) => hit(node.getBoundingClientRect(), t))) return;
    // 사용자가 직접 연 패널은 접지 않음 (자동으로 열린 경우에만 접어 둠)
    if (state && state.open && !state.userOpened) {
      state.open = false;
      render();
    }
  }

  const inTab = (s) => !state.tabs || !s.tab || s.tab === state.tab;

  const I = (name, o) => globalThis.SGIcons.svg(name, o);

  /** 섹션 제목: 아이콘(선택) + 제목 + 작은 꼬리표(선택, 예: Gemini) */
  const secTitle = (s) => (s.title ? `<h3>${s.icon ? I(s.icon, { size: 17 }) : ''}<span>${T.esc(s.title)}</span>${s.badge ? `<span class="sg-badge${s.icon === 'sparkle' ? ' ai' : ''}">${T.esc(s.badge)}</span>` : ''}</h3>` : '');

  function render() {
    if (!el || !state) return;
    el.innerHTML = '';
    if (!state.open) {
      // 접힌 패널: 점수와 상태만 보이는 작은 탭 (쇼핑몰 화면을 가리지 않게)
      const b = state.badge || {};
      const tab = U.html(`<button type="button" class="sg-tab ${b.levelKey ? `lv-${b.levelKey}` : ''} ${side === 'left' ? 'left' : ''}" aria-label="소비가드 패널 열기${b.score != null ? ` (위험도 ${b.score}점, ${T.esc(b.label || '')})` : ''}">
        ${I('brand', { size: 20 })}${b.score != null ? `<span class="n">${b.score}</span>` : ''}<span class="l">${T.esc(b.label || '소비가드')}</span></button>`);
      tab.addEventListener('click', () => setOpen(true));
      el.append(tab);
      scheduleFit();
      return;
    }
    const tabs = state.tabs
      ? `<div class="sg-tabs" role="tablist">${state.tabs.map((t) => `<button type="button" role="tab" class="sg-tabbtn${t.id === state.tab ? ' on' : ''}" data-tab="${T.esc(t.id)}" aria-selected="${t.id === state.tab}">${T.esc(t.label)}${t.dot ? '<i class="dot" aria-label="새 소식"></i>' : ''}</button>`).join('')}</div>`
      : '';
    const menu = state.menu && state.menu.length
      ? `<button type="button" class="sg-iconbtn" data-more aria-haspopup="menu" aria-expanded="false" aria-label="더 보기" title="더 보기">${I('more', { size: 18 })}</button>`
      : '';
    const panel = U.html(`<section class="sg-panel ${side === 'left' ? 'left' : ''}" aria-label="소비가드">
      <div class="sg-panel-head"><span class="sg-mark">${I('brand', { size: 20 })}소비가드<small>${T.esc(state.title)}</small></span>
        ${menu}<button type="button" class="sg-x" aria-label="패널 접기" title="접기">${I('chevron-right', { size: 18 })}</button></div>
      ${tabs}<div class="sg-panel-body"></div></section>`);
    panel.querySelector('.sg-x').addEventListener('click', () => setOpen(false));
    panel.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
    const more = panel.querySelector('[data-more]');
    if (more) more.addEventListener('click', (e) => toggleMenu(panel, more, e));
    const body = panel.querySelector('.sg-panel-body');
    for (const s of state.sections) {
      const sec = U.html(`<div class="sg-sec" data-sec="${T.esc(s.id)}"${s.tab ? ` data-tab-of="${T.esc(s.tab)}"` : ''}${inTab(s) ? '' : ' hidden'}>${secTitle(s)}<div class="sg-sec-body">${s.html || ''}</div></div>`);
      body.append(sec);
      if (s.onMount) s.onMount(sec.querySelector('.sg-sec-body'));
    }
    el.append(panel);
    scheduleFit();
  }

  /** 머리의 '더 보기' 메뉴 (화면 정보가 이상해요 · 설정 열기 등) */
  function toggleMenu(panel, btn, e) {
    e.stopPropagation();
    const old = panel.querySelector('.sg-pop');
    if (old) {
      old.remove();
      btn.setAttribute('aria-expanded', 'false');
      return;
    }
    const pop = U.html(`<div class="sg-pop" role="menu">${state.menu.map((m, i) => `<button type="button" role="menuitem" data-mi="${i}"${m.attr ? ` ${m.attr}` : ''}>${m.icon ? I(m.icon) : ''}${T.esc(m.label)}</button>`).join('')}</div>`);
    pop.querySelectorAll('[data-mi]').forEach((b) => b.addEventListener('click', () => {
      pop.remove();
      btn.setAttribute('aria-expanded', 'false');
      const m = state.menu[Number(b.dataset.mi)];
      if (m && m.run) m.run();
    }));
    panel.append(pop);
    btn.setAttribute('aria-expanded', 'true');
    const close = (ev) => {
      if (ev.type === 'keydown' && ev.key !== 'Escape') return;
      if (ev.type === 'click' && ev.composedPath().includes(pop)) return;
      pop.remove();
      btn.setAttribute('aria-expanded', 'false');
      document.removeEventListener('click', close, true);
      document.removeEventListener('keydown', close, true);
    };
    setTimeout(() => {
      document.addEventListener('click', close, true);
      document.addEventListener('keydown', close, true);
    }, 0);
    const first = pop.querySelector('button');
    if (first) first.focus();
  }

  function setOpen(open) {
    if (!state) return;
    state.open = open;
    state.userOpened = open;
    sessionStorage.setItem(OPEN_KEY, open ? '1' : '0');
    render();
    if (open && state.tab && state.onTab) state.onTab(state.tab);
  }

  /** 탭 바꾸기 (다시 그리지 않고 보이는 섹션만 바꿈 → 입력 중인 글자가 지워지지 않음) */
  function setTab(id) {
    if (!state || !state.tabs || !state.tabs.some((t) => t.id === id)) return;
    state.tab = id;
    if (!state.open) return setOpen(true);
    if (el) {
      el.querySelectorAll('[data-tab]').forEach((b) => {
        b.classList.toggle('on', b.dataset.tab === id);
        b.setAttribute('aria-selected', String(b.dataset.tab === id));
      });
      el.querySelectorAll('.sg-sec[data-tab-of]').forEach((s) => {
        s.hidden = s.dataset.tabOf !== id;
      });
      const body = el.querySelector('.sg-panel-body');
      if (body) body.scrollTop = 0;
    }
    if (state.onTab) state.onTab(id);
  }

  /** 탭 옆 작은 점 (예: 다른 쇼핑몰이 더 쌀 때 '비교' 탭에 표시) */
  function setTabDot(id, on) {
    if (!state || !state.tabs) return;
    const t = state.tabs.find((x) => x.id === id);
    if (!t || !!t.dot === !!on) return;
    t.dot = !!on;
    const b = el && el.querySelector(`[data-tab="${id}"]`);
    if (b) {
      const dot = b.querySelector('.dot');
      if (on && !dot) b.insertAdjacentHTML('beforeend', '<i class="dot"></i>');
      if (!on && dot) dot.remove();
    }
  }

  /** 섹션 하나만 바꾸기 (리뷰·가격 비교처럼 나중에 도착하는 정보). 지금 화면에 없는 섹션은 무시 (결제 화면처럼 섹션이 적은 경우) */
  function update(id, html, onMount) {
    if (!state) return;
    const s = state.sections.find((x) => x.id === id);
    if (!s) return;
    s.html = html;
    if (onMount !== undefined) s.onMount = onMount;
    if (!state.open || !el) return;
    const sec = el.querySelector(`[data-sec="${id}"] .sg-sec-body`);
    if (sec) {
      sec.innerHTML = html;
      const cur = state.sections.find((x) => x.id === id);
      if (cur && cur.onMount) cur.onMount(sec);
    } else render();
  }

  /** 열려 있는 섹션의 화면 요소 (일부만 바꿀 때) */
  function body(id) {
    return state && state.open && el ? el.querySelector(`[data-sec="${id}"] .sg-sec-body`) : null;
  }

  function setBadge(badge) {
    if (!state) return;
    state.badge = badge;
    if (!state.open) render();
  }

  function open() {
    setOpen(true);
  }

  return { show, update, setBadge, open, setOpen, setTab, setTabDot, body, setAvoid, isOpen: () => !!(state && state.open), tab: () => state && state.tab };
})();
