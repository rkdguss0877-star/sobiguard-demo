// 소비가드 설정 화면
const T = globalThis.SGText;
const E = globalThis.SGEngine;
const PF = globalThis.SGProfile;
const $ = (id) => document.getElementById(id);
const esc = T.esc;
const SIGNAL_LABEL = { search: '미리 알아봤는지', history: '평소 구매 습관', duplicate: '비슷한 물건 중복', restock: '재구매 시기', speed: '결제 속도', marketing: '서두르게 만드는 요소', budget: '이번 달 예산', time: '결제 시간대', streak: '연속 결제', reviews: '리뷰 평가', traits: '나의 약한 부분', regret: '이 종류를 산 뒤 후회', goal: '모으는 돈', price: '가격 판단' };
const RATING_TEXT = { good: '잘 쓰고 있어요', meh: '그저 그래요', regret: '괜히 샀어요', unused: '아직 안 써 봤어요' };
const C = globalThis.SGCharts;
const AI_SOURCE = { local: '내 컴퓨터 AI', claude: 'Claude', rules: '기본 분석(AI 없이)' };
// 결제를 진행한 결과 (구매율 계산용)
const BOUGHT = new Set(['safe', 'released', 'caution-accepted', 'after-hold']);
let pendingAiProfile = null;

async function send(type, payload = {}) {
  const res = await chrome.runtime.sendMessage({ type, ...payload });
  if (!res || !res.ok) throw new Error((res && res.error) || 'NO_RESPONSE');
  return res.data;
}

function toast(text) {
  const t = $('toast');
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, 2800);
}

const SOURCE_LABEL = { demo: '예시', sync: '예시', live: '모아마켓', site: '쇼핑몰 결제', manual: '직접 추가', 'import-coupang': '쿠팡 주문목록', 'import-naver': '네이버 구매내역', 'import-11st': '11번가 주문내역', 'import-moa': '모아마켓 주문내역' };
const OUTCOME_LABEL = { safe: ['안심 통과', 'ok'], released: ['답변 후 통과', 'ok'], 'caution-accepted': ['주의 확인 후 구매', ''], 'after-hold': ['보류 후 구매', ''], skipped: ['안 사기로 함', 'ok'], held: ['결제 보류', 'bad'], closed: ['결제 안 함', ''] };

let state = null;

