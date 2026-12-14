// 구매 후 만족도 확인: 산 지 3일(안 써 봤으면 14일) 지나면 "잘 쓰고 있나요?"를 한 번 여쭤봄
// 답은 위험도 공식의 '정답'으로 쓰여서, 신호별 개인 가중치가 나에게 맞게 바뀜 (SGEngine.learn)
globalThis.SGCheckin = (() => {
  const T = globalThis.SGText;
  const U = globalThis.SGUI;
  const I = (name, o) => globalThis.SGIcons.svg(name, o);
  const DAY = T.DAY;
  const LATER_KEY = 'sg_checkin_later';
  const ANSWERS = [
    { r: 'good', label: '잘 쓰고 있어요', icon: 'smile' },
    { r: 'meh', label: '그저 그래요', icon: 'meh' },
    { r: 'regret', label: '괜히 샀어요', icon: 'frown' },
    { r: 'unused', label: '아직 안 써 봤어요', icon: 'box' },
  ];

  /** 떠 있는 소비가드 버튼이 있는 쪽(왼쪽/오른쪽)에 맞춰 위에 띄움 */
  function fabSide() {
    const host = document.querySelector('[data-sobiguard-ui="widget"]');
    const fab = host && host.shadowRoot && host.shadowRoot.querySelector('.sg-fab');
    return fab && fab.dataset.spot === 'left' ? 'left' : 'right';
  }

  async function maybeShow() {
    if (sessionStorage.getItem(LATER_KEY)) return false;
    const due = await U.send('CHECKINS_DUE').catch(() => []);
    if (!due || !due.length) return false;
    await show(due);
    return true;
  }

  async function show(due) {
    const { el } = await U.mount('checkin');
    let i = 0;
    const card = U.html(`<section class="sg-checkin ${fabSide()}" role="dialog" aria-labelledby="sg-ci-q"></section>`);
    el.append(card);
    const close = () => U.unmount('checkin');

    function render() {
      const c = due[i];
      const boughtAt = c.dueAt - c.stage * DAY;
      const days = Math.max(1, Math.round((Date.now() - boughtAt) / DAY));
      card.innerHTML = `
        <div class="sg-dialog-top"><span class="sg-mark">${I('brand', { size: 20 })}소비가드<small class="sg-sub" style="font-weight:600;margin-left:2px">산 물건 확인</small></span><button type="button" class="sg-x" data-act="later" aria-label="나중에">${I('x', { size: 18 })}</button></div>
        <p class="sg-checkin-q" id="sg-ci-q">${days}일 전에 산 <b>${T.esc(T.truncate(c.name, 40))}</b>${c.price ? ` (${T.won(c.price * (c.qty || 1))})` : ''}, 잘 쓰고 있나요?</p>
        <div class="sg-checkin-btns">${ANSWERS.map((a) => `<button type="button" class="sg-btn ghost" data-r="${a.r}">${I(a.icon, { size: 18 })}${a.label}</button>`).join('')}</div>
        <p class="sg-sub">답해 주시면 다음 위험도 판단이 나에게 맞게 바뀌어요.${due.length - i > 1 ? ` (남은 질문 ${due.length - i - 1}개)` : ''}</p>`;
      card.querySelector('[data-act="later"]').addEventListener('click', () => {
        sessionStorage.setItem(LATER_KEY, '1');
        close();
      });
      card.querySelectorAll('[data-r]').forEach((b) => b.addEventListener('click', () => answer(c, b.dataset.r)));
    }

    async function answer(c, rating) {
      card.querySelectorAll('button').forEach((b) => { b.disabled = true; });
      const r = await U.send('ADD_FEEDBACK', { orderId: c.orderId, stage: c.stage, rating }).catch(() => null);
      let msg = '고마워요! 답변을 저장했어요.';
      if (rating === 'unused' && c.stage === 3) msg = '알겠어요. 2주 뒤에 한 번 더 여쭤볼게요.';
      else if (r && r.learned) msg = `고마워요! 비슷한 구매를 후회할 가능성을 ${r.learned.before}% → ${r.learned.after}%로 고쳤어요.`;
      card.innerHTML = `<div class="sg-dialog-top"><span class="sg-mark">${I('brand', { size: 20 })}소비가드</span></div><p class="sg-checkin-q">${T.esc(msg)}</p>`;
      i += 1;
      setTimeout(() => (i < due.length ? render() : close()), 2200);
    }

    render();
  }

  return { maybeShow };
})();
