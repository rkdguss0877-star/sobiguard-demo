// 새 버전 적용: 폴더의 파일은 새 버전인데 크롬이 예전 버전을 쓰고 있으면 확장프로그램을 다시 불러옴.
// 팝업·설정·환영 화면은 열 때마다 폴더에서 바로 읽히므로, 예전 버전이 돌고 있어도 이 코드는 새 것이 실행됨.
(async () => {
  try {
    const disk = await (await fetch(chrome.runtime.getURL('manifest.json'), { cache: 'no-store' })).json();
    const running = chrome.runtime.getManifest().version;
    if (!disk.version || disk.version === running) return;
    const note = document.createElement('div');
    note.textContent = `소비가드를 새 버전(v${disk.version})으로 바꾸는 중이에요… 잠시 뒤 다시 열어 주세요.`;
    note.style.cssText = 'position:fixed;inset:0 0 auto 0;z-index:9999;padding:14px 16px;background:#0f6e74;color:#fff;font:700 14px/1.5 "Noto Sans KR","Malgun Gothic",system-ui,sans-serif;text-align:center';
    document.documentElement.append(note);
    setTimeout(() => chrome.runtime.reload(), 900);
  } catch {
    // 파일을 쓰는 중이면 다음에
  }
})();
