// 화면 도구: 그림자 DOM에 소비가드 화면을 붙이고(쇼핑몰 CSS와 격리), 알림·메시지 전송을 담당
globalThis.SGUI = (() => {
  const T = globalThis.SGText;

  // 쇼핑몰이 키보드 입력을 가로채서(아무 키나 누르면 검색창으로 옮기기 등) 소비가드 입력칸에 글자가 안 써지는 것을 막음.
  // 그림자 DOM 안에서 시작된 키 입력은 쇼핑몰의 키보드 처리로 넘기지 않음 (글자가 입력되는 기본 동작은 그대로).
  // 콘텐츠 스크립트는 페이지보다 먼저(document_start) 실행되므로 이 캡처 리스너가 쇼핑몰 것보다 먼저 불림.
  for (const type of ['keydown', 'keypress', 'keyup']) {
    window.addEventListener(type, (e) => {
      if (e.key === 'Escape') return;
      const path = e.composedPath ? e.composedPath() : [];
      if (path.some((n) => n && n.dataset && n.dataset.sobiguardUi)) e.stopImmediatePropagation();
    }, true);
  }

  // 확장프로그램이 업데이트·다시 시작되면 이 화면의 소비가드는 연결이 끊김 → 남은 패널·버튼을 치우고 한 번만 안내
  //  (그대로 두면 눌러도 아무 일도 안 일어나는 옛 화면이 남음. 결제 가드는 오류가 나면 결제를 막지 않고 그대로 진행)
  let orphaned = false;
  function retire() {
    if (orphaned) return;
    orphaned = true;
    try {
      if (globalThis.SGGuard) globalThis.SGGuard.setEnabled(false);
      document.querySelectorAll('[data-sobiguard-ui]').forEach((e) => e.remove());
      const note = document.createElement('div');
      note.setAttribute('role', 'status');
      note.textContent = '소비가드가 새 버전으로 바뀌었어요. 이 화면을 새로 고치면 다시 보여요.';
      note.style.cssText = 'all:initial;position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:2147483600;background:#191f28;color:#fff;padding:11px 18px;border-radius:12px;font:600 14px/1.5 "Noto Sans KR","Malgun Gothic",system-ui,sans-serif;box-shadow:0 14px 36px rgba(16,24,40,.28)';
      document.documentElement.append(note);
      setTimeout(() => note.remove(), 6000);
    } catch {
      // 치우지 못해도 괜찮음
    }
  }
  const alive = () => {
    try {
      return !!(chrome.runtime && chrome.runtime.id);
    } catch {
      return false;
    }
  };

  async function send(type, payload = {}) {
    if (!alive()) {
      retire();
      throw new Error('EXTENSION_RELOADED');
    }
    let res;
    try {
      res = await chrome.runtime.sendMessage({ type, ...payload });
    } catch (e) {
      if (/context invalidated|Extension context/i.test(String(e && e.message))) retire();
      throw e;
    }
    if (!res || !res.ok) throw new Error((res && res.error) || 'NO_RESPONSE');
    return res.data;
  }

  let sheetPromise = null;
  function sheet() {
    sheetPromise ||= fetch(chrome.runtime.getURL('content/ui.css'))
      .then((r) => r.text())
      .then((css) => {
        const s = new CSSStyleSheet();
        s.replaceSync(css);
        return s;
      });
    return sheetPromise;
  }

  /**
   * 그림자 DOM 호스트 만들기
   * @param {string} id   같은 id가 있으면 바꿔 끼움
   * @param {object} opt  {ref, position: 'before'|'after'|'append', inline: true면 문서 흐름 안에 블록으로}
   */
  async function mount(id, { ref = null, position = 'append', inline = false } = {}) {
    const css = await sheet();
    unmount(id);
    const host = document.createElement('div');
    host.dataset.sobiguardUi = id; // <html data-sobiguard>(설치 표시)와 구분
    host.style.cssText = inline ? 'all: initial; display: block;' : 'all: initial; display: contents;';
    const root = host.attachShadow({ mode: 'open' });
    root.adoptedStyleSheets = [css];
    const el = document.createElement('div');
    el.className = 'sg-root';
    root.append(el);
    if (ref && position === 'before') ref.before(host);
    else if (ref && position === 'after') ref.after(host);
    else (ref || document.body || document.documentElement).append(host);
    return { host, root, el };
  }

  function unmount(id) {
    document.querySelectorAll(`[data-sobiguard-ui="${id}"]`).forEach((e) => e.remove());
  }

  function html(str) {
    const t = document.createElement('template');
    t.innerHTML = String(str).trim();
    return t.content.firstElementChild;
  }

  let toastTimer = null;
  async function toast(text, ms = 3200) {
    const { el } = await mount('toast');
    el.append(html(`<div class="sg-toast" role="status">${T.esc(text)}</div>`));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => unmount('toast'), ms);
  }

  function gauge(score, levelKey) {
    return `<div class="sg-gauge lv-${levelKey}" style="--v:${score}"><span>${score}</span></div>`;
  }

  // ---- v8.9 '위험도 영수증': 점수를 신호 줄의 합으로 보여 줌 (패널·결제 확인 창이 함께 씀)
  /** 결론: 큰 점수 + 단계 + 한 줄 설명 + 0~100 눈금(안심 0~39 · 주의 40~69 · 위험 70~100, 경계 숫자는 실제 위치에) */
  function verdict(score, level, sub = '') {
    const pos = Math.max(0, Math.min(100, score));
    return `<div class="sg-vd lv-${level.key}">
      <div class="sg-vd-num" aria-label="충동구매 위험도 ${score}점"><b>${score}</b><span>점</span></div>
      <div class="sg-vd-body"><div class="sg-vd-level">${T.esc(level.label)}</div><div class="sg-vd-desc">${T.esc(sub || level.desc)}</div>
        <div class="sg-meter" aria-hidden="true"><i class="z safe"></i><i class="z caution"></i><i class="z danger"></i><em style="left:${pos}%"></em></div>
        <div class="sg-meter-l" aria-hidden="true"><span class="n safe">안심</span><span class="n caution">주의</span><span class="n danger">위험</span><span class="b" style="left:40%">40</span><span class="b" style="left:70%">70</span></div>
      </div></div>`;
  }

  /** 영수증 줄: 점수가 있는 신호를 큰 것부터, 접은 줄도 합을 적고, 합과 점수가 다르면 보정 줄 — 줄을 모두 더하면 언제나 합계 */
  function receipt(risk, { limit = 4, detail = false } = {}) {
    const items = risk.items.filter((i) => i.points !== 0).sort((a, b) => Math.abs(b.points) - Math.abs(a.points));
    // 한 줄만 남으면 접지 않고 그대로 보여 줌 (접어도 줄어드는 줄이 없음)
    const cut = items.length <= limit + 1 ? items.length : limit;
    const shown = items.slice(0, cut);
    const rest = items.slice(cut);
    const sum = items.reduce((s, i) => s + i.points, 0);
    const restSum = rest.reduce((s, i) => s + i.points, 0);
    const pts = (n) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n)}`;
    const line = (i) => `<li class="${i.points < 0 ? 'minus' : ''}"><span class="k">${T.esc(i.label)}${detail && i.detail ? `<small>${T.esc(T.truncate(i.detail, 60))}</small>` : ''}</span><span class="v">${pts(i.points)}${i.weight ? `<small>×${i.weight}</small>` : ''}</span></li>`;
    const adj = risk.score - sum;
    const why = risk.rule || (sum > 100 ? '점수는 100점까지만 세요' : sum < 0 ? '점수는 0점 아래로 내려가지 않아요' : '');
    const adjLine = adj ? `<li class="adj"><span class="k">보정${why ? `<small>${T.esc(why)}</small>` : ''}</span><span class="v">${pts(adj)}</span></li>` : '';
    const ok = !items.length ? `<li class="none"><span class="k">${T.esc((risk.okTags || [])[0] || '걱정되는 신호가 없어요')}</span><span class="v">0</span></li>` : '';
    return `<div class="sg-rc lv-${risk.level.key}">
      <ol class="sg-rc-lines">${ok}${shown.map(line).join('')}</ol>
      ${rest.length ? `<details class="sg-rc-more"><summary><span class="k">그 밖 ${rest.length}줄</span><span class="v">${pts(restSum)}</span></summary><ol class="sg-rc-lines">${rest.map(line).join('')}</ol></details>` : ''}
      ${adjLine ? `<ol class="sg-rc-lines">${adjLine}</ol>` : ''}
      <div class="sg-rc-total"><span>합계</span><b>${risk.score}점 · ${T.esc(risk.level.label)}</b></div>
    </div>`;
  }

  function iconUrl() {
    return chrome.runtime.getURL('icons/icon48.png');
  }

  function domReady() {
    return document.readyState === 'loading' ? new Promise((r) => document.addEventListener('DOMContentLoaded', r, { once: true })) : Promise.resolve();
  }

  /** 쇼핑몰이 화면을 늦게 그리는 경우 기다리기 */
  function waitFor(test, timeout = 8000) {
    const first = test();
    if (first) return Promise.resolve(first);
    return new Promise((resolve) => {
      const mo = new MutationObserver(() => {
        const v = test();
        if (v) {
          mo.disconnect();
          resolve(v);
        }
      });
      mo.observe(document.documentElement, { childList: true, subtree: true });
      setTimeout(() => {
        mo.disconnect();
        resolve(test());
      }, timeout);
    });
  }

  return { send, sheet, mount, unmount, html, toast, gauge, verdict, receipt, iconUrl, domReady, waitFor, esc: T.esc };
})();
