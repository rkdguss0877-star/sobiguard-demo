// 소비가드 웹 체험판: 크롬 확장 API 흉내 + 백그라운드·콘텐츠 스크립트 불러오기 (dev/make-web.js가 sg-web.js로 복사)
// 실제 확장프로그램 코드를 그대로 쓰고, 크롬만 할 수 있는 일(저장소·메시지·알람)을 이 파일이 대신한다.
(() => {
  if (window.__sgWeb) return;
  window.__sgWeb = true;
  const MANIFEST = {"name":"소비가드 - 충동구매 방지","version":"8.9.2","content_scripts":[{"js":["lib/text.js","lib/kb.js","lib/profile.js","lib/reviews.js","lib/market.js","lib/price.js","lib/specs.js","lib/assistant.js","lib/charts.js","lib/engine.js","content/sites/base.js","content/sites/coupang.js","content/sites/naver.js","content/sites/elevenst.js","content/sites/moa.js","content/guard.js","content/icons.js","content/ui.js","content/panel.js","content/decision.js","content/onboarding.js","content/widget.js","content/checkin.js","content/nudge.js","content/pages.js","content/main.js"],"css":[]}]};
  const BASE = new URL('./', document.currentScript.src).href; // 사이트 맨 위 폴더 (하위 경로 호스팅도 됨)
  const ORIGIN = BASE.replace(/\/$/, '');
  globalThis.SG_WEB_BASE = BASE;
  const SEED_KEY = 'sgw_seeded';
  // 설정·회원가입 같은 확장프로그램 자체 화면(ext/…)인지: 이 화면에는 쇼핑몰용 콘텐츠 스크립트를 올리지 않음
  const EXT_PAGE = location.href.startsWith(`${BASE}ext/`);

  const clone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  const cb = (fn, p) => (typeof fn === 'function' ? p.then(fn) : p);

  // ------------------------------------------------------------ 저장소 (local·sync → localStorage, session → sessionStorage)
  function area(backend, key) {
    const read = () => {
      try {
        return JSON.parse(backend.getItem(key) || '{}');
      } catch {
        return {};
      }
    };
    const write = (o) => backend.setItem(key, JSON.stringify(o));
    const pick = (keys) => {
      const all = read();
      if (keys == null) return clone(all);
      if (typeof keys === 'string') keys = [keys];
      const out = {};
      if (Array.isArray(keys)) {
        for (const k of keys) if (k in all) out[k] = clone(all[k]);
      } else {
        for (const [k, d] of Object.entries(keys)) out[k] = k in all ? clone(all[k]) : d;
      }
      return out;
    };
    return {
      get: (keys, f) => cb(f, Promise.resolve(pick(keys))),
      set: (obj, f) => cb(f, Promise.resolve(write({ ...read(), ...clone(obj) }))),
      remove: (keys, f) => {
        const all = read();
        for (const k of [].concat(keys)) delete all[k];
        write(all);
        return cb(f, Promise.resolve());
      },
      clear: (f) => cb(f, Promise.resolve(write({}))),
      getBytesInUse: (k, f) => cb(f, Promise.resolve((backend.getItem(key) || '').length)),
      onChanged: { addListener() {}, removeListener() {} },
    };
  }
  const storage = {
    local: area(localStorage, 'sgw_local'),
    sync: Object.assign(area(localStorage, 'sgw_sync'), { QUOTA_BYTES: 102400, QUOTA_BYTES_PER_ITEM: 8192, MAX_ITEMS: 512 }),
    session: area(sessionStorage, 'sgw_session'),
    onChanged: { addListener() {}, removeListener() {} },
  };

  // ------------------------------------------------------------ 메시지 (콘텐츠 스크립트 → 같은 페이지의 백그라운드)
  const listeners = [];
  let markListening;
  const listening = new Promise((r) => (markListening = r));
  let markReady;
  const ready = new Promise((r) => (markReady = r));
  const sender = () => ({ id: 'sobiguard-web', url: location.href, origin: location.origin, tab: { id: 1, url: location.href, title: document.title } });
  function dispatch(msg) {
    return new Promise((resolve) => {
      const m = clone(msg);
      let async = false;
      for (const fn of listeners) {
        if (fn(m, sender(), (res) => resolve(clone(res))) === true) async = true;
      }
      if (!async) resolve(undefined);
    });
  }
  const installed = [];
  const runtime = {
    id: 'sobiguard-web',
    lastError: undefined,
    getURL: (p) => `${BASE}ext/${String(p).replace(/^\//, '')}`,
    getManifest: () => clone(MANIFEST),
    reload: () => location.reload(),
    openOptionsPage: () => openPage(`${BASE}ext/options/options.html`),
    onMessage: {
      addListener(fn) {
        listeners.push(fn);
        markListening();
      },
      removeListener() {},
    },
    onInstalled: { addListener: (fn) => installed.push(fn) },
    onStartup: { addListener() {} },
    onConnect: { addListener() {} },
    async sendMessage(msg, f) {
      await ready;
      return cb(f, dispatch(msg));
    },
  };

  // 새 탭으로 열고, 팝업 차단으로 못 열면 지금 탭에서 엶
  function openPage(url) {
    if (!url || !url.startsWith(BASE)) return null;
    const w = window.open(url, '_blank');
    if (!w) location.href = url;
    return w;
  }
  const noopEvent = { addListener() {}, removeListener() {} };
  const chromeApi = {
    storage,
    runtime,
    alarms: { create() {}, clear: async () => true, get: async () => null, getAll: async () => [], onAlarm: noopEvent },
    identity: {
      getRedirectURL: () => BASE,
      getProfileUserInfo: (o, f) => cb(typeof o === 'function' ? o : f, Promise.resolve({ email: '', id: '' })),
      launchWebAuthFlow: async () => {
        throw new Error('웹 체험판에서는 구글 로그인을 쓰지 않아요');
      },
      getAuthToken: async () => {
        throw new Error('웹 체험판에서는 구글 로그인을 쓰지 않아요');
      },
    },
    permissions: { contains: (p, f) => cb(f, Promise.resolve(true)), request: (p, f) => cb(f, Promise.resolve(true)), onAdded: noopEvent, onRemoved: noopEvent },
    tabs: {
      create: async ({ url }) => {
        openPage(url);
        return { id: 2, url };
      },
      query: async () => [],
      sendMessage: async () => undefined,
      onUpdated: noopEvent,
      onRemoved: noopEvent,
    },
    windows: { create: async ({ url } = {}) => (openPage(url), { id: 3 }), onRemoved: noopEvent },
    action: { setBadgeText() {}, setBadgeBackgroundColor() {}, setTitle() {} },
  };
  const c = (window.chrome = window.chrome || {});
  for (const [k, v] of Object.entries(chromeApi)) Object.defineProperty(c, k, { value: v, configurable: true, writable: true });

  // ------------------------------------------------------------ 서버 대신 답하기 (쇼핑몰 API·가격 비교 시연용 응답)
  const origFetch = window.fetch.bind(window);
  const json = (o) => new Response(JSON.stringify(o), { status: 200, headers: { 'Content-Type': 'application/json' } });
  const DAY = 24 * 60 * 60 * 1000;
  function fake11st(kwd) {
    const items = /NC700|헤드폰|노이즈/.test(kwd) ? [
      { id: '7700001', title: '[테스트사운드] NC700 무선 노이즈캔슬링 헤드폰 정품', finalPrc: 319000, selPrc: '429000', satisfactionScore: '4.6', reviewCountText: '(1,204)', adProduct: false },
      { id: '7700002', title: '사운드라이트 Q20 노이즈캔슬링 블루투스 헤드폰', finalPrc: 89000, selPrc: '89000', satisfactionScore: '4.5', reviewCountText: '(3,210)', adProduct: false },
      { id: '7700003', title: '테스트사운드 NC700 전용 이어패드 교체용', finalPrc: 2500, selPrc: '2500', adProduct: true },
    ] : [];
    return { totalCount: items.length, data: [{ groupName: 'relatedKeyword', items: [] }, { groupName: 'commonPrd', items }] };
  }
  window.fetch = async (input, init) => {
    let url;
    try {
      url = new URL(typeof input === 'string' || input instanceof URL ? String(input) : input.url, location.href);
    } catch {
      return origFetch(input, init);
    }
    // 내 컴퓨터 AI(Ollama)는 웹 체험판에 없음 → 바로 실패해서 규칙으로 판정
    if (url.port === '11434') throw new TypeError('웹 체험판에는 내 컴퓨터 AI가 없어요');
    // 예전 로컬 주소로 오는 요청은 이 사이트로
    if (url.host === 'localhost:8787' || url.host === '127.0.0.1:8787') url = new URL(url.pathname.slice(1) + url.search, BASE);
    if (url.href.startsWith(BASE)) {
      const rest = '/' + url.href.slice(BASE.length).split(/[?#]/)[0];
      if (rest === '/api/products') return origFetch(`${BASE}data/products.json`);
      if (rest === '/api/extension-info') return json({ name: MANIFEST.name, version: MANIFEST.version, web: true });
      if (rest === '/api/orders') {
        const data = await (await origFetch(`${BASE}data/orders.json`)).json();
        const now = Date.now();
        return json({ orders: data.orders.map(({ daysAgo, ...o }) => ({ ...o, orderedAt: now - daysAgo * DAY })) });
      }
      if (rest === '/search/api/tab') return json(fake11st(url.searchParams.get('kwd') || ''));
    }
    return origFetch(input, init);
  };

  // ------------------------------------------------------------ 처음 열 때 시연용 기록 넣기
  async function seed() {
    if (localStorage.getItem(SEED_KEY) === MANIFEST.version) return;
    await storage.local.clear();
    await storage.sync.clear();
    await storage.local.set({
      devIdentity: { id: '304857600000000099777', email: 'demo.video@example.com' },
      devPriceBaseURL: ORIGIN,
      shopOrigin: ORIGIN,
      meta: { onboardShown: true },
    });
    await dispatch({ type: 'GOOGLE_SIGNIN', confirm: true, agree: { age: true, terms: true, privacy: true } });
    const data = await (await origFetch(`${BASE}demo-data.json`)).json();
    await dispatch({ type: 'IMPORT_DATA', data });
    await dispatch({ type: 'SET_SETTINGS', settings: { assistant: { provider: 'rules' } } });
    localStorage.setItem(SEED_KEY, MANIFEST.version);
  }
  listening
    .then(seed)
    .catch((e) => console.warn('[소비가드 웹 체험판] 시연 기록 넣기 실패', e))
    .then(() => {
      markReady();
      for (const fn of installed) Promise.resolve().then(() => fn({ reason: 'update' })).catch(() => {});
    });

  // ------------------------------------------------------------ 맨 위 안내 띠
  function banner() {
    if (document.getElementById('sgw-banner')) return;
    const bar = document.createElement('div');
    bar.id = 'sgw-banner';
    bar.style.cssText = 'position:sticky;top:0;z-index:2147483000;display:flex;gap:12px;align-items:center;justify-content:center;flex-wrap:wrap;padding:8px 14px;background:#0f5257;color:#fff;font:600 14px/1.5 "Pretendard","Noto Sans KR","Malgun Gothic",system-ui,sans-serif';
    bar.innerHTML = `<span>🛡️ 소비가드 웹 체험판 v${MANIFEST.version} · 설치 없이 시연용 쇼핑몰에서 동작해요 (AI 없이 공개 규칙으로 판정)</span>`;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = '처음부터 다시';
    btn.style.cssText = 'all:unset;cursor:pointer;padding:3px 12px;border-radius:999px;background:#fff;color:#0f5257;font-weight:700';
    btn.onclick = () => {
      localStorage.removeItem(SEED_KEY);
      localStorage.removeItem('sgw_local');
      localStorage.removeItem('sgw_sync');
      sessionStorage.clear();
      location.href = BASE;
    };
    if (EXT_PAGE) {
      const back = document.createElement('a');
      back.href = BASE;
      back.textContent = '← 쇼핑몰로';
      back.style.cssText = 'color:#fff;font-weight:700;text-decoration:underline';
      bar.prepend(back);
    }
    bar.append(btn);
    document.body.prepend(bar);
  }
  if (document.body) banner();
  else document.addEventListener('DOMContentLoaded', banner);

  // ------------------------------------------------------------ 백그라운드(모듈) + 콘텐츠 스크립트 (manifest 순서 그대로, document_start처럼 head에서)
  const tags = [`<script type="module" src="${BASE}ext/background.js"><\/script>`];
  for (const cs of EXT_PAGE ? [] : MANIFEST.content_scripts) {
    for (const css of cs.css) tags.push(`<link rel="stylesheet" href="${BASE}ext/${css}">`);
    for (const js of cs.js) tags.push(`<script src="${BASE}ext/${js}"><\/script>`);
  }
  document.write(tags.join(''));
})();
