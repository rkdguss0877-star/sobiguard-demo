// 상세 이미지 서버 허락 창 — 쇼핑몰 화면의 소비가드 패널에서 '허락하고 읽기'를 누르면 백그라운드가 이 창을 엶.
// 크롬은 확장프로그램 창에서 사용자가 버튼을 눌렀을 때만 사이트 허락 창을 띄워 줌.
// 창이 닫히면 백그라운드가 허락됐는지 확인해서 쇼핑몰 화면에 알려 주고, 허락됐으면 바로 이미지를 읽음.
(() => {
  // 사이트 하나(과 그 하위 주소)만 — '모든 사이트' 같은 넓은 범위는 받지 않음 (bg/images.js의 GRANT_PATTERN과 같음)
  const GRANT_PATTERN = /^https?:\/\/(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?\/\*$/i;
  let origins = [];
  try {
    origins = JSON.parse(decodeURIComponent(location.hash.slice(1)));
  } catch {
    origins = [];
  }
  origins = [...new Set((Array.isArray(origins) ? origins : []).map(String).filter((o) => GRANT_PATTERN.test(o)))].slice(0, 6);

  const $ = (id) => document.getElementById(id);
  const msg = (text, kind = '') => {
    $('msg').textContent = text;
    $('msg').className = `msg ${kind}`;
  };
  const host = (o) => o.replace(/^https?:\/\//, '').replace(/\/\*$/, '').replace(/^\*\./, '');
  for (const o of origins) {
    const li = document.createElement('li');
    li.textContent = host(o);
    $('hosts').appendChild(li);
  }
  if (!origins.length) {
    $('ok').disabled = true;
    msg('허락할 사이트 정보가 없어요. 이 창을 닫고 쇼핑몰 화면에서 다시 눌러 주세요.', 'err');
  }

  $('ok').addEventListener('click', async () => {
    $('ok').disabled = true;
    try {
      const granted = await chrome.permissions.request({ origins });
      if (granted) {
        msg('허락했어요. 쇼핑몰 화면에서 AI가 상세 이미지를 읽기 시작해요.', 'ok');
        setTimeout(() => window.close(), 900);
      } else {
        msg('허락하지 않았어요. 창을 닫으면 쇼핑몰 화면으로 돌아가요.', 'err');
        $('ok').disabled = false;
      }
    } catch (e) {
      msg(`크롬 허락 창을 띄우지 못했어요 (${e && e.message ? e.message : e}).`, 'err');
      $('ok').disabled = false;
    }
  });
  $('no').addEventListener('click', () => window.close());
})();
