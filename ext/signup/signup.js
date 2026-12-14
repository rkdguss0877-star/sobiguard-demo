// 소비가드 회원가입·로그인 페이지
//  - 이메일 가입: 비밀번호 규칙(10자 이상 + 영문·숫자·특수문자)과 약관 동의를 확인한 뒤 백그라운드에서 암호화해 저장
//  - 구글로 가입·로그인: 처음이면 가입, 이미 있으면 로그인 (Google 로그인 창 → 없으면 크롬에 로그인된 계정)
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function send(type, payload = {}) {
  const res = await chrome.runtime.sendMessage({ type, ...payload });
  if (!res || !res.ok) throw new Error((res && res.error) || '응답이 없어요');
  return res.data;
}

function toast(text, ms = 2600) {
  const t = $('toast');
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, ms);
}

// ---------------------------------------------------------------- 화면 전환
const VIEWS = ['signup', 'login', 'done'];
function show(view) {
  for (const v of VIEWS) $(`view-${v}`).hidden = v !== view;
  document.title = view === 'login' ? '소비가드 로그인' : view === 'done' ? '소비가드' : '소비가드 회원가입';
  const first = document.querySelector(`#view-${view} input`);
  if (first && view !== 'done') setTimeout(() => first.focus(), 0);
}

async function route() {
  const state = await send('GET_STATE').catch(() => null);
  if (state && state.loggedIn) return showDone({ displayName: state.user.displayName, email: state.account && state.account.email, already: true });
  show(location.hash === '#login' ? 'login' : 'signup');
}
window.addEventListener('hashchange', () => {
  if (!$('view-done').hidden) return;
  show(location.hash === '#login' ? 'login' : 'signup');
});

function showDone(r) {
  $('done-title').textContent = r.already ? `${r.displayName}님, 로그인되어 있어요` : r.isNew ? `${r.displayName}님, 가입이 끝났어요` : `${r.displayName}님, 다시 오신 걸 환영해요`;
  $('done-sub').textContent = r.restored
    ? `백업에서 구매 기록 ${r.restored.purchases || 0}건을 불러왔어요.`
    : r.email ? `${r.email} 계정으로 쓰고 있어요. 이제 쿠팡·네이버 쇼핑·11번가에서 결제 직전에 소비가드가 한 번 더 확인해 드려요.` : '이제 쇼핑몰에서 결제 직전에 소비가드가 한 번 더 확인해 드려요.';
  $('go-traits').hidden = !!r.hasTraits && !r.isNew;
  show('done');
}

// ---------------------------------------------------------------- 비밀번호 규칙 (화면에서 바로 보여 줌 — 실제 확인은 백그라운드에서 한 번 더)
function pwChecks(pw) {
  return { length: pw.length >= 10, letter: /[a-z]/i.test(pw), digit: /\d/.test(pw), special: /[^a-z0-9\s]/i.test(pw) };
}

const form = $('signup-form');
const fieldMsg = (name) => form.querySelector(`.msg[data-for="${name}"]`);
function setMsg(name, text, ok = false) {
  const m = fieldMsg(name);
  if (!m) return;
  m.textContent = text || '';
  m.classList.toggle('ok', !!ok && !!text);
  const input = form.elements[name];
  if (input && input.setAttribute) input.setAttribute('aria-invalid', text && !ok ? 'true' : 'false');
  if (name === 'agree') $('agree-box').classList.toggle('bad', !!text);
}

$('su-pw').addEventListener('input', () => {
  const c = pwChecks($('su-pw').value);
  document.querySelectorAll('#pw-checks li').forEach((li) => li.classList.toggle('ok', !!c[li.dataset.k]));
  if (fieldMsg('password').textContent) setMsg('password', '');
  if ($('su-pw2').value) checkPw2();
});
function checkPw2() {
  const a = $('su-pw').value;
  const b = $('su-pw2').value;
  if (!b) return setMsg('password2', '');
  setMsg('password2', a === b ? '비밀번호가 같아요' : '비밀번호가 서로 달라요', a === b);
}
$('su-pw2').addEventListener('input', checkPw2);