async function refresh() {
  state = await send('GET_STATE');
  if (!state.loggedIn) {
    $('login-box').hidden = false;
    $('settings').hidden = true;
    $('who').textContent = '시작 전';
    return;
  }
  $('login-box').hidden = true;
  $('settings').hidden = false;
  const { db, user } = state;
  const google = state.account && state.account.provider === 'google';
  const emailAcct = state.account && state.account.provider === 'email';
  $('who').textContent = `${user.displayName}님${google || emailAcct ? ` (${state.account.email || 'Google'})` : ''} · 구매 기록 ${db.purchases.length}건 · 검색 기록 ${db.searchLogs.length}건`;

  // 계정·백업
  $('account-info').innerHTML = google
    ? `<img src="google.svg" alt="" width="20" height="20"><div><b>${esc(state.account.email || 'Google 계정')}</b><br><span class="muted">Google 계정으로 로그인했어요 · 기록이 이 계정에 백업돼요</span></div>`
    : emailAcct
      ? `<span class="big"><svg class="ic" width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="5.5" width="17" height="13" rx="2.2"/><path d="m4.2 7.3 7.8 5.9 7.8-5.9"/></svg></span><div><b>${esc(state.account.email)}</b><br><span class="muted">이메일 계정 (${esc(user.displayName)}) · 크롬 동기화가 켜져 있으면 기록이 백업돼요</span></div>`
      : `<span class="big"><svg class="ic" width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="4.5" width="17" height="11.5" rx="2"/><path d="M8.5 20h7M12 16v4"/></svg></span><div><b>${esc(user.displayName)}</b><br><span class="muted">이 컴퓨터 전용 계정이에요 · 크롬을 지우거나 다른 컴퓨터에서는 기록을 볼 수 없어요</span></div>`;
  $('link-box').hidden = google;
  $('backup-box').hidden = !google && !emailAcct;
  if (google || emailAcct) refreshBackup();
  $('oauth-redirect').textContent = (state.oauth && state.oauth.redirect) || '';
  $('oauth-id').value = (state.oauth && state.oauth.clientId) || '';

  // 나의 특징
  renderTraits(db.profile);

  // 그래프
  renderStats(db);

  // 내 위험도 공식
  renderFormula(db);

  // 기본
  $('budget').value = db.budget || '';
  $('hold').value = db.settings.holdMinutes || 3;
  $('auto-open').checked = db.settings.panel.autoOpen !== false;
  document.querySelectorAll('[data-site]').forEach((c) => { c.checked = db.settings.sites[c.dataset.site] !== false; });

  // 구매 기록
  $('purchase-count').textContent = `${db.purchases.length}건`;
  const { byGroup } = E.buildBaseline(db.purchases);
  const groups = Object.values(byGroup).sort((a, b) => b.count - a.count);
  $('baseline').innerHTML = groups.length
    ? `<tr><th>그룹</th><th>산 횟수</th><th class="num">평소 1회 금액(중간값)</th></tr>${groups.map((g) => `<tr><td>${esc(g.group)}${g.familiar ? ' <span class="tag ok">자주</span>' : ''}</td><td>${g.count}회</td><td class="num">${T.won(g.pBase)}</td></tr>`).join('')}`
    : '<tr><td class="muted">아직 구매 기록이 없어요.</td></tr>';
  const recent = [...db.purchases].sort((a, b) => b.orderedAt - a.orderedAt).slice(0, 40);
  $('purchases').innerHTML = recent.length
    ? `<tr><th>날짜</th><th>상품</th><th>분류</th><th class="num">금액</th><th>출처</th><th></th></tr>${recent.map((o) => `<tr>
        <td>${new Date(o.orderedAt).toLocaleDateString('ko-KR')}</td><td>${esc(T.truncate(o.name, 40))}${o.qty > 1 ? ` × ${o.qty}` : ''}</td>
        <td>${esc(o.group || '')}</td><td class="num">${T.won(o.price * (o.qty || 1))}</td><td><span class="tag">${esc(SOURCE_LABEL[o.source] || o.source || '')}</span></td>
        <td><button class="del" data-del="${esc(o.orderId)}">삭제</button></td></tr>`).join('')}`
    : '';

  // AI
  const models = (state.ai && state.ai.models) || [];
  $('ai-model').innerHTML = models.map((m) => `<option value="${esc(m.id)}">${esc(m.label)}</option>`).join('');
  $('ai-model').value = db.settings.ai.model;
  $('ai-on').checked = !!db.settings.ai.enabled;
  $('ai-key-state').textContent = state.secrets.anthropic ? `(저장됨: ${state.secrets.anthropicMasked})` : '(없음)';
  // Gemini
  const g = db.settings.gemini || {};
  const gModels = (state.ai && state.ai.geminiModels) || [];
  $('gm-model').innerHTML = gModels.map((m) => `<option value="${esc(m.id)}">${esc(m.label)}</option>`).join('');
  $('gm-model').value = g.model || (gModels[0] && gModels[0].id) || '';
  $('gm-on').checked = !!g.enabled;
  $('gm-learn').checked = g.autoLearn !== false;
  $('gm-reviews').checked = g.autoReviews !== false;
  $('gm-price').checked = g.autoPrice !== false;
  $('gm-search').checked = g.search !== false;
  // 무료 등급 키(웹 검색 불가)면: 켜 둬도 검색은 건너뜀을 알려 줌 (실제 사용자: 체크돼 있는데 웹 가격 조사가 안 돼서 '안 된다'고 느꼈음)
  $('gm-search-note').textContent = state.ai && state.ai.geminiSearchBlocked ? ' — 지금 키는 무료 등급이라 검색은 건너뛰어요 (켜 둬도 괜찮아요 · 결제를 등록하면 저절로 써요)' : '';
  $('gm-cap').value = g.dailyCap || 80;
  $('gm-key-state').textContent = state.secrets.gemini ? `(저장됨: ${state.secrets.geminiMasked})` : '(없음)';
  renderAssistant(db);
  $('nv-on').checked = !!db.settings.naverApi.enabled;
  $('nv-state').textContent = state.secrets.naver ? `(저장됨: ${state.secrets.naverMasked})` : '(없음)';

  // 기록
  const logs = [...db.searchLogs].reverse().slice(0, 40);
  $('log-count').textContent = `${db.searchLogs.length}건`;
  $('search-logs').innerHTML = logs.length
    ? logs.map((l) => `<li><span>${l.type === 'research' || l.type === 'verify' ? '<span class="tag ok">알아봄</span>' : ''}${esc(l.keyword)}${l.site ? ` <span class="tag">${esc(l.site)}</span>` : ''}</span><span class="t">${new Date(l.ts).toLocaleString('ko-KR')}</span></li>`).join('')
    : '<li class="muted">아직 없어요</li>';
  const decs = [...db.decisions].reverse().slice(0, 30);
  $('dec-count').textContent = `${db.decisions.length}건`;
  $('decisions').innerHTML = decs.length
    ? decs.map((d) => {
      const [label, cls] = OUTCOME_LABEL[d.outcome] || [d.outcome, ''];
      return `<li><span><span class="tag ${cls}">${esc(label)}</span>${esc(T.truncate(d.name, 28))} · ${d.score}점</span><span class="t">${new Date(d.ts).toLocaleString('ko-KR')}</span></li>`;
    }).join('')
    : '<li class="muted">아직 없어요</li>';
  $('saved').textContent = `${T.won(db.savings.reduce((t, x) => t + x.amount, 0))} (${db.savings.length}번)`;
}

async function refreshBackup() {
  const b = await send('BACKUP_STATUS').catch(() => null);
  const meta = b && b.meta;
  $('backup-status').textContent = meta
    ? `마지막 백업: ${new Date(meta.ts).toLocaleString('ko-KR')} · 구매 기록 ${meta.purchases}건 · ${(meta.bytes / 1024).toFixed(1)}KB (한도 약 90KB)`
    : '아직 백업이 없어요. 기록이 바뀌면 자동으로 백업해요.';
}

function chips(group, list, selected, multi) {
  return `<div class="chips" data-group="${group}" data-multi="${multi ? 1 : 0}">${list.map((x) => {
    const id = typeof x === 'string' ? x : x.id;
    const label = typeof x === 'string' ? x : x.label;
    const on = selected.includes(id);
    return `<button type="button" class="chip ${on ? 'on' : ''}" data-v="${esc(id)}" aria-pressed="${on}">${esc(label)}</button>`;
  }).join('')}</div>`;
}

function renderTraits(profile) {
  const t = profile.traits || PF.emptyTraits();
  $('traits-form').innerHTML = `
    <h3>나이대</h3>${chips('age', PF.AGES, [t.age], false)}
    <h3>하는 일</h3>${chips('job', PF.JOBS, [t.job], false)}
    <h3>나의 쇼핑 습관</h3>${chips('habit', PF.HABITS, [t.habit], false)}
    <h3>자꾸 사게 되는 것</h3>${chips('weakGroups', PF.WEAK_GROUPS, t.weakGroups, true)}
    <h3>지갑이 쉽게 열리는 때</h3>${chips('weakMoments', PF.WEAK_MOMENTS, t.weakMoments, true)}
    <h3>끌리는 광고·혜택</h3>${chips('weakTriggers', PF.WEAK_TRIGGERS, t.weakTriggers, true)}`;
  $('display-name').value = profile.displayName || '';
  if (document.activeElement !== $('intro')) $('intro').value = profile.intro || '';
  pendingAiProfile = null;
  $('ai-profile-card').innerHTML = profile.aiProfile ? profileCard(profile.aiProfile) : '';
  $('goal-name').value = (profile.goal && profile.goal.name) || '';
  $('goal-amount').value = (profile.goal && profile.goal.amount) || '';
  $('payday').value = profile.payday || '';
}

