// 결제 직전 확인 대화상자
//  - 주의(40~69): 이유를 보여 주고 [그대로 구매] [어디에 쓸지 답하기] [이번엔 안 살게요] — 타이머 없음 (v6.7)
//  - 위험(70~100): 결제를 멈추고 사용 목적 질문 (60초 뒤 자동 닫힘, 입력창에 포커스하면 멈춤, 글자를 쓰면 닫히지 않음)
//  - 답변 판정: 규칙(언제·어디서·무엇에 + 본래 용도) / AI 분석이 켜져 있으면 AI 판정, 실패하면 규칙으로
//  - 답변이 부족하면 2차 질문 1번, 그래도 부족하면 정해진 시간 동안 결제 보류
globalThis.SGDecision = (() => {
  const T = globalThis.SGText;
  const E = globalThis.SGEngine;
  const U = globalThis.SGUI;
  const AUTO_CLOSE_SEC = 60;
  const I = (name, o) => globalThis.SGIcons.svg(name, o);

  function reasonsHtml(risk, limit = 3) {
    const rows = risk.items.filter((i) => i.points !== 0 || i.key === 'search').map((i) => `<tr><td><b>${T.esc(i.label)}</b><br><span class="sg-sub">${T.esc(i.detail)}</span></td><td class="${i.points < 0 ? 'neg' : ''}">${i.points > 0 ? '+' : ''}${i.points}</td></tr>`).join('');
    return `
      ${U.receipt(risk, { limit })}
      <details class="sg-more"><summary>판단 근거 ${T.esc(risk.confidence.level)} · 줄마다 자세히</summary>
        <table class="sg-breakdown">${rows}</table>
        ${risk.confidence.missing.length ? `<p class="sg-sub" style="margin-top:6px">더 정확해지려면: ${T.esc(risk.confidence.missing.join(', '))}</p>` : ''}
      </details>`;
  }

  function headHtml(product, score, level) {
    return `
      <div class="sg-product-line"><span>${T.esc(T.truncate(product.name, 40))}</span><b>${T.won(product.price * (product.qty || 1))}</b></div>
      ${U.verdict(score, level)}`;
  }

  function checksHtml(r) {
    const item = (ok, label) => `<span class="sg-check ${ok ? 'ok' : ''}">${I(ok ? 'check' : 'x', { size: 12 })} ${label}</span>`;
    return `<div class="sg-checks-row">${item(r.elements.schedule, '언제')}${item(r.elements.place, '어디서')}${item(r.elements.purpose, '무엇에')}${item(r.essenceMatch, '상품 본래 용도에 맞음')}${r.replacement ? item(true, '바꿔야 하는 이유 있음') : ''}</div>`;
  }

  function fromAI(d, text) {
    const elements = { schedule: !!d.has_schedule, place: !!d.has_place, purpose: !!d.has_purpose };
    const labels = { schedule: '언제', place: '어디서', purpose: '무엇에' };
    return {
      text, source: 'ai', elements,
      missing: Object.keys(elements).filter((k) => !elements[k]).map((k) => labels[k]),
      score: T.clamp(Math.round(Number(d.score) || 0), 0, 100),
      essenceMatch: !!d.matches_product_purpose, essenceHits: [],
      frivolous: !!d.impulsive_reason, replacement: !!d.replacement_reason,
      mismatch: !!d.impulsive_reason && !d.matches_product_purpose && !d.replacement_reason,
      reason: d.verdict_reason || '', followUp: d.follow_up_question || '',
    };
  }

  /**
   * @returns {Promise<{action: 'proceed'|'skip'|'close', final?: object, answer?: object}>}
   */
  async function open(opts) {
    const { product, risk, insight = null, ai = null, aiEnabled = false, holdMinutes = 3 } = opts;
    const prof = { ...risk.profile, essence: [...new Set([...(risk.profile.essence || []), ...((ai && ai.essence_keywords) || [])])] };
    const question = E.buildQuestion({ prof, risk, insight, ai });
    const chips = ((ai && ai.example_answers) || E.guideChips(prof)).filter((c) => c.length <= 25).slice(0, 4);
    const { el } = await U.mount('decision');

    return new Promise((resolve) => {
      const backdrop = U.html('<div class="sg-backdrop"><div class="sg-dialog" role="dialog" aria-modal="true" aria-labelledby="sg-dlg-title"></div></div>');
      el.append(backdrop);
      const dlg = backdrop.firstElementChild;
      let timer = null;
      let done = false;
      let firstAnswer = null;
      let holdUntil = opts.holdUntil && opts.holdUntil > Date.now() ? opts.holdUntil : null;

      const finish = (action, extra = {}) => {
        if (done) return;
        done = true;
        clearInterval(timer);
        U.unmount('decision');
        resolve({ action, ...extra });
      };
      const top = (title) => `<div class="sg-dialog-top"><span class="sg-mark">${I('brand', { size: 20 })}소비가드<small class="sg-sub" style="font-weight:600;margin-left:2px">${T.esc(title)}</small></span><span class="sg-timer" aria-live="polite"></span><button type="button" class="sg-x" data-act="close" aria-label="닫기">${I('x', { size: 18 })}</button></div>`;
      const bindClose = () => dlg.querySelector('[data-act="close"]').addEventListener('click', () => finish('close'));
      const bindSkip = () => dlg.querySelectorAll('[data-act="skip"]').forEach((b) => b.addEventListener('click', () => finish('skip')));

      // ---- 주의: 요약
      function summaryView() {
        clearInterval(timer);
        dlg.innerHTML = `${top('결제 전 확인')}
          ${headHtml(product, risk.score, risk.level)}
          ${reasonsHtml(risk)}
          <p class="sg-note-s">결제는 막지 않아요. 위 줄을 보고 한 번만 더 생각해 보세요.</p>
          <div class="sg-actions">
            <button type="button" class="sg-btn good lg grow" data-act="skip">${I('check')}이번엔 안 살게요</button>
          </div>
          <div class="sg-actions" style="margin-top:8px">
            <button type="button" class="sg-btn ghost grow" data-act="ask">어디에 쓸지 답하기</button>
            <button type="button" class="sg-btn line grow" data-act="go">그대로 구매하기</button>
          </div>`;
        bindClose();
        bindSkip();
        dlg.querySelector('[data-act="ask"]').addEventListener('click', () => askView({ q: question.text, basis: question.basis }));
        dlg.querySelector('[data-act="go"]').addEventListener('click', () => finish('proceed', { final: { score: risk.score, level: risk.level, released: true } }));
        backdrop.addEventListener('click', (e) => { if (e.target === backdrop) finish('close'); });
      }

      // ---- 질문 (60초 자동 닫힘, 포커스 시 멈춤, 입력 시 하드 락)
      function askView({ q, basis, feedback = '' }) {
        clearInterval(timer);
        let remaining = AUTO_CLOSE_SEC;
        let focused = false;
        let locked = false;
        dlg.innerHTML = `${top(risk.level.key === 'danger' ? '결제 전에 한 가지만' : '사용 목적 확인')}
          ${risk.level.key === 'danger' && !firstAnswer ? `${headHtml(product, risk.score, risk.level)}<details class="sg-more sg-why"><summary>왜 멈췄나요 · ${T.esc(risk.items.filter((i) => i.points > 0).sort((a, b) => b.points - a.points).slice(0, 2).map((i) => `${i.label} +${i.points}`).join(' · ') || `${risk.score}점`)}</summary>${U.receipt(risk, { limit: 6 })}</details>` : ''}
          <div class="sg-q" id="sg-dlg-title">${T.esc(q)}</div>
          <div class="sg-basis">${I('info', { size: 13 })}질문 근거: ${T.esc(basis)}</div>
          ${feedback}
          <textarea placeholder="예: 매일 출퇴근 지하철에서 1시간쯤 음악 들을 때" aria-labelledby="sg-dlg-title"></textarea>
          <div class="sg-chips">${chips.map((c) => `<button type="button" class="sg-chip">${T.esc(c)}</button>`).join('')}</div>
          <p class="sg-hint">질문에 답하면서 <b>언제 · 어디서 · 무엇에</b> 쓸지도 적으면 결제를 풀어 드려요. 예시를 눌러도 돼요</p>
          <div class="sg-actions even">
            <button type="button" class="sg-btn good" data-act="skip">${I('check')}사지 않을게요</button>
            <button type="button" class="sg-btn dark" data-act="submit" disabled>답하기</button>
          </div>`;
        bindClose();
        bindSkip();
        const ta = dlg.querySelector('textarea');
        const submit = dlg.querySelector('[data-act="submit"]');
        const timerEl = dlg.querySelector('.sg-timer');
        const renderTimer = () => {
          timerEl.classList.toggle('locked', locked);
          timerEl.textContent = locked ? '입력 중 · 자동으로 닫히지 않아요' : focused ? `입력 대기 중 · ${remaining}초` : `${remaining}초 뒤 자동으로 닫혀요`;
        };
        const sync = () => {
          locked = locked || ta.value.trim().length > 0;
          submit.disabled = !ta.value.trim();
          renderTimer();
        };
        ta.addEventListener('focus', () => { focused = true; renderTimer(); });
        ta.addEventListener('blur', () => { focused = false; renderTimer(); });
        ta.addEventListener('input', sync);
        dlg.querySelectorAll('.sg-chip').forEach((chip) => chip.addEventListener('click', () => {
          ta.value = (ta.value.trim() ? `${ta.value.trim()}, ` : '') + chip.textContent;
          sync();
          ta.focus();
        }));
        submit.addEventListener('click', () => onSubmit(ta.value));
        timer = setInterval(() => {
          if (locked || focused) return renderTimer();
          remaining -= 1;
          renderTimer();
          if (remaining <= 0) finish('close');
        }, 1000);
        renderTimer();
        setTimeout(() => ta.focus(), 60);
      }

      async function judge(text) {
        const ctx = { duplicate: risk.duplicate };
        const rules = E.scoreAnswer(text, prof, ctx);
        if (!aiEnabled) return rules;
        dlg.querySelector('[data-act="submit"]').disabled = true;
        dlg.querySelector('[data-act="submit"]').innerHTML = '<span class="sg-loading">AI가 확인하는 중</span>';
        try {
          const res = await Promise.race([
            U.send('AI_EVALUATE', { product: { name: product.name, price: product.price, categoryPath: product.categoryPath, typeLabel: prof.label }, question: question.text, answer: text, context: { duplicate: risk.duplicate, essence: prof.essence } }),
            new Promise((r) => setTimeout(() => r({ ok: false, error: '시간 초과' }), 20000)),
          ]);
          if (res && res.ok) return fromAI(res.data, text);
          return { ...rules, aiNote: `AI 판정을 못 해서 규칙으로 판단했어요 (${res && res.error ? res.error : '오류'})` };
        } catch (e) {
          return { ...rules, aiNote: `AI 판정을 못 해서 규칙으로 판단했어요 (${e.message})` };
        }
      }

      async function onSubmit(raw) {
        clearInterval(timer);
        const text = firstAnswer ? `${firstAnswer} ${raw}` : raw;
        const r = await judge(text);
        const wantsMore = r.source === 'ai'
          ? !r.mismatch && r.score < E.CONFIG.PASS_RATIONALITY && !!r.followUp
          : E.needsFollowUp(r, { duplicate: risk.duplicate });
        if (!firstAnswer && wantsMore) {
          firstAnswer = raw;
          const follow = r.source === 'ai' && r.followUp ? r.followUp : E.followUpQuestion(r, { duplicate: risk.duplicate });
          askView({ q: follow, basis: '첫 답변에서 빠진 내용', feedback: `<div class="sg-feedback">한 줄만 더 적어 주세요${r.missing.length ? ` 빠진 내용: <b>${T.esc(r.missing.join(', '))}</b>` : ''}</div>${checksHtml(r)}` });
          return;
        }
        const final = E.finalizeAfterAnswer(risk.score, r);
        if (!final.released) {
          holdUntil = Date.now() + holdMinutes * 60 * 1000;
          U.send('SET_HOLD', { key: product.key, until: holdUntil }).catch(() => {});
        }
        resultView(r, final);
      }

      function resultView(r, final) {
        const msg = r.mismatch
          ? '말씀하신 이유가 이 상품을 쓰는 목적과 달라서, 충동구매로 보여요.'
          : final.released ? '사용 계획을 확인했어요. 결제할 수 있어요.' : '사용 계획이 아직 구체적이지 않아서, 결제를 잠시 멈춰 둘게요.';
        dlg.innerHTML = `${top('판정 결과')}
          <div class="sg-hero-ic ${final.released ? 'good' : 'warn'}">${I(final.released ? 'check' : 'pause', { size: 28 })}</div>
          <div class="sg-q sg-center">${T.esc(msg)}</div>
          ${checksHtml(r)}
          ${r.reason ? `<p class="sg-rule">${T.esc(r.reason)}</p>` : ''}
          ${r.aiNote ? `<p class="sg-sub">${T.esc(r.aiNote)}</p>` : ''}
          <table class="sg-breakdown" style="margin-top:8px">
            <tr><td>계획이 얼마나 구체적인지 ${r.source === 'ai' ? '(AI 판정)' : ''}</td><td>${r.score} / 100</td></tr>
            <tr><td>충동구매 위험도</td><td>${risk.score} → ${final.score} (${T.esc(final.level.label)})</td></tr>
          </table>
          ${final.released
            ? `<div class="sg-actions"><button type="button" class="sg-btn good grow" data-act="skip">${I('check')}그래도 안 살게요</button><button type="button" class="sg-btn dark grow" data-act="go">구매 계속하기</button></div>`
            : `<div class="sg-hold" data-hold></div><div class="sg-actions"><button type="button" class="sg-btn good grow" data-act="skip">${I('check')}사지 않을게요</button><button type="button" class="sg-btn ghost grow" data-act="close2">닫기</button><button type="button" class="sg-btn dark grow" data-act="go" hidden>구매 계속하기</button></div>`}`;
        bindClose();
        bindSkip();
        const go = dlg.querySelector('[data-act="go"]');
        go.addEventListener('click', () => finish('proceed', { final, answer: r }));
        const close2 = dlg.querySelector('[data-act="close2"]');
        if (close2) close2.addEventListener('click', () => finish('close', { final, answer: r }));
        if (!final.released) startHoldCountdown(go, { final, answer: r });
      }

      function startHoldCountdown(goBtn, extra) {
        const box = dlg.querySelector('[data-hold]');
        const tick = () => {
          const left = Math.max(0, Math.ceil((holdUntil - Date.now()) / 1000));
          if (left <= 0) {
            clearInterval(timer);
            box.className = 'sg-hold ok';
            box.textContent = '기다리는 시간이 끝났어요. 꼭 필요한 물건인지 한 번만 더 생각해 보세요.';
            goBtn.hidden = false;
            U.send('SET_HOLD', { key: product.key, until: null }).catch(() => {});
            extra.final = { ...extra.final, released: true, afterHold: true };
            return;
          }
          box.textContent = `결제를 잠시 멈췄어요 · ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')} 뒤에 다시 결정할 수 있어요`;
        };
        tick();
        timer = setInterval(tick, 1000);
      }

      // ---- 이미 보류 중
      function holdView() {
        dlg.innerHTML = `${top('결제 보류 중')}
          ${headHtml(product, risk.score, risk.level)}
          <div class="sg-hold" data-hold></div>
          <div class="sg-actions"><button type="button" class="sg-btn good grow" data-act="skip">${I('check')}사지 않을게요</button><button type="button" class="sg-btn dark grow" data-act="go" hidden>구매 계속하기</button></div>`;
        bindClose();
        bindSkip();
        const go = dlg.querySelector('[data-act="go"]');
        const extra = { final: { score: risk.score, level: risk.level, released: false } };
        go.addEventListener('click', () => finish('proceed', extra));
        startHoldCountdown(go, extra);
      }

      if (holdUntil) holdView();
      else if (risk.level.key === 'danger') askView({ q: question.text, basis: question.basis });
      else summaryView();
    });
  }

  /** 아낀 돈 칭찬 */
  async function celebrate(amount, total, count) {
    const { el } = await U.mount('celebrate');
    const box = U.html(`<div class="sg-backdrop"><div class="sg-dialog sg-center" role="dialog" aria-modal="true">
      <div class="sg-hero-ic good">${I('wallet', { size: 28 })}</div>
      <div class="sg-q" style="margin-top:6px">잘 참으셨어요! ${T.won(amount)}을 아꼈어요</div>
      <p class="sg-sub">지금까지 ${count}번 참아서 모두 <b>${T.won(total)}</b>을 아꼈어요.</p>
      <div class="sg-actions"><button type="button" class="sg-btn block">확인</button></div>
    </div></div>`);
    el.append(box);
    box.querySelector('button').addEventListener('click', () => U.unmount('celebrate'));
    setTimeout(() => U.unmount('celebrate'), 6000);
  }

  return { open, celebrate, fromAI };
})();