// 전화번호: 숫자만 받아 010-1234-5678 모양으로
$('su-phone').addEventListener('input', (e) => {
  const d = e.target.value.replace(/\D/g, '').slice(0, 11);
  e.target.value = d.length < 4 ? d : d.length < 8 ? `${d.slice(0, 3)}-${d.slice(3)}` : d.length === 11 ? `${d.slice(0, 3)}-${d.slice(3, 7)}-${d.slice(7)}` : `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`;
  setMsg('phone', '');
});

// 이메일: 칸을 벗어나면 이미 가입했는지 알려 줌
$('su-email').addEventListener('blur', async () => {
  const v = $('su-email').value.trim();
  if (!v) return;
  if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(v)) return setMsg('email', '이메일 형식이 올바르지 않아요');
  const r = await send('EMAIL_EXISTS', { email: v }).catch(() => null);
  if (r && r.exists) {
    setMsg('email', '');
    const m = fieldMsg('email');
    m.innerHTML = '이미 가입된 이메일이에요. <a href="#login">로그인하기</a>';
    $('su-email').setAttribute('aria-invalid', 'true');
    $('li-email').value = v;
  } else setMsg('email', '');
});
['su-name', 'su-email'].forEach((id) => $(id).addEventListener('input', () => setMsg($(id).name, '')));

// 비밀번호 보기
document.querySelectorAll('[data-eye]').forEach((b) => b.addEventListener('click', () => {
  const input = $(b.dataset.eye);
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  b.textContent = show ? '숨기기' : '보기';
  b.setAttribute('aria-label', show ? '비밀번호 숨기기' : '비밀번호 보기');
}));

// ---------------------------------------------------------------- 약관 동의
const agreeBoxes = [...document.querySelectorAll('[data-agree]')];
$('agree-all').addEventListener('change', (e) => {
  agreeBoxes.forEach((c) => { c.checked = e.target.checked; });
  setMsg('agree', '');
});
agreeBoxes.forEach((c) => c.addEventListener('change', () => {
  $('agree-all').checked = agreeBoxes.every((x) => x.checked);
  if (agreeBoxes.every((x) => x.checked)) setMsg('agree', '');
}));
const agreed = () => Object.fromEntries(agreeBoxes.map((c) => [c.name, c.checked]));

const TERMS = {
  terms: {
    title: '소비가드 최종이용자 이용약관',
    html: `<h3>제1조 (목적)</h3><p>이 약관은 소비가드(크롬 확장 프로그램, 이하 '서비스')를 쓰는 데 필요한 이용자와 서비스의 권리·의무를 정합니다.</p>
      <h3>제2조 (서비스 내용)</h3><ul><li>쇼핑몰(쿠팡·네이버 쇼핑·11번가 등) 상품 화면에서 상품 정보·리뷰·가격을 정리해 보여 주고, 결제 직전에 충동구매 위험도를 알려 줍니다.</li><li>위험도와 AI 답변은 참고용이며, 구매 여부는 이용자가 직접 결정합니다. 서비스는 결제를 대신하거나 쇼핑몰 계정에 로그인하지 않습니다.</li></ul>
      <h3>제3조 (계정)</h3><ul><li>계정은 이 컴퓨터의 크롬 안에 저장됩니다. 비밀번호는 암호화된 값으로만 저장하므로 분실하면 찾아 드릴 수 없습니다.</li><li>다른 사람의 이메일이나 구글 계정으로 가입해서는 안 됩니다.</li></ul>
      <h3>제4조 (가격·리뷰 정보)</h3><p>가격·리뷰·사양은 쇼핑몰 화면과 공개 검색 결과에서 읽은 것이라 실제와 다를 수 있습니다. 결제 전에 쇼핑몰에서 최종 금액을 확인하세요.</p>
      <h3>제5조 (탈퇴)</h3><p>설정 → 데이터에서 기록을 지우거나, 확장 프로그램을 삭제하면 이 컴퓨터의 계정과 기록이 함께 지워집니다.</p>`,
  },
  privacy: {
    title: '개인정보 수집 및 이용 동의',
    html: `<table><tr><th>수집 항목</th><td>이메일, 이름, 비밀번호(암호화된 값), 전화번호(선택) / 구글 가입 시 구글 계정 ID·이메일·이름</td></tr>
      <tr><th>이용 목적</th><td>계정 확인과 로그인, 사용자별 쇼핑 기록(검색·결정·구매 만족도) 구분</td></tr>
      <tr><th>보관 위치</th><td>이 컴퓨터의 크롬 저장소. 쇼핑 기록은 크롬 동기화 저장소에 백업될 수 있으며, 전화번호는 백업하지 않습니다.</td></tr>
      <tr><th>보관 기간</th><td>계정을 지우거나 확장 프로그램을 삭제할 때까지</td></tr></table>
      <p>소비가드는 이 정보를 회사 서버로 보내지 않습니다. 이용자가 직접 켠 AI(내 컴퓨터 AI·Claude)에는 상품 정보만 보내고 이메일·이름·전화번호는 보내지 않습니다.</p>
      <p>동의를 거부할 수 있으며, 거부하면 이메일 회원가입을 할 수 없습니다(구글 없이 이 컴퓨터에서만 쓰는 이름 계정은 설정에서 계속 쓸 수 있어요).</p>`,
  },
};
document.querySelectorAll('[data-term]').forEach((b) => b.addEventListener('click', () => {
  const t = TERMS[b.dataset.term];
  $('term-title').textContent = t.title;
  $('term-body').innerHTML = t.html;
  $('term-dialog').showModal();
}));