function profileCard(a) {
  return `<div class="profile-card"><div class="h">AI가 만든 내 프로필 <span class="muted">${esc(AI_SOURCE[a.source] || '')}${a.model ? ` · ${esc(a.model)}` : ''}</span></div>
    <div>${esc(a.summary || '')}</div>
    ${(a.advice || []).length ? `<ul>${a.advice.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}</div>`;
}

// ------------------------------------------------------------------ 나의 쇼핑 그래프
function renderStats(db) {
  const now = Date.now();
  const DAY = T.DAY;
  // 월별 쓴 돈 (최근 6개월) + 예산 기준선
  const months = [];
  for (let i = 5; i >= 0; i -= 1) {
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    d.setDate(1);
    d.setMonth(d.getMonth() - i);
    months.push(d);
  }
  const spend = months.map((d) => {
    const next = new Date(d);
    next.setMonth(next.getMonth() + 1);
    const v = db.purchases.filter((o) => o.orderedAt >= d.getTime() && o.orderedAt < next.getTime()).reduce((t, o) => t + o.price * (o.qty || 1), 0);
    return { label: `${d.getMonth() + 1}월`, value: v, tip: `${d.getFullYear()}년 ${d.getMonth() + 1}월: ${T.won(v)}` };
  });
  $('chart-spend').innerHTML = spend.some((r) => r.value)
    ? C.columns(spend, { ref: db.budget ? { v: db.budget, label: `예산 ${T.shortWon(db.budget)}` } : null, label: '월별 쓴 돈' })
    : '<p class="chart-empty">아직 구매 기록이 없어요.</p>';

  // 주별 구매율 (최근 8주): 결제 버튼을 누른 뒤 실제로 산 비율
  const weekStart = (t) => {
    const d = new Date(t);
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return d.getTime();
  };
  const first = weekStart(now) - 7 * 7 * DAY;
  const weeks = [];
  for (let w = 0; w < 8; w += 1) {
    const a = first + w * 7 * DAY;
    const ds = db.decisions.filter((d) => d.ts >= a && d.ts < a + 7 * DAY);
    if (ds.length) weeks.push({ t: a, v: Math.round((ds.filter((d) => BOUGHT.has(d.outcome)).length / ds.length) * 100), n: ds.length });
  }
  $('chart-rate').innerHTML = weeks.length >= 2
    ? C.line({ points: weeks, fmt: 'pct', axis: 'pct', domain: [0, 100], width: 520, height: 170, label: '주별 구매율' })
    : `<p class="chart-empty">${weeks.length ? `이번 주 결제 시도 ${weeks[0].n}번 중 ${weeks[0].v}%를 실제로 샀어요. 2주 이상 쌓이면 추세를 그려요.` : '아직 결제 확인 기록이 없어요. 쇼핑몰에서 결제 버튼을 누르면 쌓여요.'}</p>`;

  // 분류별 쓴 돈 (최근 90일)
  const g = {};
  for (const o of db.purchases.filter((x) => x.orderedAt >= now - 90 * DAY)) g[o.group || '기타'] = (g[o.group || '기타'] || 0) + o.price * (o.qty || 1);
  const rows = Object.entries(g).sort((a, b) => b[1] - a[1]).slice(0, 7).map(([label, value]) => ({ label, value }));
  $('chart-groups').innerHTML = rows.length ? C.hbars(rows, { fmt: 'won', label: '분류별 쓴 돈' }) : '<p class="chart-empty">최근 90일 구매 기록이 없어요.</p>';

  // 숫자 카드
  const last30 = db.decisions.filter((d) => d.ts >= now - 30 * DAY);
  const bought = last30.filter((d) => BOUGHT.has(d.outcome)).length;
  const danger = last30.filter((d) => d.level === 'danger');
  const held = danger.filter((d) => !BOUGHT.has(d.outcome)).length;
  const spent = E.monthSpent(db.purchases, now);
  const saved = db.savings.reduce((t, x) => t + x.amount, 0);
  const tile = (k, v, d) => `<div class="tile"><div class="k">${esc(k)}</div><div class="v">${esc(v)}</div><div class="d">${esc(d)}</div></div>`;
  $('stat-tiles').innerHTML = [
    tile('이번 달 쓴 돈', T.won(spent), db.budget ? `예산의 ${Math.round((spent / db.budget) * 100)}%` : '예산 없음'),
    tile('구매율 (최근 30일)', last30.length ? `${Math.round((bought / last30.length) * 100)}%` : '—', last30.length ? `결제 시도 ${last30.length}번 중 ${bought}번 구매` : '결제 시도가 아직 없어요'),
    tile('위험 판정 후 참은 비율', danger.length ? `${Math.round((held / danger.length) * 100)}%` : '—', danger.length ? `위험 ${danger.length}번 중 ${held}번 참음` : '최근 30일 위험 판정 없음'),
    tile('참아서 아낀 돈', T.won(saved), `${db.savings.length}번`),
  ].join('');
  C.bind($('stats'));
}

// ------------------------------------------------------------------ 자체 AI
const LOCAL_STATUS = {
  ok: (s) => `<span class="ok">내 컴퓨터 AI 연결됨</span> · 모델 <b>${esc(s.model)}</b> (설치된 모델 ${(s.models || []).length}개)`,
  blocked: () => '<span class="warn">Ollama가 켜져 있지만 소비가드의 연결이 허용되지 않았어요.</span> 아래 "연결하는 방법" 2번을 해 주세요.',
  'no-model': () => '<span class="warn">Ollama는 켜져 있지만 받은 모델이 없어요.</span> 명령 창에서 <code>ollama pull qwen3.5:4b</code>',
  off: () => '내 컴퓨터 AI(Ollama)가 꺼져 있거나 설치되어 있지 않아요.',
};

async function renderAssistant(db, fresh = false) {
  const prefs = db.settings.assistant || { provider: 'auto', local: {} };
  $('as-provider').value = prefs.provider || 'auto';
  if (document.activeElement !== $('as-model')) $('as-model').value = (prefs.local && prefs.local.model) || '';
  $('ext-origin').textContent = `chrome-extension://${chrome.runtime.id}`;
  $('ai-status').innerHTML = '<span class="muted">확인 중…</span>';
  const st = await send('AI_STATUS', { fresh }).catch(() => null);
  if (!st) {
    $('ai-status').textContent = '상태를 확인하지 못했어요.';
    return;
  }
  const local = (LOCAL_STATUS[st.local.status] || LOCAL_STATUS.off)(st.local);
  const NAMES = { gemini: 'Gemini', local: '내 컴퓨터 AI', claude: 'Claude' };
  const active = NAMES[st.active] ? `${NAMES[st.active]} (${esc(st.model || '')})` : '기본 분석 (AI 없이)';
  const gem = st.gemini
    ? `켜짐 · ${esc(st.geminiModel || '')} · 웹 검색 ${st.geminiSearch ? '사용' : st.geminiSearchBlocked ? '<span class="warn">불가 (무료 등급 키)</span>' : '끔'}`
    : '꺼짐';
  $('ai-status').innerHTML = `<div>Gemini: ${gem}</div><div>${local}</div><div>Claude: ${st.claude ? '켜짐' : '꺼짐'}</div><div>지금 답하는 AI: <b>${active}</b></div>`;
  if (st.local.status === 'blocked') $('as-help').open = true;
}

