(async () => {
  const status = document.getElementById('install-status');
  const text = document.getElementById('install-status-text');

  // 서버에 있는 최신 버전
  let latest = null;
  try {
    latest = (await (await fetch('api/extension-info')).json()).version;
    document.getElementById('ext-version').textContent = `v${latest}`;
  } catch {}

  Moa.whenExtensionChecked((installed) => {
    if (!installed) {
      status.dataset.state = 'missing';
      text.textContent = '아직 설치되지 않았어요. 아래 순서대로 설치해 주세요.';
    } else if (latest && installed !== 'dev' && installed !== latest) {
      status.dataset.state = 'old';
      text.textContent = `설치된 버전(v${installed})이 최신(v${latest})이 아니에요. 기존 것을 삭제하고 다시 설치하세요.`;
    } else {
      status.dataset.state = 'ok';
      text.innerHTML = `소비가드가 설치되어 있어요${installed === 'dev' ? ' (미리보기 모드)' : ` (v${installed})`}.`;
      // 로그인 상태는 확장프로그램이 조금 뒤에 알려 줌
      const known = document.documentElement.dataset.sobiguardLogin;
      if (known) addNextButton(known === '1');
      else window.addEventListener('message', (e) => {
        if (e.source === window && e.data && e.data.type === 'SOBIGUARD_STATE') addNextButton(!!e.data.loggedIn);
      });
    }
  });

  function addNextButton(loggedIn) {
    status.querySelector('.btn')?.remove();
    const btn = document.createElement(loggedIn ? 'a' : 'button');
    btn.className = 'btn btn-primary btn-sm';
    btn.style.marginLeft = 'auto';
    if (loggedIn) { btn.href = './'; btn.textContent = '쇼핑하러 가기 →'; }
    else {
      btn.type = 'button';
      btn.textContent = '다음: 소비가드 시작하기 →';
      btn.addEventListener('click', () => window.postMessage({ type: 'SOBIGUARD_OPEN_LOGIN' }, location.origin));
    }
    status.append(btn);
  }

  document.getElementById('copy-btn').addEventListener('click', async (e) => {
    const url = document.getElementById('ext-url').textContent;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      // 클립보드 권한이 없으면 글자를 선택해 두어 Ctrl+C로 복사할 수 있게 함
      const range = document.createRange();
      range.selectNodeContents(document.getElementById('ext-url'));
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    }
    e.target.textContent = '복사됨 ✓';
    setTimeout(() => { e.target.textContent = '주소 복사'; }, 1800);
  });
})();