// ---------------------------------------------------------------- 이메일 가입
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const data = {
    email: $('su-email').value.trim(),
    password: $('su-pw').value,
    password2: $('su-pw2').value,
    name: $('su-name').value.trim(),
    phone: $('su-phone').value.trim(),
    agree: agreed(),
  };
  // 화면에서 먼저 확인 (빠진 칸을 한 번에 알려 줌)
  const err = {};
  if (!data.email) err.email = '이메일을 입력해 주세요';
  else if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(data.email)) err.email = '이메일 형식이 올바르지 않아요';
  const c = pwChecks(data.password);
  if (!data.password) err.password = '비밀번호를 입력해 주세요';
  else if (!Object.values(c).every(Boolean) || /\s/.test(data.password)) err.password = '10자 이상이면서 영문, 숫자, 특수문자를 모두 포함해 주세요 (띄어쓰기 없이)';
  if (data.password && data.password !== data.password2) err.password2 = '비밀번호가 서로 달라요';
  if (!data.name) err.name = '이름을 입력해 주세요';
  if (!data.agree.age || !data.agree.terms || !data.agree.privacy) err.agree = '필수 항목에 모두 동의해 주세요';
  await submitSignup(data, err);
});

async function submitSignup(data, localErr) {
  ['email', 'password', 'password2', 'name', 'phone', 'agree'].forEach((k) => { if (k !== 'password2' || localErr.password2) setMsg(k, localErr[k] || ''); });
  if (Object.keys(localErr).length) return focusFirstError(localErr);
  const btn = $('su-submit');
  btn.disabled = true;
  btn.textContent = '가입하는 중…';
  const r = await send('EMAIL_SIGNUP', data).catch((e) => ({ status: 'error', error: e.message }));
  btn.disabled = false;
  btn.textContent = '가입하기';
  if (r.status === 'ok') {
    form.reset();
    return showDone(r);
  }
  if (r.fields) {
    Object.entries(r.fields).forEach(([k, v]) => setMsg(k, v));
    if (r.exists) {
      fieldMsg('email').innerHTML = '이미 가입된 이메일이에요. <a href="#login">로그인하기</a>';
      $('li-email').value = data.email;
    }
    return focusFirstError(r.fields);
  }
  toast(`가입하지 못했어요: ${r.error || '알 수 없는 오류'}`, 4000);
}

