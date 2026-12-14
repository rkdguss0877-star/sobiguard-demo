// 소비가드 툴바 팝업: 시작하기 / 요약 / 쇼핑몰 바로 가기
const T = globalThis.SGText;
const E = globalThis.SGEngine;
const $ = (id) => document.getElementById(id);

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
  toast.timer = setTimeout(() => { t.hidden = true; }, 2600);
}

const verEl = document.getElementById('ver');
if (verEl) verEl.textContent = `v${chrome.runtime.getManifest().version}`;

async function refresh() {
  const state = await send('GET_STATE');
  $('view-login').hidden = state.loggedIn;
  $('view-dash').hidden = !state.loggedIn;
  if (!state.loggedIn) return;
  const { db, user } = state;
  const now = Date.now();
  $('dash-name').textContent = user.displayName;
  const cold = E.isColdStart(db);
  $('dash-mode').textContent = cold ? '기록 쌓는 중' : '보호 중';
  $('stat-saved').textContent = T.won(db.savings.reduce((t, x) => t + x.amount, 0));
  $('stat-search').textContent = db.searchLogs.filter((l) => l.ts >= now - 7 * T.DAY).length;
  $('stat-orders').textContent = db.purchases.length;
  const spent = E.monthSpent(db.purchases, now);
  if (db.budget) {
    const ratio = spent / db.budget;
    $('budget-text').textContent = `${T.won(spent)} / ${T.won(db.budget)}`;
    $('budget-bar').style.width = `${Math.min(100, ratio * 100)}%`;
    $('budget-bar').classList.toggle('over', ratio > 1);
  } else {
    $('budget-text').textContent = `${T.won(spent)} · 예산 없음`;
  }
  // 구매율: 최근 30일 동안 결제 버튼을 누른 뒤 실제로 산 비율
  const recent = db.decisions.filter((d) => d.ts >= now - 30 * T.DAY);
  const bought = recent.filter((d) => ['safe', 'released', 'caution-accepted', 'after-hold'].includes(d.outcome)).length;
  $('rate-text').textContent = recent.length ? `최근 30일 구매율 ${Math.round((bought / recent.length) * 100)}% (결제 시도 ${recent.length}번 중 ${bought}번 구매)` : '아직 결제 확인 기록이 없어요.';
  $('no-history').hidden = db.purchases.length > 0;
  $('tips').textContent = '상품 화면 옆 소비가드 패널의 탭에서 핵심 정보·좋은/나쁜 리뷰·가격 비교를 보고, 묻기 탭에서 상품을 물어볼 수 있어요.';
  const acc = state.account || {};
  $('dash-account').textContent = acc.provider === 'google' ? `${acc.email || 'Google 계정'} · 백업 켜짐` : acc.provider === 'email' ? `${acc.email} · 이메일 계정` : '이 컴퓨터 전용 계정 (설정에서 Google 계정을 연결하면 백업돼요)';
  renderCheckins();
}

const RATINGS = [['good', '잘 써요'], ['meh', '그저 그래요'], ['regret', '괜히 샀어요'], ['unused', '아직 안 써 봤어요']];

async function renderCheckins() {
  const due = await send('CHECKINS_DUE').catch(() => []);
  const box = $('checkins');
  box.hidden = !due.length;
  if (!due.length) return;
  const c = due[0];
  const days = Math.max(1, Math.round((Date.now() - (c.dueAt - c.stage * T.DAY)) / T.DAY));
  box.innerHTML = `<strong>산 물건 확인${due.length > 1 ? ` (${due.length}건)` : ''}</strong>
    <p class="small">${days}일 전에 산 <b>${T.esc(T.truncate(c.name, 30))}</b>, 잘 쓰고 있나요?</p>
    <div class="ratings">${RATINGS.map(([r, label]) => `<button type="button" class="btn ghost" data-r="${r}">${label}</button>`).join('')}</div>`;
  box.querySelectorAll('[data-r]').forEach((b) => b.addEventListener('click', async () => {
    const r = await send('ADD_FEEDBACK', { orderId: c.orderId, stage: c.stage, rating: b.dataset.r }).catch(() => null);
    toast(r && r.learned ? `고마워요! 후회 가능성 ${r.learned.before}% → ${r.learned.after}%로 고쳤어요` : '고마워요! 저장했어요');
    renderCheckins();
  }));
}

async function google(opts = {}) {
  const box = $('google-confirm');
  const r = await send('GOOGLE_SIGNIN', opts).catch((e) => ({ status: 'error', error: e.message }));
  box.hidden = false;
  if (r.status === 'confirm') {
    box.innerHTML = `<p class="small">이 Google 계정으로 시작할까요?<br><b>${T.esc(r.email || '크롬에 로그인된 계정')}</b></p><button type="button" class="btn primary" data-ok>이 계정으로 시작</button>`;
    box.querySelector('[data-ok]').addEventListener('click', () => google({ confirm: true, useChrome: true }));
  } else if (r.status === 'no-account') {
    box.innerHTML = '<p class="small">크롬 자체(오른쪽 위 프로필 사진)에 구글 계정이 로그인되어 있지 않아요. 크롬에 로그인하거나, 회원가입 페이지에서 <b>구글 로그인 창</b>을 켜면 어떤 구글 계정으로든 가입할 수 있어요.</p><button type="button" class="btn primary" data-signup>회원가입 페이지에서 계속</button><button type="button" class="btn ghost" data-signin style="margin-top:6px">크롬 로그인 화면 열기</button>';
    box.querySelector('[data-signup]').addEventListener('click', () => send('OPEN_SIGNUP', {}).then(() => window.close()));
    box.querySelector('[data-signin]').addEventListener('click', () => chrome.tabs.create({ url: 'chrome://settings/people' }).then(() => window.close()));
  } else if (r.status === 'ok') {
    box.hidden = true;
    toast(r.restored ? `백업에서 구매 기록 ${r.restored.purchases}건을 불러왔어요` : `${r.displayName}님 환영해요`);
    if (r.isNew || !r.hasTraits) send('OPEN_OPTIONS', { section: 'traits' }).catch(() => {});
    refresh();
  } else {
    box.innerHTML = `<p class="small" style="color:var(--danger)">${T.esc(r.error || '알 수 없는 오류')}</p>`;
  }
}

$('google-start').addEventListener('click', () => google());
$('signup-open').addEventListener('click', () => send('OPEN_SIGNUP', {}).then(() => window.close()));
$('login-open').addEventListener('click', () => send('OPEN_SIGNUP', { mode: 'login' }).then(() => window.close()));
$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const r = await send('LOGIN', { loginId: $('login-id').value });
  toast(`${r.displayName}님 환영해요`);
  refresh();
});
$('btn-settings').addEventListener('click', () => send('OPEN_OPTIONS', {}).then(() => window.close()));
$('go-history').addEventListener('click', () => send('OPEN_OPTIONS', { section: 'history' }).then(() => window.close()));
$('go-stats').addEventListener('click', () => send('OPEN_OPTIONS', { section: 'stats' }).then(() => window.close()));
document.querySelectorAll('[data-url]').forEach((b) => b.addEventListener('click', () => send('OPEN_URL', { url: b.dataset.url }).then(() => window.close())));
document.querySelector('[data-shop]').addEventListener('click', () => send('OPEN_SHOP', { path: '/' }).then(() => window.close()));

refresh().catch((err) => toast(`오류: ${err.message}`));
