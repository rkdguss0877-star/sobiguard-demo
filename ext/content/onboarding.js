// 쇼핑몰 화면 안에서 바로 가입하기
//   Google 계정으로 시작(또는 이 컴퓨터에서만 쓰는 이름) → 나의 특징(자유롭게 쓰면 AI가 프로필로) → 한 달 예산 → 구매 기록 → 준비 완료
// Google 계정으로 가입하면 기록이 그 계정에 백업돼서, 다른 컴퓨터나 재설치 후에도 그대로 이어서 써요.
globalThis.SGOnboarding = (() => {
  const T = globalThis.SGText;
  const U = globalThis.SGUI;
  const I = (name, o) => globalThis.SGIcons.svg(name, o);
  const PF = globalThis.SGProfile;
  let opened = false;

  const BUDGETS = [300000, 500000, 1000000];
  const INTRO_EXAMPLE = '예) 30대 직장인이에요. 퇴근하고 밤에 누워서 쇼핑 앱을 자주 봐요. 전자기기랑 야식을 자꾸 사요. 타임딜이나 한정 수량을 보면 못 참아요. 여행 가려고 200만 원 모으는 중이고 월급날은 25일이에요.';
  const SOURCE_LABEL = { gemini: 'Gemini', local: '내 컴퓨터 AI', claude: 'Claude', rules: '기본 분석(AI 없이)' };
  const manwon = (n) => `${Math.round(n / 10000)}만 원`;
  const ORDER_PAGES = [
    { label: '쿠팡 주문목록 열기', url: 'https://mc.coupang.com/ssr/desktop/order/list' },
    { label: '네이버페이 구매내역 열기', url: 'https://pay.naver.com/pc/history' },
  ];
  const GOOGLE_ICON = '<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>';

  /** @param {'login'|'traits'|'budget'|'history'} startAt */
  async function open({ startAt = 'login', onDone = null } = {}) {
    if (opened) return;
    opened = true;
    const { el } = await U.mount('onboarding');
    const backdrop = U.html(`<div class="sg-backdrop"><div class="sg-dialog" role="dialog" aria-modal="true" aria-labelledby="sg-ob-title">
      <div class="sg-dialog-top"><span class="sg-mark">${I('brand', { size: 20 })}소비가드</span>
        <span class="sg-dots" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span>
        <button type="button" class="sg-x" aria-label="닫기">${I('x', { size: 18 })}</button></div>
      <div class="sg-step"></div></div></div>`);
    el.append(backdrop);
    const step = backdrop.querySelector('.sg-step');
    const dots = backdrop.querySelectorAll('.sg-dots i');
    const mark = (i) => dots.forEach((d, k) => d.classList.toggle('on', k <= i));
    const close = (reload) => {
      opened = false;
      U.unmount('onboarding');
      sessionStorage.setItem('sg_onboard_dismissed', '1');
      if (onDone) onDone();
      if (reload) location.reload();
    };
    backdrop.querySelector('.sg-x').addEventListener('click', () => close(false));
    const busy = (btn, on, label) => {
      btn.disabled = on;
      if (label) btn.innerHTML = label;
    };

    // ---------------------------------------------------------------- 1. 가입·로그인
    function loginView() {
      mark(0);
      step.innerHTML = `
        <h2 class="sg-q" id="sg-ob-title">충동구매, 결제 직전에 한 번 더 잡아 드려요</h2>
        <ul class="sg-benefits">
          <li>${I('search', { size: 18 })}<span><b>검색할 때</b> 단점·후기 검색어를 추천해요</span></li>
          <li>${I('eye', { size: 18 })}<span><b>상품 볼 때</b> 리뷰 단점과 다른 쇼핑몰 가격을 비교해 드려요</span></li>
          <li>${I('pause', { size: 18 })}<span><b>결제할 때</b> 충동구매 같으면 잠깐 멈추고 이유를 물어봐요</span></li>
        </ul>
        <button type="button" class="sg-btn lg block sg-google" data-act="google">${GOOGLE_ICON}<span>구글 계정으로 시작하기</span></button>
        <button type="button" class="sg-btn ghost lg block" data-act="signup" style="margin-top:8px">${I('mail', { size: 18 })}이메일로 회원가입 · 로그인</button>
        <p class="sg-sub" style="margin-top:8px">구글 계정이면 처음엔 가입, 다음부턴 로그인돼요. 이메일 가입은 새 탭의 회원가입 페이지에서 해요 (비밀번호는 쇼핑몰 화면에서 받지 않아요).</p>
        <button type="button" class="sg-link" data-act="local" style="margin-top:6px">가입 없이 이 컴퓨터에서만 쓰기</button>`;
      const g = step.querySelector('[data-act="google"]');
      g.addEventListener('click', () => google(g, {}));
      step.querySelector('[data-act="signup"]').addEventListener('click', signupPage);
      step.querySelector('[data-act="local"]').addEventListener('click', localView);
    }

    /** 회원가입 페이지(새 탭)에서 가입·로그인하고 돌아오면 이어서 진행 */
    function signupPage() {
      U.send('OPEN_SIGNUP', {}).catch(() => {});
      mark(0);
      step.innerHTML = `
        <h2 class="sg-q" id="sg-ob-title">새 탭에서 회원가입을 마쳐 주세요</h2>
        <p class="sg-sub">가입하거나 로그인한 뒤 이 탭으로 돌아오면 자동으로 다음 단계로 넘어가요.</p>
        <div class="sg-actions" style="flex-direction:column">
          <button type="button" class="sg-btn lg block" data-act="check">가입했어요 — 계속하기</button>
          <button type="button" class="sg-btn ghost block" data-act="again">회원가입 페이지 다시 열기</button>
          <button type="button" class="sg-btn ghost block" data-act="back">← 다른 방법으로</button>
        </div>`;
      const check = async () => {
        const st = await U.send('GET_STATE').catch(() => null);
        if (st && st.loggedIn) {
          document.removeEventListener('visibilitychange', onVisible);
          afterLogin({ displayName: st.user.displayName, hasTraits: !!st.db.profile.traits, isNew: !st.db.profile.traits });
          return true;
        }
        return false;
      };
      const onVisible = () => {
        if (!document.hidden && opened) check();
      };
      document.addEventListener('visibilitychange', onVisible);
      step.querySelector('[data-act="check"]').addEventListener('click', async () => {
        if (!(await check())) U.toast('아직 가입·로그인 전이에요. 새 탭의 회원가입 페이지에서 마쳐 주세요.', 3500);
      });
      step.querySelector('[data-act="again"]').addEventListener('click', () => U.send('OPEN_SIGNUP', {}).catch(() => {}));
      step.querySelector('[data-act="back"]').addEventListener('click', () => {
        document.removeEventListener('visibilitychange', onVisible);
        loginView();
      });
    }

    async function google(btn, opts) {
      const label = btn.innerHTML;
      busy(btn, true, '<span class="sg-loading">Google 계정 확인 중</span>');
      const r = await U.send('GOOGLE_SIGNIN', opts).catch((e) => ({ status: 'error', error: e.message }));
      busy(btn, false, label);
      if (r.status === 'confirm') return confirmView(r.email);
      if (r.status === 'no-account') return noAccountView(r.oauth);
      if (r.status !== 'ok') return U.toast(`Google 계정으로 시작하지 못했어요: ${r.error || '알 수 없는 오류'}`, 4000);
      afterLogin(r);
    }

    function confirmView(email) {
      mark(0);
      step.innerHTML = `
        <h2 class="sg-q" id="sg-ob-title">이 Google 계정으로 시작할까요?</h2>
        <div class="sg-account">${GOOGLE_ICON}<b>${T.esc(email || '크롬에 로그인된 Google 계정')}</b></div>
        <p class="sg-sub">크롬에 로그인된 계정이에요. 이 계정으로 가입하면 기록이 이 계정의 크롬 동기화 저장 공간에 백업돼요.</p>
        <div class="sg-actions" style="flex-direction:column">
          <button type="button" class="sg-btn lg block" data-act="ok">이 계정으로 시작</button>
          <button type="button" class="sg-btn ghost block" data-act="back">다른 방법으로</button>
        </div>`;
      const ok = step.querySelector('[data-act="ok"]');
      ok.addEventListener('click', () => google(ok, { confirm: true, useChrome: true }));
      step.querySelector('[data-act="back"]').addEventListener('click', loginView);
    }

    function noAccountView(oauth) {
      mark(0);
      step.innerHTML = `
        <h2 class="sg-q" id="sg-ob-title">크롬 자체에 Google 계정이 로그인되어 있지 않아요</h2>
        <p class="sg-sub">Gmail·유튜브 같은 웹사이트에 로그인되어 있어도, <b>크롬 브라우저</b>(오른쪽 위 프로필 사진)에 로그인되어 있어야 소비가드가 그 계정으로 가입할 수 있어요.</p>
        <ol class="sg-steps">
          <li>아래 <b>크롬 로그인 화면 열기</b>를 누르면 크롬 설정이 열려요 → <b>Chrome에 로그인</b>(또는 '동기화 사용')을 누르고 쓰던 Google 계정을 고르세요</li>
          <li>이 화면으로 돌아와 <b>다시 확인</b>을 누르세요</li>
        </ol>
        <p class="sg-sub">다른 컴퓨터에서도 기록을 이어 쓰려면 크롬 <b>동기화</b>까지 켜 두세요 (켜지 않으면 백업은 이 컴퓨터에만 남아요).</p>
        ${oauth ? '' : '<p class="sg-sub">크롬 로그인과 다른 계정을 쓰고 싶다면 설정 → 계정·백업 → 고급에서 Google 로그인 창을 켤 수 있어요.</p>'}
        <div class="sg-actions" style="flex-direction:column">
          <button type="button" class="sg-btn lg block" data-act="signin">크롬 로그인 화면 열기${I('external', { size: 14 })}</button>
          <button type="button" class="sg-btn ghost block" data-act="retry">다시 확인</button>
          <button type="button" class="sg-btn ghost block" data-act="local">Google 없이 이 컴퓨터에서만 쓰기</button>
        </div>`;
      step.querySelector('[data-act="signin"]').addEventListener('click', () => U.send('OPEN_SIGNIN').catch(() => {}));
      const retry = step.querySelector('[data-act="retry"]');
      retry.addEventListener('click', () => google(retry, { useChrome: true }));
      step.querySelector('[data-act="local"]').addEventListener('click', localView);
    }

    function localView() {
      mark(0);
      step.innerHTML = `
        <h2 class="sg-q" id="sg-ob-title">이 컴퓨터에서만 쓰기</h2>
        <form class="sg-form">
          <label for="sg-ob-id">이름 또는 아이디 <span class="sg-sub">(아무거나 괜찮아요)</span></label>
          <input id="sg-ob-id" type="text" maxlength="30" placeholder="예) 홍길동" autocomplete="off">
          <button type="submit" class="sg-btn lg block">시작하기</button>
        </form>
        <p class="sg-sub" style="margin-top:10px">기록은 이 컴퓨터의 크롬 안에만 저장돼요. 나중에 메뉴에서 Google 계정을 연결하면 백업할 수 있어요.</p>
        <button type="button" class="sg-link" data-act="back">← Google 계정으로 시작하기</button>`;
      const input = step.querySelector('#sg-ob-id');
      step.querySelector('form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = step.querySelector('button[type="submit"]');
        busy(btn, true);
        try {
          const r = await U.send('LOGIN', { loginId: input.value });
          traitsView(r.displayName, true);
        } catch (err) {
          U.toast(`시작하지 못했어요: ${err.message}`);
          busy(btn, false);
        }
      });
      step.querySelector('[data-act="back"]').addEventListener('click', loginView);
      setTimeout(() => input.focus(), 60);
    }

    function afterLogin(r) {
      if (r.isNew || !r.hasTraits) return traitsView(r.displayName, true);
      // 백업에서 돌아온 사용자: 특징·예산이 이미 있으므로 바로 끝
      const note = r.restored ? `백업해 둔 기록을 불러왔어요 (구매 기록 ${r.restored.purchases}건 추가).` : '다시 오신 걸 환영해요. 기록을 그대로 이어서 써요.';
      doneView(note, r.displayName);
    }

    // ---------------------------------------------------------------- 2. 나의 특징
    function chipGroup(name, list, { multi = false, selected = [] } = {}) {
      return `<div class="sg-chips" data-group="${name}" data-multi="${multi ? 1 : 0}">${list.map((x) => {
        const id = typeof x === 'string' ? x : x.id;
        const label = typeof x === 'string' ? x : x.label;
        return `<button type="button" class="sg-chip ${selected.includes(id) ? 'on' : ''}" data-v="${T.esc(id)}" aria-pressed="${selected.includes(id)}">${T.esc(label)}</button>`;
      }).join('')}</div>`;
    }

    async function traitsView(initialName, onboarding) {
      let name = initialName;
      mark(1);
      const st = await U.send('GET_STATE').catch(() => null);
      const prof = (st && st.db && st.db.profile) || {};
      const t = prof.traits || PF.emptyTraits();
      let aiProfile = prof.aiProfile || null;
      step.innerHTML = `
        <h2 class="sg-q" id="sg-ob-title">나에 대해 알려 주세요</h2>
        <p class="sg-sub">자유롭게 쓰면 AI가 읽고 나의 소비 성향 프로필을 만들어요. 아래 항목을 직접 골라도 돼요. 모두 선택이고, 설정에서 언제든 바꿀 수 있어요.</p>
        <div class="sg-traits">
          <h3>나에 대해 자유롭게 써 주세요 <span class="sg-sub">(나이, 하는 일, 자주 사는 것, 언제 사게 되는지, 모으는 돈)</span></h3>
          <textarea class="sg-input sg-intro" id="sg-intro" rows="4" maxlength="1200" placeholder="${T.esc(INTRO_EXAMPLE)}">${T.esc(prof.intro || '')}</textarea>
          <button type="button" class="sg-btn block" data-act="ai-profile">${I('sparkle')}AI로 내 프로필 만들기</button>
          <div class="sg-ai-profile" aria-live="polite">${aiProfile ? profileCard(aiProfile) : ''}</div>
          <h3>불러 드릴 이름</h3>
          <input class="sg-input" id="sg-display-name" type="text" maxlength="20" value="${T.esc(prof.displayName || name || '')}" placeholder="예) 홍길동">
          <h3>나이대</h3>${chipGroup('age', PF.AGES, { selected: [t.age] })}
          <h3>하는 일</h3>${chipGroup('job', PF.JOBS, { selected: [t.job] })}
          <h3>나의 쇼핑 습관</h3>${chipGroup('habit', PF.HABITS, { selected: [t.habit] })}
          <h3>자꾸 사게 되는 것 <span class="sg-sub">(여러 개)</span></h3>${chipGroup('weakGroups', PF.WEAK_GROUPS, { multi: true, selected: t.weakGroups })}
          <h3>지갑이 쉽게 열리는 때 <span class="sg-sub">(여러 개)</span></h3>${chipGroup('weakMoments', PF.WEAK_MOMENTS, { multi: true, selected: t.weakMoments })}
          <h3>끌리는 광고·혜택 <span class="sg-sub">(여러 개)</span></h3>${chipGroup('weakTriggers', PF.WEAK_TRIGGERS, { multi: true, selected: t.weakTriggers })}
          <h3>지금 모으는 돈 <span class="sg-sub">(있으면)</span></h3>
          <div class="sg-row">
            <input class="sg-input" id="sg-goal-name" type="text" maxlength="20" placeholder="예) 여행" value="${T.esc((prof.goal && prof.goal.name) || '')}">
            <div class="sg-money"><input id="sg-goal-amount" type="number" min="10000" step="10000" inputmode="numeric" placeholder="2000000" value="${(prof.goal && prof.goal.amount) || ''}"><span>원</span></div>
          </div>
          <h3>월급·용돈 받는 날 <span class="sg-sub">(있으면)</span></h3>
          <div class="sg-row"><span class="sg-sub">매달</span><input class="sg-input sg-day" id="sg-payday" type="number" min="1" max="31" inputmode="numeric" placeholder="25" value="${prof.payday || ''}"><span class="sg-sub">일</span></div>
        </div>
        <div class="sg-actions">
          <button type="button" class="sg-btn ghost grow" data-act="skip">${onboarding ? '건너뛰기' : '취소'}</button>
          <button type="button" class="sg-btn grow" data-act="save">${onboarding ? '저장하고 다음' : '저장'}</button>
        </div>`;
      step.querySelectorAll('.sg-chips[data-group]').forEach((g) => g.addEventListener('click', (e) => {
        const chip = e.target.closest('.sg-chip');
        if (!chip) return;
        const multi = g.dataset.multi === '1';
        if (!multi) g.querySelectorAll('.sg-chip').forEach((c) => { if (c !== chip) { c.classList.remove('on'); c.setAttribute('aria-pressed', 'false'); } });
        chip.classList.toggle('on');
        chip.setAttribute('aria-pressed', String(chip.classList.contains('on')));
      }));
      const picked = (group) => [...step.querySelectorAll(`[data-group="${group}"] .sg-chip.on`)].map((c) => c.dataset.v);
      // AI가 읽은 결과를 칩·입력칸에 채워 넣음 (사용자가 바로 고칠 수 있게)
      const apply = (r) => {
        const set = (group, values) => step.querySelectorAll(`[data-group="${group}"] .sg-chip`).forEach((c) => {
          const on = values.includes(c.dataset.v);
          c.classList.toggle('on', on);
          c.setAttribute('aria-pressed', String(on));
        });
        const t = r.traits || {};
        set('age', [t.age].filter(Boolean));
        set('job', [t.job].filter(Boolean));
        set('habit', [t.habit].filter(Boolean));
        set('weakGroups', t.weakGroups || []);
        set('weakMoments', t.weakMoments || []);
        set('weakTriggers', t.weakTriggers || []);
        if (r.goal) {
          step.querySelector('#sg-goal-name').value = r.goal.name;
          step.querySelector('#sg-goal-amount').value = r.goal.amount;
        }
        if (r.payday) step.querySelector('#sg-payday').value = r.payday;
      };
      const aiBtn = step.querySelector('[data-act="ai-profile"]');
      aiBtn.addEventListener('click', async () => {
        const text = step.querySelector('#sg-intro').value.trim();
        const box = step.querySelector('.sg-ai-profile');
        if (text.length < 5) {
          box.innerHTML = '<p class="sg-sub">나에 대해 한두 문장이라도 써 주세요.</p>';
          return step.querySelector('#sg-intro').focus();
        }
        const label = aiBtn.innerHTML;
        busy(aiBtn, true, '<span class="sg-loading">AI가 읽는 중</span>');
        box.innerHTML = '<p class="sg-sub">내 컴퓨터 AI는 20~40초쯤 걸려요. AI를 쓸 수 없으면 바로 기본 분석으로 만들어요.</p>';
        const r = await U.send('PROFILE_FROM_TEXT', { text }).catch((e) => ({ ok: false, error: e.message }));
        busy(aiBtn, false, label);
        if (!r || !r.ok) {
          box.innerHTML = `<p class="sg-sub">프로필을 만들지 못했어요: ${T.esc((r && r.error) || '알 수 없는 오류')}</p>`;
          return;
        }
        apply(r);
        aiProfile = { summary: r.summary, advice: r.advice || [], source: r.source, model: r.model };
        box.innerHTML = profileCard(aiProfile);
        const top = step.querySelector('[data-group="age"]');
        if (top) top.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      });
      const next = () => (onboarding ? budgetView(name) : close(true));
      step.querySelector('[data-act="skip"]').addEventListener('click', next);
      step.querySelector('[data-act="save"]').addEventListener('click', async (e) => {
        busy(e.target, true);
        const traits = {
          age: picked('age')[0] || null, job: picked('job')[0] || null, habit: picked('habit')[0] || null,
          weakGroups: picked('weakGroups'), weakMoments: picked('weakMoments'), weakTriggers: picked('weakTriggers'),
        };
        const goal = { name: step.querySelector('#sg-goal-name').value, amount: step.querySelector('#sg-goal-amount').value };
        const payday = step.querySelector('#sg-payday').value;
        const displayName = step.querySelector('#sg-display-name').value.trim();
        const intro = step.querySelector('#sg-intro').value.trim();
        await U.send('SET_PROFILE', { traits, goal, payday, displayName: displayName || undefined, intro, aiProfile: aiProfile || undefined }).catch(() => {});
        if (displayName) name = displayName;
        next();
      });
    }

    /** AI가 만든 프로필 카드 */
    function profileCard(a) {
      return `<div class="sg-profile-card"><div class="h">AI가 만든 내 프로필 <span class="sg-sub">${T.esc(SOURCE_LABEL[a.source] || '')}${a.model ? ` · ${T.esc(a.model)}` : ''}</span></div>
        <p>${T.esc(a.summary || '')}</p>
        ${(a.advice || []).length ? `<ul>${a.advice.map((x) => `<li>${T.esc(x)}</li>`).join('')}</ul>` : ''}
        <p class="sg-sub">아래 항목에 AI가 고른 값을 채웠어요. 틀린 건 눌러서 고친 뒤 저장해 주세요.</p></div>`;
    }

    // ---------------------------------------------------------------- 3. 예산
    function budgetView(name) {
      mark(2);
      step.innerHTML = `
        <h2 class="sg-q" id="sg-ob-title">${name ? `${T.esc(name)}님, ` : ''}한 달 쇼핑 예산은 얼마인가요?</h2>
        <p class="sg-sub">결제할 때 예산을 넘는지 함께 확인해 드려요. 언제든 바꿀 수 있어요.</p>
        <div class="sg-chips" style="margin:14px 0 4px">${BUDGETS.map((v) => `<button type="button" class="sg-chip" data-v="${v}">${manwon(v)}</button>`).join('')}</div>
        <form class="sg-form">
          <label for="sg-ob-budget">직접 입력</label>
          <div class="sg-money"><input id="sg-ob-budget" type="number" min="10000" step="10000" inputmode="numeric" placeholder="500000"><span>원</span></div>
          <button type="submit" class="sg-btn lg block">이 금액으로 정하기</button>
          <button type="button" class="sg-btn ghost lg block" data-act="skip">예산 없이 쓸게요</button>
        </form>`;
      const input = step.querySelector('#sg-ob-budget');
      step.querySelectorAll('.sg-chip').forEach((c) => c.addEventListener('click', () => {
        input.value = c.dataset.v;
        step.querySelectorAll('.sg-chip').forEach((x) => x.classList.toggle('on', x === c));
      }));
      step.querySelector('form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const v = Number(input.value);
        if (!v) {
          U.toast('금액을 고르거나 입력해 주세요');
          return input.focus();
        }
        await U.send('SET_BUDGET', { budget: v }).catch(() => {});
        historyView();
      });
      step.querySelector('[data-act="skip"]').addEventListener('click', async () => {
        await U.send('SET_SETTINGS', { settings: { budgetSkipped: true } }).catch(() => {});
        historyView();
      });
    }

    // ---------------------------------------------------------------- 4. 구매 기록
    function historyView() {
      mark(3);
      step.innerHTML = `
        <h2 class="sg-q" id="sg-ob-title">지난 구매 기록이 있으면 훨씬 정확해져요</h2>
        <p class="sg-sub">평소에 무엇을, 얼마 정도에 사는지 알아야 "평소와 다른 충동구매"를 구분할 수 있어요.
          주문내역 화면을 열면 소비가드가 주문을 찾아서, 확인을 받은 뒤 저장해요.</p>
        <div class="sg-actions" style="flex-direction:column">
          ${ORDER_PAGES.map((p, i) => `<button type="button" class="sg-btn ghost block" data-open="${i}">${T.esc(p.label)}${I('external', { size: 14 })}</button>`).join('')}
          <button type="button" class="sg-btn ghost block" data-act="demo">예시 구매 기록으로 체험하기</button>
          <button type="button" class="sg-btn block" data-act="next">나중에 할게요</button>
        </div>`;
      step.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => {
        U.send('OPEN_URL', { url: ORDER_PAGES[Number(b.dataset.open)].url }).catch(() => {});
        doneView('주문내역 화면이 새 탭으로 열렸어요. 로그인 후 화면 오른쪽의 "구매 기록 가져오기"를 눌러 주세요.');
      }));
      step.querySelector('[data-act="demo"]').addEventListener('click', async () => {
        const r = await U.send('LOAD_DEMO_ORDERS').catch(() => null);
        doneView(r ? `예시 구매 기록 ${r.added}건을 넣었어요. 설정에서 언제든 지울 수 있어요.` : '예시 기록을 불러오지 못했어요.');
      });
      step.querySelector('[data-act="next"]').addEventListener('click', () => doneView(''));
    }

    // ---------------------------------------------------------------- 5. 준비 완료
    function doneView(note, name) {
      mark(4);
      step.innerHTML = `
        <div class="sg-hero-ic good">${I('check', { size: 28 })}</div>
        <h2 class="sg-q sg-center" id="sg-ob-title">${name ? `${T.esc(name)}님, ` : ''}준비 완료! 이제 평소처럼 쇼핑하세요</h2>
        ${note ? `<p class="sg-sub sg-center">${T.esc(note)}</p>` : ''}
        <div class="sg-legend">
          <div><span class="sg-pill safe">안심 0~39</span> 그대로 결제할 수 있어요</div>
          <div><span class="sg-pill caution">주의 40~69</span> 이유를 보여 드리고, 결제는 막지 않아요</div>
          <div><span class="sg-pill danger">위험 70~100</span> 결제를 잠시 멈추고 사용 목적을 여쭤봐요</div>
        </div>
        <p class="sg-sub">상품 화면 옆 <b>소비가드 탭</b>에서 리뷰 단점·다른 쇼핑몰 가격을, <b>소비가드</b> 버튼에서 예산·아낀 돈·계정을 볼 수 있어요. 산 물건은 며칠 뒤 "잘 쓰고 있나요?"를 여쭤보고, 답에 맞춰 위험도가 나에게 맞게 바뀌어요.</p>
        <div class="sg-actions"><button type="button" class="sg-btn lg block">쇼핑 시작하기</button></div>`;
      step.querySelector('button').addEventListener('click', () => close(true));
    }

    if (startAt === 'traits') traitsView('', false);
    else if (startAt === 'budget') budgetView('');
    else if (startAt === 'history') historyView();
    else loginView();
  }

  return { open };
})();