function renderFormula(db) {
  const m = db.model;
  const keys = Object.keys(SIGNAL_LABEL);
  $('formula-summary').textContent = m && m.n
    ? `만족도 답변 ${m.n}건으로 배웠어요 (마지막: ${new Date(m.updatedAt).toLocaleDateString('ko-KR')}).`
    : '아직 배운 게 없어서 모든 가중치가 1이에요. 산 물건 만족도에 답하면 바뀌어요.';
  $('weights').innerHTML = `<tr><th>신호</th><th class="num">가중치</th><th>뜻</th></tr>${keys.map((k) => {
    const w = (m && m.w && m.w[k]) || 1;
    const note = w > 1.05 ? '나에게 더 중요한 신호로 배웠어요' : w < 0.95 ? '나에게는 덜 중요한 신호로 배웠어요' : '기본';
    return `<tr><td>${esc(SIGNAL_LABEL[k])}</td><td class="num"><b>×${w.toFixed(2)}</b></td><td class="muted">${note}</td></tr>`;
  }).join('')}`;
  const fb = [...(db.feedback || [])].reverse().slice(0, 30);
  const due = (db.checkins || []).filter((c) => !c.done);
  $('feedback-list').innerHTML = (fb.length || due.length)
    ? [
      ...due.map((c) => `<li><span><span class="tag">${c.dueAt <= Date.now() ? '물어볼 차례' : `${new Date(c.dueAt).toLocaleDateString('ko-KR')}에 물어봄`}</span>${esc(T.truncate(c.name, 34))}</span><span class="t">${c.stage}일 뒤 확인</span></li>`),
      ...fb.map((f) => `<li><span><span class="tag ${f.rating === 'regret' ? 'bad' : f.rating === 'good' ? 'ok' : ''}">${esc(RATING_TEXT[f.rating] || f.rating)}</span>${esc(T.truncate(f.name, 34))}</span><span class="t">${new Date(f.ts).toLocaleDateString('ko-KR')}</span></li>`),
    ].join('')
    : '<li class="muted">아직 없어요. 쇼핑몰에서 산 물건은 3일 뒤에 여쭤봐요.</li>';
}

/** Google 가입·연결: 크롬 계정이면 이메일을 보여 주고 한 번 확인 */
async function googleFlow(type, box, opts = {}) {
  const r = await send(type, opts).catch((e) => ({ status: 'error', error: e.message }));
  box.hidden = false;
  if (r.status === 'confirm') {
    box.innerHTML = `<p>이 Google 계정으로 ${type === 'LINK_GOOGLE' ? '연결' : '시작'}할까요?</p><p class="account-line"><img src="google.svg" alt="" width="18" height="18"> <b>${esc(r.email || '크롬에 로그인된 계정')}</b></p><button class="btn" data-ok>이 계정으로 ${type === 'LINK_GOOGLE' ? '연결' : '시작'}</button>`;
    box.querySelector('[data-ok]').addEventListener('click', () => googleFlow(type, box, { confirm: true, useChrome: true }));
    return;
  }
  if (r.status === 'no-account') {
    box.innerHTML = '<p>크롬 자체(오른쪽 위 프로필 사진)에 Google 계정이 로그인되어 있지 않아요. Gmail·유튜브에 로그인되어 있어도 크롬 브라우저에 로그인되어 있어야 해요. 아래 버튼으로 크롬 설정을 열어 <b>Chrome에 로그인</b>(또는 동기화 사용)을 누르고 계정을 고른 뒤, 다시 확인을 눌러 주세요. 다른 컴퓨터에서도 이어 쓰려면 동기화까지 켜 두세요. 다른 계정을 고르고 싶으면 "고급"에서 Google 로그인 창을 켤 수 있어요.</p><div class="row wrap-row"><button class="btn" data-signin>크롬 로그인 화면 열기</button><button class="btn ghost" data-retry>다시 확인</button></div>';
    box.querySelector('[data-signin]').addEventListener('click', () => chrome.tabs.create({ url: 'chrome://settings/people' }));
    box.querySelector('[data-retry]').addEventListener('click', () => googleFlow(type, box, { useChrome: true }));
    return;
  }
  if (r.status === 'ok') {
    box.hidden = true;
    toast(r.linked ? `${r.email} 계정으로 옮겼어요. 이제 이 계정에 백업돼요.` : r.restored ? `백업에서 구매 기록 ${r.restored.purchases}건을 불러왔어요.` : `${r.email || 'Google'} 계정으로 시작했어요.`);
    refresh();
    return;
  }
  box.innerHTML = `<p class="warn">${esc(r.error || '알 수 없는 오류')}</p>`;
}

