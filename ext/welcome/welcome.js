// 설치 직후 환영 페이지
const SHOP = 'http://localhost:8787';
const $ = (id) => document.getElementById(id);

async function check() {
  const status = $('shop-status');
  status.className = 'status checking';
  status.textContent = '시연용 쇼핑몰(모아마켓)이 켜져 있는지 확인하는 중…';
  try {
    const ctrl = new AbortController();
    setTimeout(() => ctrl.abort(), 2500);
    const res = await fetch(`${SHOP}/api/extension-info`, { cache: 'no-store', signal: ctrl.signal });
    if (!res.ok) throw new Error(res.status);
    status.className = 'status ok';
    status.textContent = '모아마켓이 켜져 있어요.';
    $('shop-help').hidden = true;
    $('open-shop').hidden = false;
  } catch {
    status.className = 'status off';
    status.textContent = '모아마켓은 꺼져 있어요. (실제 쇼핑몰만 쓰실 거면 켜지 않아도 돼요)';
    $('shop-help').hidden = false;
    $('open-shop').hidden = true;
  }
}

document.querySelectorAll('[data-url]').forEach((b) => b.addEventListener('click', () => chrome.tabs.create({ url: b.dataset.url })));
$('open-options').addEventListener('click', () => chrome.runtime.openOptionsPage());
// Gemini 키 받기는 설정 화면에서 (거기서 버튼을 눌러야 '복사한 내용 읽기' 허락 창을 띄울 수 있음)
$('open-gemini').addEventListener('click', () => chrome.tabs.create({ url: chrome.runtime.getURL('options/options.html#gemini') }));
$('open-signup').addEventListener('click', () => { location.href = chrome.runtime.getURL('signup/signup.html'); });
$('recheck').addEventListener('click', check);
$('open-shop').addEventListener('click', () => { location.href = `${SHOP}/`; });
check();
