// 홈 화면 "3분 체험 가이드": 처음 온 사람이 무엇을 눌러 보면 되는지 순서대로 안내
(() => {
  const box = document.getElementById('demo-guide');
  if (!box) return;
  const HIDE_KEY = 'moa_guide_hidden';
  let installed = null;   // 확장프로그램 설치 여부
  let loggedIn = null;    // 소비가드 로그인 여부

  const steps = () => [
    {
      title: '소비가드 시작하기',
      desc: installed ? '이름과 한 달 예산만 정하면 끝나요.' : '크롬 확장프로그램을 먼저 설치해야 해요.',
      done: installed && loggedIn,
      action: installed === null
        ? '<span class="guide-ok muted">확인 중…</span>'
        : !installed
        ? '<a class="btn btn-primary btn-sm" href="install.html">설치 방법 보기</a>'
        : loggedIn
          ? ''
          : '<button type="button" class="btn btn-primary btn-sm" data-act="start">시작하기</button>',
    },
    {
      title: '검색창에 "헤드폰" 쳐 보기',
      desc: '검색창 아래에 "단점", "비교" 같은 추천 검색어가 떠요.',
      action: '<button type="button" class="btn btn-outline btn-sm" data-act="search">대신 입력해 주기</button>',
    },
    {
      title: '충동구매 상황 체험',
      desc: '알아보지 않고 349,000원 헤드폰을 바로 사면? 결제가 멈추고 질문이 나와요.',
      action: '<a class="btn btn-outline btn-sm" href="checkout.html?id=p001&from=timedeal">바로 구매해 보기</a>',
    },
    {
      title: '계획적인 구매 체험',
      desc: '늘 사던 렌즈 세정액은 "안심"으로 바로 결제돼요.',
      action: '<a class="btn btn-outline btn-sm" href="product.html?id=p009&from=home">렌즈 세정액 보기</a>',
    },
    {
      title: '더 싼 대안 확인',
      desc: '상품 화면 아래에 같은 성능의 더 싼 제품과 리퍼 상품이 나와요.',
      action: '<a class="btn btn-outline btn-sm" href="product.html?id=p001&from=home">헤드폰 상세 보기</a>',
    },
  ];

  function render() {
    if (localStorage.getItem(HIDE_KEY) === '1') {
      box.innerHTML = '<button type="button" class="guide-reopen" data-act="show">🧭 3분 체험 가이드 다시 보기</button>';
      return;
    }
    box.innerHTML = `
      <div class="guide-head">
        <h2 id="guide-title">🧭 처음이세요? 3분 체험 가이드</h2>
        <button type="button" class="guide-close" data-act="hide">접기</button>
      </div>
      <ol class="guide-steps">
        ${steps().map((s, i) => `
          <li class="guide-step ${s.done ? 'done' : ''}">
            <span class="guide-num">${s.done ? '✓' : i + 1}</span>
            <div class="guide-text"><b>${s.title}</b><span>${s.desc}</span></div>
            <div class="guide-action">${s.done ? '<span class="guide-ok">완료</span>' : s.action}</div>
          </li>`).join('')}
      </ol>`;
  }

  box.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'hide') { localStorage.setItem(HIDE_KEY, '1'); render(); }
    if (act === 'show') { localStorage.removeItem(HIDE_KEY); render(); }
    if (act === 'start') window.postMessage({ type: 'SOBIGUARD_OPEN_LOGIN' }, location.origin);
    if (act === 'search') {
      const input = document.getElementById('search-input');
      input.focus();
      input.value = '헤드폰';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.scrollIntoView({ block: 'center' });
    }
  });

  window.addEventListener('message', (e) => {
    if (e.source === window && e.data && e.data.type === 'SOBIGUARD_STATE') {
      installed = true;
      loggedIn = !!e.data.loggedIn;
      render();
    }
  });

  Moa.whenExtensionChecked((v) => {
    installed = !!v;
    if (document.documentElement.dataset.sobiguardLogin) loggedIn = document.documentElement.dataset.sobiguardLogin === '1';
    render();
  });
  render();
})();