// ------------------------------------------------------------------ 이벤트
$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  await send('LOGIN', { loginId: $('login-id').value });
  refresh();
});
$('google-start').addEventListener('click', () => googleFlow('GOOGLE_SIGNIN', $('google-confirm')));
$('link-google').addEventListener('click', () => googleFlow('LINK_GOOGLE', $('link-confirm')));

$('backup-now').addEventListener('click', async () => {
  const r = await send('BACKUP_NOW');
  toast(r.ok ? '백업했어요' : `백업하지 못했어요: ${r.error}`);
  refreshBackup();
});
$('backup-restore').addEventListener('click', async () => {
  const r = await send('RESTORE_BACKUP');
  toast(r.ok ? `백업에서 구매 기록 ${r.added.purchases}건, 만족도 답변 ${r.added.feedback}건을 더했어요` : r.error);
  refresh();
});
$('backup-delete').addEventListener('click', async () => {
  if (!confirm('Google 계정에 저장된 백업을 지울까요? (이 컴퓨터의 기록은 그대로 남아요)')) return;
  await send('DELETE_BACKUP');
  toast('백업을 지웠어요');
  refreshBackup();
});
$('oauth-save').addEventListener('click', async () => {
  const r = await send('OAUTH_SET', { clientId: $('oauth-id').value });
  toast(r.ok ? (r.clientId ? '저장했어요. 이제 Google 로그인 창으로 계정을 골라요.' : '지웠어요. 크롬에 로그인된 계정을 써요.') : r.error);
});
$('logout2').addEventListener('click', async () => {
  await send('LOGOUT');
  refresh();
});

$('traits-form').addEventListener('click', (e) => {
  const chip = e.target.closest('.chip');
  if (!chip) return;
  const group = chip.closest('[data-group]');
  if (group.dataset.multi !== '1') group.querySelectorAll('.chip').forEach((c) => { if (c !== chip) { c.classList.remove('on'); c.setAttribute('aria-pressed', 'false'); } });
  chip.classList.toggle('on');
  chip.setAttribute('aria-pressed', String(chip.classList.contains('on')));
});
$('save-traits').addEventListener('click', async () => {
  const picked = (g) => [...document.querySelectorAll(`#traits-form [data-group="${g}"] .chip.on`)].map((c) => c.dataset.v);
  await send('SET_PROFILE', {
    traits: { age: picked('age')[0] || null, job: picked('job')[0] || null, habit: picked('habit')[0] || null, weakGroups: picked('weakGroups'), weakMoments: picked('weakMoments'), weakTriggers: picked('weakTriggers') },
    goal: { name: $('goal-name').value, amount: $('goal-amount').value },
    payday: $('payday').value,
    displayName: $('display-name').value.trim() || undefined,
    intro: $('intro').value.trim(),
    aiProfile: pendingAiProfile || undefined,
  });
  toast('나의 특징을 저장했어요. 열려 있는 쇼핑몰 화면은 새로고침하면 반영돼요.');
  refresh();
});
$('ai-profile').addEventListener('click', async () => {
  const text = $('intro').value.trim();
  if (text.length < 5) {
    toast('나에 대해 한두 문장이라도 써 주세요');
    return $('intro').focus();
  }
  const btn = $('ai-profile');
  btn.disabled = true;
  $('ai-profile-state').textContent = 'AI가 읽는 중… (내 컴퓨터 AI는 20~40초)';
  const r = await send('PROFILE_FROM_TEXT', { text }).catch((e) => ({ ok: false, error: e.message }));
  btn.disabled = false;
  if (!r.ok) {
    $('ai-profile-state').textContent = `만들지 못했어요: ${r.error}`;
    return;
  }
  $('ai-profile-state').textContent = `${AI_SOURCE[r.source] || ''}${r.ms ? `로 ${Math.round(r.ms / 1000)}초 만에` : '으로'}만들었어요. 아래 항목을 확인하고 저장해 주세요.`;
  const set = (group, values) => document.querySelectorAll(`#traits-form [data-group="${group}"] .chip`).forEach((c) => {
    const on = values.includes(c.dataset.v);
    c.classList.toggle('on', on);
    c.setAttribute('aria-pressed', String(on));
  });
  const t = r.traits;
  set('age', [t.age].filter(Boolean));
  set('job', [t.job].filter(Boolean));
  set('habit', [t.habit].filter(Boolean));
  set('weakGroups', t.weakGroups);
  set('weakMoments', t.weakMoments);
  set('weakTriggers', t.weakTriggers);
  if (r.goal) {
    $('goal-name').value = r.goal.name;
    $('goal-amount').value = r.goal.amount;
  }
  if (r.payday) $('payday').value = r.payday;
  pendingAiProfile = { summary: r.summary, advice: r.advice || [], source: r.source, model: r.model };
  $('ai-profile-card').innerHTML = profileCard(pendingAiProfile);
});

$('as-save').addEventListener('click', async () => {
  await send('SET_SETTINGS', { settings: { assistant: { provider: $('as-provider').value, local: { model: $('as-model').value.trim() || 'qwen3.5:4b' } } } });
  toast('자체 AI 설정을 저장했어요');
  refresh();
});
$('as-check').addEventListener('click', () => state && state.db && renderAssistant(state.db, true));
$('as-try').addEventListener('click', async () => {
  const box = $('as-try-result');
  box.hidden = false;
  box.innerHTML = '<span class="muted">시험 질문을 보내는 중… (내 컴퓨터 AI는 20~40초)</span>';
  const ctx = {
    product: { key: 'test:headphone', name: '테스트 노이즈캔슬링 블루투스 헤드폰', price: 89000, listPrice: 129000, rating: 4.5, reviewCount: 1200, category: '헤드폰', mall: '시험' },
    specs: [{ label: '배터리', value: '최대 40시간' }, { label: '무게', value: '250g' }],
    reviews: { summary: "구매자들이 자주 말한 아쉬운 점: '무게·착용감'", concerns: [{ label: '무게·착용감', detail: '낮은 별점 리뷰 8개 중 3개' }] },
  };
  const t0 = Date.now();
  const r = await send('ASK_PRODUCT', { question: '배터리 오래 가요?', ctx }).catch((e) => ({ answer: `오류: ${e.message}` }));
  box.innerHTML = `<b>질문:</b> 배터리 오래 가요?<br><b>답 (${esc(AI_SOURCE[r.source] || '?')}${r.model ? ` · ${esc(r.model)}` : ''}, ${Math.round((Date.now() - t0) / 1000)}초):</b> ${esc(r.answer || '')}`;
});