function focusFirstError(err) {
  const order = ['email', 'password', 'password2', 'name', 'phone', 'agree'];
  const k = order.find((x) => err[x]);
  if (!k) return;
  const el = k === 'agree' ? $('agree-all') : form.elements[k];
  if (el) {
    el.focus();
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
}

// ---------------------------------------------------------------- 이메일 로그인
$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const msg = $('li-msg');
  msg.textContent = '';
  const email = $('li-email').value.trim();
  const password = $('li-pw').value;
  if (!email || !password) {
    msg.textContent = '이메일과 비밀번호를 입력해 주세요';
    return;
  }
  const btn = e.target.querySelector('button[type="submit"]');
  btn.disabled = true;
  btn.textContent = '로그인하는 중…';
  const r = await send('EMAIL_LOGIN', { email, password }).catch((err) => ({ status: 'error', error: err.message }));
  btn.disabled = false;
  btn.textContent = '로그인';
  if (r.status === 'ok') {
    $('li-pw').value = '';
    return showDone(r);
  }
  msg.textContent = r.error || '로그인하지 못했어요';
  $('li-pw').select();
});

// ---------------------------------------------------------------- 구글로 가입·로그인
async function google(mode, box, opts = {}) {
  if (mode === 'signup' && !opts.skipAgree) {
    const a = agreed();
    if (!a.age || !a.terms || !a.privacy) {
      setMsg('agree', '구글로 가입하려면 필수 항목에 먼저 동의해 주세요');
      $('agree-box').scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }
  }
  box.hidden = false;
  box.innerHTML = '<p>구글 계정을 확인하는 중…</p>';
  const r = await send('GOOGLE_SIGNIN', { ...opts, agree: mode === 'signup' ? agreed() : null }).catch((e) => ({ status: 'error', error: e.message }));
  if (r.status === 'ok') {
    box.hidden = true;
    return showDone(r);
  }
  if (r.status === 'confirm') {
    box.innerHTML = `<p>이 구글 계정으로 ${mode === 'signup' ? '가입' : '로그인'}할까요? (처음이면 가입, 이미 있으면 로그인돼요)</p>
      <div class="acct"><img src="../options/google.svg" alt="" width="18" height="18"> ${esc(r.email || '크롬에 로그인된 구글 계정')}</div>
      <button type="button" class="btn primary" data-ok>이 계정으로 계속</button>
      <p class="hint" style="margin:8px 0 0">다른 구글 계정을 쓰려면 <button type="button" class="link" data-setup>구글 로그인 창 켜기</button></p>`;
    box.querySelector('[data-ok]').addEventListener('click', () => google(mode, box, { confirm: true, useChrome: true, skipAgree: true }));
    box.querySelector('[data-setup]').addEventListener('click', () => setupGuide(mode, box));
    return;
  }
  if (r.status === 'no-account') return noAccount(mode, box, r.oauth);
  box.innerHTML = `<p class="err">${esc(r.error || '구글 계정으로 계속하지 못했어요')}</p><button type="button" class="btn ghost" data-retry>다시 시도</button>`;
  box.querySelector('[data-retry]').addEventListener('click', () => google(mode, box, { skipAgree: true }));
}

/** 구글 로그인 창이 아직 없고 크롬에도 구글 계정이 로그인되어 있지 않을 때 */
function noAccount(mode, box, oauth) {
  box.innerHTML = `<p><b>어떤 구글 계정으로든 ${mode === 'signup' ? '가입' : '로그인'}하는 방법 두 가지</b></p>
    <ol>
      <li><b>크롬에 구글 계정 로그인</b> — 크롬 오른쪽 위 프로필 → 'Chrome에 로그인'. 로그인한 뒤 다시 누르면 그 계정으로 바로 ${mode === 'signup' ? '가입' : '로그인'}돼요.
        <button type="button" class="btn ghost" data-chrome>크롬 로그인 화면 열기</button></li>
      <li><b>구글 로그인 창 켜기 (한 번만 설정)</b> — 켜 두면 버튼을 누를 때마다 구글 계정을 골라서 ${mode === 'signup' ? '가입' : '로그인'}해요. 크롬 로그인과 상관없어요.
        <button type="button" class="btn ghost" data-setup>설정 방법 보기</button></li>
    </ol>
    ${oauth ? '<p class="hint" style="margin:0">구글 로그인 창이 켜져 있지만 열리지 않았어요. 설정한 클라이언트 ID를 확인해 주세요.</p>' : ''}
    <p class="hint" style="margin:0">구글 계정이 없어도 위의 이메일로 가입할 수 있어요.</p>`;
  box.querySelector('[data-chrome]').addEventListener('click', () => chrome.tabs.create({ url: 'chrome://settings/people' }));
  box.querySelector('[data-setup]').addEventListener('click', () => setupGuide(mode, box));
}