$('reset-model').addEventListener('click', async () => {
  if (!confirm('만족도 답변으로 배운 가중치를 모두 1로 되돌릴까요? (답변 기록은 남아요)')) return;
  await send('RESET_MODEL');
  refresh();
});
$('import-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const r = await send('IMPORT_DATA', { data: JSON.parse(await file.text()) });
    toast(`파일에서 구매 기록 ${r.purchases}건을 더했어요`);
  } catch (err) {
    toast(`불러오지 못했어요: ${err.message}`);
  }
  e.target.value = '';
  refresh();
});

$('save-basic').addEventListener('click', async () => {
  const sites = {};
  document.querySelectorAll('[data-site]').forEach((c) => { sites[c.dataset.site] = c.checked; });
  await send('SET_BUDGET', { budget: Number($('budget').value) || null });
  await send('SET_SETTINGS', { settings: { holdMinutes: Math.max(1, Number($('hold').value) || 3), sites, panel: { autoOpen: $('auto-open').checked } } });
  toast('저장했어요. 열려 있는 쇼핑몰 화면은 새로고침하면 반영돼요.');
  refresh();
});

$('add-date').value = new Date().toLocaleDateString('sv-SE'); // 이 컴퓨터 날짜 기준 YYYY-MM-DD
$('add-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const order = { name: $('add-name').value.trim(), price: Number($('add-price').value), qty: Number($('add-qty').value) || 1, orderedAt: ($('add-date').valueAsDate || new Date()).getTime() + 12 * 3600 * 1000 };
  if (!order.name || !order.price) return toast('상품명과 가격을 입력해 주세요');
  const r = await send('IMPORT_ORDERS', { orders: [order], source: 'manual' });
  toast(r.added ? '구매 기록에 추가했어요' : '이미 같은 기록이 있어요');
  $('add-name').value = '';
  $('add-price').value = '';
  refresh();
});

$('purchases').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-del]');
  if (!b) return;
  await send('DELETE_PURCHASE', { orderId: b.dataset.del });
  refresh();
});

$('demo-load').addEventListener('click', async () => {
  const r = await send('LOAD_DEMO_ORDERS');
  toast(r.added ? `예시 기록 ${r.added}건을 넣었어요` : '이미 예시 기록이 있어요');
  refresh();
});
$('demo-clear').addEventListener('click', async () => {
  await send('CLEAR_PURCHASES', { source: 'demo' });
  await send('CLEAR_PURCHASES', { source: 'sync' });
  toast('예시 기록을 지웠어요');
  refresh();
});

// ------------------------------------------------------------------ Gemini 키 바로 받기
//  ① '무료 키 받기' → (처음 한 번) 크롬의 '복사한 내용 읽기' 허락 → Google AI Studio의 API 키 화면을 새 탭으로
//  ② 사용자가 AI Studio에서 키 옆 📋(API 키 복사)를 누르고 이 탭으로 돌아오면, 클립보드에서 키를 받아 저장·켜기·연결 확인
//  ③ 저절로 안 되면 키 칸(또는 이 화면 어디서나)에 Ctrl+V → 같은 처리
//  키 모양이 아닌 클립보드 내용은 쓰지 않고 어디에도 보내지 않음. 클립보드에서 받은 키는 받은 뒤 클립보드에서 지움
const AISTUDIO_KEYS = 'https://aistudio.google.com/api-keys';
/** 고른 모델이 붐벼서 다른 모델이 대신 답했으면 한 줄 알림 (글자만, 넣는 곳에서 esc) */
const fallbackNote = (r) => (r && r.fallbackFrom
  ? r.fallbackWhy === 'tier'
    ? ` · 고른 모델(${r.fallbackFrom})은 무료 등급 키로 쓸 수 없어서 다른 모델이 대신 답했어요 (위에서 무료 등급 가능한 모델을 고르면 돼요)`
    : r.fallbackWhy === 'daily'
      ? ` · 고른 모델(${r.fallbackFrom})의 오늘 무료 사용량을 다 써서 다른 모델이 대신 답했어요 (내일 다시 고른 모델로 돌아가요)`
      : ` · 지금 고른 모델(${r.fallbackFrom})이 ${r.fallbackWhy === 'quota' ? '사용량 한도에 걸려서' : r.fallbackWhy === 'model' ? '없어져서' : r.fallbackWhy === 'timeout' ? '답이 너무 늦어서' : '붐벼서'} 다른 모델이 대신 답했어요 (붐비지 않으면 고른 모델로 돌아가요)`
  : '');
// Gemini API 키 모양: AIza + 35자 (Google API 키) · AQ. 로 시작하는 새 인증 키
const KEY_EXACT = /^(AIza[0-9A-Za-z_-]{35}|AQ\.[A-Za-z0-9_-]{20,200})$/;
const KEY_IN_TEXT = /(?:^|[\s"'`:=])(AIza[0-9A-Za-z_-]{35}|AQ\.[A-Za-z0-9_-]{20,200})(?=$|[\s"'`,;])/;
let awaitingKeyUntil = 0;
let gmAutoBusy = false;

function keyFrom(text) {
  const t = String(text || '').trim();
  if (KEY_EXACT.test(t)) return t;
  const m = t.match(KEY_IN_TEXT);
  return m ? m[1] : null;
}

async function geminiAutoConnect(key, { fromClipboard = false } = {}) {
  if (gmAutoBusy || !key) return;
  gmAutoBusy = true;
  awaitingKeyUntil = 0;
  const box = $('gm-auto');
  box.hidden = false;
  box.textContent = '키를 받았어요. 저장하고 Gemini 연결을 확인하는 중… (웹 검색까지 확인하느라 10초쯤 걸려요)';
  try {
    await send('SECRETS_SET', { secrets: { geminiKey: key } });
    $('gm-key').value = '';
    // 클립보드에 남은 키 지우기 (다른 곳에 실수로 붙여넣지 않게)
    if (fromClipboard) navigator.clipboard.writeText('').catch(() => {});
    await send('SET_SETTINGS', { settings: { gemini: { enabled: true, model: $('gm-model').value || undefined } } });
    const r = await send('GEMINI_TEST', {});
    if (r.ok) {
      box.innerHTML = `<span class="ok"><svg class="ic" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.8"/><path d="m8.2 12.3 2.6 2.6 5-5.2"/></svg> <b>Gemini 연결 완료</b></span> (${esc(r.model)}) · 웹 검색: ${r.search === true ? '사용 가능' : r.search === false ? '안 됨 — 무료 등급 키예요. 나머지 기능은 모두 돼요 (결제를 등록하면 매달 5,000번 무료 검색)' : '확인 못 함'}${esc(fallbackNote(r))}<br>이제 쇼핑몰에서 상품을 열면 Gemini가 상세페이지·리뷰·가격을 읽고 정리해요. 이미 열어 둔 상품 화면은 새로 고침해 주세요.`;
    } else if (r.kind === 'auth') {
      // 틀린 키로 계속 요청하지 않게 꺼 둠
      await send('SET_SETTINGS', { settings: { gemini: { enabled: false } } });
      box.innerHTML = `<span class="warn">${esc(r.error || '연결하지 못했어요.')}</span><br>AI Studio에서 키를 다시 복사해 주세요.`;
    } else {
      // 붐빔·한도·인터넷 문제: 키는 맞을 수 있으니 켜 둔 채로 (쇼핑몰에서는 Gemini가 안 되면 다른 AI·기본 분석으로 답함)
      box.innerHTML = `<b>키는 저장했어요.</b> 다만 지금은 연결을 확인하지 못했어요 — ${esc(r.error || '')}<br>잠시 뒤 아래 <b>연결 확인</b>을 눌러 주세요. 그동안 쇼핑몰에서는 다른 AI나 기본 분석이 답해요.`;
    }
  } catch (e) {
    box.textContent = e.message;
  } finally {
    gmAutoBusy = false;
    refresh();
  }
}

/** 키 받기를 누른 뒤(15분 안) 이 화면으로 돌아오면 클립보드에서 키를 받음 */
let clipReading = false;
async function tryClipboard() {
  if (!awaitingKeyUntil || Date.now() > awaitingKeyUntil || clipReading || gmAutoBusy) return;
  clipReading = true;
  let text = '';
  try {
    // 화면이 앞에 나와 있지 않거나 허락하지 않았으면 읽기가 실패함 → 다음에 다시 (또는 Ctrl+V)
    text = await navigator.clipboard.readText();
  } catch {
    text = '';
  } finally {
    clipReading = false;
  }
  const key = keyFrom(text);
  if (key) geminiAutoConnect(key, { fromClipboard: true });
}

// 돌아왔다는 신호(포커스·탭 전환)를 놓칠 수 있어서, 기다리는 동안에는 이 화면이 앞에 있을 때 1.5초마다 한 번 확인
let clipWatch = null;
function watchClipboard() {
  clearInterval(clipWatch);
  clipWatch = setInterval(() => {
    if (!awaitingKeyUntil || Date.now() > awaitingKeyUntil) {
      clearInterval(clipWatch);
      return;
    }
    if (document.visibilityState === 'visible' && document.hasFocus()) tryClipboard();
  }, 1500);
}

$('gm-get').addEventListener('click', async () => {
  // 크롬 허락 창은 사용자가 버튼을 누른 그 순간에만 띄울 수 있음
  let granted = false;
  try {
    granted = await chrome.permissions.request({ permissions: ['clipboardRead'] });
  } catch {
    granted = false;
  }
  awaitingKeyUntil = Date.now() + 15 * 60 * 1000;
  const url = (await chrome.storage.local.get('devAiStudioURL')).devAiStudioURL || AISTUDIO_KEYS; // 테스트에서만 다른 주소
  await chrome.tabs.create({ url });
  if (granted) watchClipboard();
  const box = $('gm-auto');
  box.hidden = false;
  box.innerHTML = granted
    ? '새 탭의 AI Studio에서 키 옆 <b>복사 아이콘(API 키 복사)</b>을 누르고 <b>이 탭으로 돌아오세요</b>. 돌아오면 바로 연결해요.'
    : "AI Studio에서 키를 복사한 뒤 이 탭으로 돌아와 <b>Ctrl + V</b>를 누르세요. ('복사한 내용 읽기'를 허락하지 않아서 붙여넣기가 필요해요.)";
});
window.addEventListener('focus', () => setTimeout(tryClipboard, 150));
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') setTimeout(tryClipboard, 150);
});
// 붙여넣기: 키 칸이든 화면 어디서든 키 모양이면 바로 연결 (키가 칸에 남지 않게 붙여넣기는 막음)
document.addEventListener('paste', (e) => {
  const key = keyFrom((e.clipboardData && e.clipboardData.getData('text/plain')) || '');
  if (!key) return;
  e.preventDefault();
  geminiAutoConnect(key);
});
let gmTypeTimer = null;
$('gm-key').addEventListener('input', () => {
  clearTimeout(gmTypeTimer);
  gmTypeTimer = setTimeout(() => {
    const key = keyFrom($('gm-key').value);
    if (key) geminiAutoConnect(key);
  }, 700);
});
// 상품 화면의 '무료 키 받고 연결하기'로 왔으면 키 받기 칸을 보여 줌
if (/^#gemini/.test(location.hash)) {
  setTimeout(() => {
    $('gm-flow').scrollIntoView({ block: 'center' });
    $('gm-flow').classList.add('pulse');
  }, 400);
}