/** 구글 로그인 창(OAuth) 설정 안내 — 구글 클라우드에서 클라이언트 ID를 만들어 붙여 넣으면 어떤 구글 계정이든 고를 수 있음 */
async function setupGuide(mode, box) {
  const state = await send('GET_STATE').catch(() => ({}));
  const redirect = (state.oauth && state.oauth.redirect) || '';
  box.innerHTML = `<p><b>구글 로그인 창 켜기</b> (5분, 무료)</p>
    <ol>
      <li><a href="#" data-open="https://console.cloud.google.com/apis/credentials">구글 클라우드 콘솔 → 사용자 인증 정보</a>를 열어요 (처음이면 프로젝트를 하나 만들어요)</li>
      <li>'OAuth 동의 화면'에서 앱 이름(예: 소비가드)과 내 이메일을 넣고 저장해요. 대상은 '외부', 테스트 사용자에 쓸 구글 계정을 추가해요</li>
      <li>'사용자 인증 정보 만들기 → OAuth 클라이언트 ID → 웹 애플리케이션'을 고르고, <b>승인된 리디렉션 URI</b>에 아래 주소를 넣어요
        <code>${esc(redirect)}</code></li>
      <li>만들어진 <b>클라이언트 ID</b>(…apps.googleusercontent.com)를 아래에 붙여 넣어요</li>
    </ol>
    <div class="row"><input type="text" data-cid placeholder="…apps.googleusercontent.com" autocomplete="off" aria-label="OAuth 클라이언트 ID" value="${esc((state.oauth && state.oauth.clientId) || '')}"><button type="button" class="btn primary" data-save>저장</button></div>
    <p class="hint" style="margin:6px 0 0" data-out></p>`;
  box.querySelector('[data-open]').addEventListener('click', (e) => {
    e.preventDefault();
    chrome.tabs.create({ url: e.currentTarget.dataset.open });
  });
  box.querySelector('[data-save]').addEventListener('click', async () => {
    const out = box.querySelector('[data-out]');
    const r = await send('OAUTH_SET', { clientId: box.querySelector('[data-cid]').value }).catch((e) => ({ ok: false, error: e.message }));
    if (!r.ok) {
      out.textContent = r.error;
      return;
    }
    out.textContent = r.clientId ? '저장했어요. 구글 계정을 고르는 창을 열게요…' : '구글 로그인 창을 껐어요.';
    if (r.clientId) setTimeout(() => google(mode, box, { skipAgree: true }), 400);
  });
}

document.querySelectorAll('[data-google]').forEach((b) => b.addEventListener('click', () => {
  const mode = b.dataset.google;
  google(mode, b.parentElement.querySelector('[data-gbox]'));
}));

// ---------------------------------------------------------------- 완료 화면
$('go-traits').addEventListener('click', () => send('OPEN_OPTIONS', { section: 'traits' }).catch(() => chrome.runtime.openOptionsPage()));
document.querySelectorAll('[data-url]').forEach((b) => b.addEventListener('click', () => chrome.tabs.create({ url: b.dataset.url })));
$('logout').addEventListener('click', async () => {
  await send('LOGOUT').catch(() => {});
  toast('로그아웃했어요');
  location.hash = '#login';
  show('login');
});
$('brand').addEventListener('click', (e) => e.preventDefault());

route().catch((e) => toast(`오류: ${e.message}`));