$('gm-save').addEventListener('click', async () => {
  const key = $('gm-key').value.trim();
  if (key) await send('SECRETS_SET', { secrets: { geminiKey: key } });
  const cap = Math.max(5, Math.min(1000, Number($('gm-cap').value) || 80));
  await send('SET_SETTINGS', { settings: { gemini: { enabled: $('gm-on').checked || !!key, model: $('gm-model').value, autoLearn: $('gm-learn').checked, autoReviews: $('gm-reviews').checked, autoPrice: $('gm-price').checked, search: $('gm-search').checked, dailyCap: cap } } });
  $('gm-key').value = '';
  toast('Gemini 설정을 저장했어요');
  refresh();
});
$('gm-test').addEventListener('click', async () => {
  $('gm-result').textContent = '확인 중… (웹 검색까지 확인하느라 10초쯤 걸려요)';
  const r = await send('GEMINI_TEST', { apiKey: $('gm-key').value.trim() || undefined, model: $('gm-model').value });
  $('gm-result').textContent = r.ok
    ? `연결 성공 (${r.model}) · 웹 검색: ${r.search === true ? '사용 가능' : r.search === false ? '안 됨 (무료 등급 키 — 결제를 등록하면 매달 5,000번 무료)' : '확인 못 함'}${fallbackNote(r)}`
    : `연결 실패: ${r.error}`;
  const st = await send('GET_STATE').catch(() => null);
  if (st && st.db) renderAssistant(st.db, true);
});
$('gm-remove').addEventListener('click', async () => {
  await send('SECRETS_SET', { secrets: { geminiKey: null } });
  await send('SET_SETTINGS', { settings: { gemini: { enabled: false } } });
  toast('Gemini 키를 지웠어요');
  refresh();
});

$('ai-save').addEventListener('click', async () => {
  const key = $('ai-key').value.trim();
  if (key) await send('SECRETS_SET', { secrets: { anthropicKey: key } });
  await send('SET_SETTINGS', { settings: { ai: { enabled: $('ai-on').checked, model: $('ai-model').value } } });
  $('ai-key').value = '';
  toast('AI 설정을 저장했어요');
  refresh();
});
$('ai-test').addEventListener('click', async () => {
  $('ai-result').textContent = '확인 중…';
  const r = await send('AI_TEST', { apiKey: $('ai-key').value.trim() || undefined, model: $('ai-model').value });
  $('ai-result').textContent = r.ok ? `연결 성공 (${r.name || r.model})` : `연결 실패: ${r.error}`;
});
$('ai-remove').addEventListener('click', async () => {
  await send('SECRETS_SET', { secrets: { anthropicKey: null } });
  await send('SET_SETTINGS', { settings: { ai: { enabled: false } } });
  toast('API 키를 지웠어요');
  refresh();
});

$('nv-save').addEventListener('click', async () => {
  const id = $('nv-id').value.trim();
  const secret = $('nv-secret').value.trim();
  if (id || secret) await send('SECRETS_SET', { secrets: { naverId: id || undefined, naverSecret: secret || undefined } });
  await send('SET_SETTINGS', { settings: { naverApi: { enabled: $('nv-on').checked } } });
  $('nv-id').value = '';
  $('nv-secret').value = '';
  toast('네이버 API 설정을 저장했어요');
  refresh();
});
$('nv-test').addEventListener('click', async () => {
  $('nv-result').textContent = '확인 중…';
  const r = await send('NAVER_TEST', { clientId: $('nv-id').value.trim() || undefined, clientSecret: $('nv-secret').value.trim() || undefined });
  $('nv-result').textContent = r.ok ? `연결 성공 (예: ${r.sample || '결과 없음'})` : `연결 실패: ${r.error}`;
});
$('nv-remove').addEventListener('click', async () => {
  await send('SECRETS_SET', { secrets: { naverId: null, naverSecret: null } });
  await send('SET_SETTINGS', { settings: { naverApi: { enabled: false } } });
  toast('네이버 API 키를 지웠어요');
  refresh();
});

$('clear-logs').addEventListener('click', async () => {
  if (!confirm('검색 기록을 모두 지울까요? (처음 사용자 모드로 돌아가요)')) return;
  await send('CLEAR_SEARCH_LOGS');
  refresh();
});
$('clear-views').addEventListener('click', async () => {
  if (!confirm('상품 조회·장바구니 기록을 지울까요?')) return;
  await send('CLEAR_VIEWS');
  toast('지웠어요');
});

$('export').addEventListener('click', async () => {
  const data = await send('EXPORT_DATA');
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `sobiguard-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
});
$('reset').addEventListener('click', async () => {
  if (!confirm('검색·조회·구매 기록, 아낀 돈, 예산, 결제 보류를 모두 지울까요? (설정과 API 키는 남아요)')) return;
  await send('RESET_USER');
  toast('모두 지웠어요');
  refresh();
});
$('logout').addEventListener('click', async () => {
  await send('LOGOUT');
  refresh();
});

refresh().catch((e) => toast(`오류: ${e.message}`));

// 메뉴에 지금 보고 있는 칸 표시 (scroll spy)
(() => {
  const links = [...document.querySelectorAll('.tabs a[href^="#"]')];
  if (!links.length || !('IntersectionObserver' in window)) return;
  const mark = (id) => links.forEach((a) => a.classList.toggle('on', a.getAttribute('href') === `#${id}`));
  const io = new IntersectionObserver((entries) => {
    const vis = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
    if (vis[0]) mark(vis[0].target.id);
  }, { rootMargin: '-10% 0px -70% 0px' });
  links.forEach((a) => {
    const sec = document.getElementById(a.getAttribute('href').slice(1));
    if (sec) io.observe(sec);
    a.addEventListener('click', () => mark(a.getAttribute('href').slice(1)));
  });
})();
