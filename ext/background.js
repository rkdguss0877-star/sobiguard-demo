// 소비가드 백그라운드 (service worker, ES module)
// - 계정: Google 계정으로 가입·로그인(크롬에 로그인된 계정 또는 Google 로그인 창), 또는 이 컴퓨터에서만 쓰는 이름 계정
//   세션은 암호화된 토큰, 기록은 계정마다 따로 (chrome.storage.local)
// - 백업: 중요한 기록을 압축해 chrome.storage.sync에 저장 → 같은 Google 계정의 크롬이면 다른 컴퓨터에서도 복원
// - 사용자별 기록 DB: 검색·상품 조회·장바구니·구매·보류·아낀 돈·결정·구매 후 만족도·개인 가중치
// - 가격 데이터: 상품별 가격 기록, 다른 쇼핑몰 같은 상품(11번가 검색·네이버 쇼핑 API·사용자가 본 검색 결과)
// - 자체 AI: Gemini → 이 컴퓨터의 AI(Ollama) → Claude → 규칙 기반 순서로 상품 상담·한눈에 분석·자기소개 글로 프로필 만들기
// - Gemini(v8.5): 상품 학습(상세페이지·상세 이미지·웹 검색으로 정리) · AI 리뷰 분석 · AI 가격 판단 · 웹 검색 가격 조사
// - 선택 기능: Gemini API, Claude API(AI 분석), 네이버 쇼핑 검색 API — 키는 여기서만 쓰고 쇼핑몰 페이지로 보내지 않음
import './lib/text.js';
import './lib/kb.js';
import './lib/profile.js';
import './lib/price.js';
import './lib/engine.js';
import './lib/specs.js';
import './lib/assistant.js';
import { analyzeProduct, evaluateAnswer, researchPrices, testConnection, describeError, setBaseURLForTests, MODELS, DEFAULT_MODEL } from './bg/ai.js';
import { localStatus, profileFromText, askProduct, summarizeProduct, setLocalBaseForTests, LOCAL_DEFAULT, readImagesAny, imageReadHelp, pickChunks } from './bg/assistant.js';
import { testGemini, setGeminiBaseForTests, useGeminiRestStore, GEMINI_MODELS, GEMINI_DEFAULT } from './bg/gemini.js';
import { learnProduct, analyzeReviewsAI, judgePrice, geminiAnalyzeProduct, geminiEvaluateAnswer, geminiResearchPrices, kstDate } from './bg/insights.js';
import { imageChunks, loadImages, chunkPlan, passPlan, renderChunks, grantPattern, patternHost, GRANT_PATTERN } from './bg/images.js';
import { naverShopSearch, testNaver } from './bg/naver.js';
import { chromeGoogleAccount, oauthGoogleAccount, redirectUrl, googleUserId, displayNameOf } from './bg/account.js';
import { writeBackup, readBackup, backupMeta, deleteBackup, mergeInto } from './bg/backup.js';
import { recordPrices, priceHistory, prunePrices, search11st } from './bg/prices.js';
import { emailAccounts, TERMS_VERSION } from './bg/email.js';

const T = globalThis.SGText;
const K = globalThis.SGKB;
const E = globalThis.SGEngine;
const PR = globalThis.SGPrice;
const PF = globalThis.SGProfile;
const DAY = T.DAY;
const DEFAULT_SHOP_ORIGIN = 'http://localhost:8787';
const TOKEN_TTL_MS = 365 * DAY;
const SITES = ['coupang', 'naver', '11st', 'moa'];

const store = {
  get: (keys) => chrome.storage.local.get(keys),
  set: (obj) => chrome.storage.local.set(obj),
  remove: (keys) => chrome.storage.local.remove(keys),
};

// ------------------------------------------------------------------ 암호화 (AES-GCM)
// 토큰과 API 키를 그대로 저장하지 않기 위한 장치. 키도 같은 저장소에 있으므로 '가리기' 수준의 보호임.
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const b64url = (obj) => btoa(unescape(encodeURIComponent(JSON.stringify(obj)))).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');

async function cryptoKey() {
  const { cryptoKey: jwk } = await store.get('cryptoKey');
  if (jwk) return crypto.subtle.importKey('jwk', jwk, 'AES-GCM', true, ['encrypt', 'decrypt']);
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  await store.set({ cryptoKey: await crypto.subtle.exportKey('jwk', key) });
  return key;
}
async function encrypt(text) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await cryptoKey(), new TextEncoder().encode(text));
  return { iv: b64(iv), data: b64(data) };
}
async function decrypt(box) {
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, await cryptoKey(), unb64(box.data));
  return new TextDecoder().decode(plain);
}

function issueToken(userId, displayName, provider, email = null) {
  const now = Date.now();
  return `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({ sub: userId, name: displayName, provider, email, iat: now, exp: now + TOKEN_TTL_MS })}.${b64(crypto.getRandomValues(new Uint8Array(24))).replace(/=+$/, '')}`;
}
function parseToken(token) {
  try {
    return JSON.parse(decodeURIComponent(escape(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')))));
  } catch {
    return null;
  }
}
function userIdFrom(loginId) {
  let h = 0;
  for (const ch of loginId.toLowerCase()) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return `u_${h.toString(36)}`;
}

// ------------------------------------------------------------------ 사용자 DB
const dbKey = (uid) => `db:${uid}`;

function defaultSettings() {
  return {
    holdMinutes: 3,
    budgetSkipped: false,
    sites: Object.fromEntries(SITES.map((s) => [s, true])),
    ai: { enabled: false, model: DEFAULT_MODEL },
    // Gemini: search(웹 검색 — 결제 등록한 키만 됨) · autoLearn(상품을 열면 상세페이지를 읽어 정리) · autoReviews · autoPrice · dailyCap(자동 분석 하루 최대 횟수)
    gemini: { enabled: false, model: GEMINI_DEFAULT, search: true, autoLearn: true, autoReviews: true, autoPrice: true, dailyCap: 80 },
    // 자체 AI: auto(Gemini → 이 컴퓨터의 AI → Claude → 규칙) · gemini · local · claude · rules
    assistant: { provider: 'auto', local: { url: LOCAL_DEFAULT.url, model: LOCAL_DEFAULT.model } },
    // 쇼핑몰 회원 여부 (쿠팡 로켓와우: null 모름 · true 회원 · false 아님) — 와우할인가를 내 가격으로 볼지
    shop: { coupangWow: null },
    naverApi: { enabled: false },
    panel: { autoOpen: true },
  };
}

const DB_VERSION = 8;

function emptyDb(displayName, extra = {}) {
  return {
    version: DB_VERSION,
    profile: { displayName, createdAt: Date.now(), provider: 'local', email: null, picture: null, traits: null, goal: null, payday: null, ...extra },
    budget: null,
    settings: defaultSettings(),
    searchLogs: [],
    views: {},
    cart: {},
    purchases: [],
    holds: {},
    savings: [],
    decisions: [],
    feedback: [],      // 구매 후 만족도 답변 {orderId, stage, rating, group, items, ts}
    checkins: [],      // 물어볼 예정인 만족도 확인 {orderId, stage(3·14일), dueAt, done}
    model: null,       // 개인 가중치 {n, bias, w}
    pending: null,
    syncedAt: null,
    updatedAt: Date.now(),
  };
}

/** v6.x·v7 기록을 v8 형식으로 (빠진 칸 채우기, 구매 기록 분류) */
function migrate(db, displayName) {
  const base = emptyDb(displayName);
  const out = { ...base, ...db };
  out.profile = { ...base.profile, ...(db.profile || {}) };
  out.settings = { ...base.settings, ...(db.settings || {}) };
  out.settings.sites = { ...base.settings.sites, ...((db.settings || {}).sites || {}) };
  out.settings.ai = { ...base.settings.ai, ...((db.settings || {}).ai || {}) };
  out.settings.naverApi = { ...base.settings.naverApi, ...((db.settings || {}).naverApi || {}) };
  out.settings.panel = { ...base.settings.panel, ...((db.settings || {}).panel || {}) };
  out.settings.assistant = { ...base.settings.assistant, ...((db.settings || {}).assistant || {}) };
  out.settings.assistant.local = { ...base.settings.assistant.local, ...(((db.settings || {}).assistant || {}).local || {}) };
  out.settings.gemini = { ...base.settings.gemini, ...((db.settings || {}).gemini || {}) };
  out.settings.shop = { ...base.settings.shop, ...((db.settings || {}).shop || {}) };
  for (const k of ['views', 'cart', 'holds']) out[k] = out[k] || {};
  for (const k of ['searchLogs', 'purchases', 'savings', 'decisions', 'feedback', 'checkins']) out[k] = Array.isArray(out[k]) ? out[k] : [];
  out.purchases = out.purchases.map((o) => (o.typeId ? o : { ...o, ...classifyOrder(o) }));
  out.searchLogs = out.searchLogs.map((l) => (l.typeId !== undefined ? l : { ...l, typeId: classifyQuery(l.keyword) }));
  out.version = DB_VERSION;
  return out;
}

function classifyOrder(o) {
  const c = K.classify({ name: o.name, categoryPath: o.categoryPath || (o.category ? [o.category] : []) });
  return { typeId: c.typeId, group: c.group };
}
function classifyQuery(q) {
  const c = K.classify({ name: T.stripResearchWords(q) });
  return c.type ? c.typeId : null;
}

async function currentSession() {
  const { session } = await store.get('session');
  if (!session) return null;
  try {
    const claims = parseToken(await decrypt(session.token));
    if (!claims || claims.exp < Date.now()) return null;
    return { userId: claims.sub, displayName: claims.name, provider: claims.provider, email: claims.email || null, loginAt: claims.iat };
  } catch {
    return null;
  }
}

async function loadDb(uid, displayName) {
  const data = (await store.get(dbKey(uid)))[dbKey(uid)];
  if (!data) return null;
  if (data.version !== DB_VERSION) return migrate(data, displayName || (data.profile && data.profile.displayName) || '사용자');
  // 같은 v8 안에서 새로 생긴 설정 칸 채우기 (8.2: 자체 AI · 8.5: Gemini·쇼핑몰 회원)
  const def = defaultSettings();
  if (!data.settings.assistant) data.settings.assistant = def.assistant;
  data.settings.gemini = { ...def.gemini, ...(data.settings.gemini || {}) };
  data.settings.shop = { ...def.shop, ...(data.settings.shop || {}) };
  return data;
}

async function saveDb(uid, db) {
  db.updatedAt = Date.now();
  await store.set({ [dbKey(uid)]: db });
}

// 같은 사용자 DB를 동시에 고치지 않도록 순서대로 처리
let queue = Promise.resolve();
function withDb(fn, { backup = false } = {}) {
  const run = queue.then(async () => {
    const s = await currentSession();
    if (!s) throw new Error('NOT_LOGGED_IN');
    const db = (await loadDb(s.userId, s.displayName)) || emptyDb(s.displayName);
    const result = await fn(db, s);
    await saveDb(s.userId, db);
    if (backup) scheduleBackup();
    return result;
  });
  queue = run.catch(() => {});
  return run;
}

// ------------------------------------------------------------------ 백업 (chrome.storage.sync)
// 기록이 바뀌면 30초 뒤에 한 번 백업 (그사이 또 바뀌면 다시 30초 — 동기화 저장소 쓰기 한도를 지키기 위해)
function scheduleBackup() {
  if (chrome.alarms) chrome.alarms.create('sg-backup', { delayInMinutes: 0.5 });
}

async function backupNow() {
  const s = await currentSession();
  if (!s) return { ok: false, error: '로그인하지 않았어요' };
  const db = await loadDb(s.userId, s.displayName);
  if (!db) return { ok: false, error: '기록이 없어요' };
  try {
    const meta = await writeBackup(s.userId, db);
    await store.set({ [`backupAt:${s.userId}`]: meta.ts });
    return { ok: true, meta };
  } catch (e) {
    return { ok: false, error: /QUOTA/i.test(e.message || '') ? '크롬 동기화 저장 공간이 꽉 찼어요' : e.message };
  }
}

/** 백업에서 가져와 합치기 (로그인할 때, 또는 설정에서 '복원') */
async function restoreInto(uid, displayName) {
  const b = await readBackup(uid).catch(() => null);
  if (!b) return null;
  return withSessionDb(uid, displayName, (db) => mergeInto(db, b.data));
}

/** 로그인 전후처럼 세션 없이 특정 계정 DB를 고칠 때 */
function withSessionDb(uid, displayName, fn) {
  const run = queue.then(async () => {
    const db = (await loadDb(uid, displayName)) || emptyDb(displayName);
    const result = await fn(db);
    await saveDb(uid, db);
    return result;
  });
  queue = run.catch(() => {});
  return run;
}

async function shopOrigin() {
  return (await store.get('shopOrigin')).shopOrigin || DEFAULT_SHOP_ORIGIN;
}

// ------------------------------------------------------------------ 비밀값 (API 키)
async function getSecrets() {
  const { secrets } = await store.get('secrets');
  if (!secrets) return {};
  try {
    return JSON.parse(await decrypt(secrets));
  } catch {
    return {};
  }
}
async function setSecrets(patch) {
  const cur = await getSecrets();
  const next = { ...cur };
  for (const [k, v] of Object.entries(patch)) {
    if (v === null || v === '') delete next[k];
    else if (typeof v === 'string') next[k] = v.trim();
  }
  await store.set({ secrets: await encrypt(JSON.stringify(next)) });
  return secretStatus(next);
}
function secretStatus(s) {
  const mask = (v) => (v ? `${v.slice(0, 7)}…${v.slice(-4)}` : null);
  return { anthropic: !!s.anthropicKey, anthropicMasked: mask(s.anthropicKey), gemini: !!s.geminiKey, geminiMasked: mask(s.geminiKey), naver: !!(s.naverId && s.naverSecret), naverMasked: mask(s.naverId) };
}

// ------------------------------------------------------------------ 캐시·시장가
async function cacheGet(key) {
  const k = `c:${key}`;
  const v = (await store.get(k))[k];
  if (!v || v.expires < Date.now()) return null;
  return v.data;
}
async function cacheSet(key, data, ttlMs) {
  await store.set({ [`c:${key}`]: { data, expires: Date.now() + ttlMs } });
}
async function cleanup() {
  const all = await store.get(null);
  const now = Date.now();
  const stale = Object.entries(all).filter(([k, v]) => k.startsWith('c:') && (!v || v.expires < now)).map(([k]) => k);
  if (stale.length) await store.remove(stale);
}

async function marketAdd(typeId, items) {
  if (!typeId || !items || !items.length) return { count: 0 };
  const k = `market:${typeId}`;
  const now = Date.now();
  const cur = ((await store.get(k))[k] || []).filter((i) => now - i.ts < 30 * DAY);
  const byKey = new Map(cur.map((i) => [i.key, i]));
  for (const i of items) {
    if (!i.key || !i.price) continue;
    byKey.set(i.key, { key: i.key, site: i.site, name: T.truncate(i.name, 120), price: i.price, rating: i.rating ?? null, reviewCount: i.reviewCount ?? null, url: i.url || null, ts: now });
  }
  const list = [...byKey.values()].sort((a, b) => b.ts - a.ts).slice(0, 300);
  await store.set({ [k]: list });
  return { count: list.length };
}
async function marketGet(typeId) {
  const k = `market:${typeId}`;
  return (await store.get(k))[k] || [];
}

// ------------------------------------------------------------------ 계정
async function startSession(userId, displayName, provider, email = null) {
  await store.set({ session: { token: await encrypt(issueToken(userId, displayName, provider, email)) } });
}

// ---- 이메일 회원가입·로그인 (회원가입 페이지) — 비밀번호는 암호화한 값만 이 컴퓨터에 저장 (bg/email.js)
const emailAcct = emailAccounts(store);

async function emailSession(account, { isNew = false } = {}) {
  const uid = account.uid;
  const restored = await restoreInto(uid, account.name);
  const profile = await withSessionDb(uid, account.name, (db) => {
    db.profile = { ...db.profile, provider: 'email', email: account.email, lastLoginAt: Date.now() };
    if (isNew) db.profile.terms = { version: TERMS_VERSION, at: Date.now() };
    if (!db.profile.displayName || (isNew && !restored)) db.profile.displayName = account.name;
    return db.profile;
  });
  await startSession(uid, profile.displayName, 'email', account.email);
  scheduleBackup();
  refreshBadge();
  return { status: 'ok', isNew: isNew && !restored, restored, displayName: profile.displayName, email: account.email, hasTraits: !!profile.traits };
}

const fromExtensionPage = (sender) => !!sender && String(sender.url || '').startsWith(chrome.runtime.getURL(''));

async function emailSignup(m) {
  const r = await emailAcct.signup(m);
  if (!r.ok) return { status: 'error', fields: r.fields, exists: !!r.exists };
  return emailSession(r.account, { isNew: true });
}

async function emailLogin(m) {
  const r = await emailAcct.login(m);
  if (!r.ok) return { status: 'error', error: r.error, locked: !!r.locked };
  return emailSession(r.account);
}

/** 이 컴퓨터에서만 쓰는 이름 계정 (Google 없이) */
async function login({ loginId }) {
  const displayName = String(loginId || '').trim() || 'guest';
  const userId = userIdFrom(displayName);
  await startSession(userId, displayName, 'local');
  if (!(await loadDb(userId, displayName))) await saveDb(userId, emptyDb(displayName));
  return { userId, displayName };
}

async function oauthClientId() {
  return (await store.get('oauthClientId')).oauthClientId || null;
}

/**
 * Google 계정 고르기
 *  - 설정에 OAuth 클라이언트 ID가 있으면 Google 로그인 창 (그 창이 곧 확인 단계)
 *  - 없으면 크롬에 로그인된 Google 계정 → 화면에서 "이 계정으로 계속할까요?" 확인을 한 번 받음
 */
async function pickGoogleAccount({ confirm, useChrome }) {
  const clientId = await oauthClientId();
  if (clientId && !useChrome) return { acct: await oauthGoogleAccount(clientId) };
  const acct = await chromeGoogleAccount();
  if (!acct) return { result: { status: 'no-account', oauth: !!clientId } };
  if (!confirm) return { result: { status: 'confirm', email: acct.email, method: 'chrome' } };
  return { acct };
}

/** Google 계정으로 가입·로그인. 새 컴퓨터·재설치라면 백업에서 기록을 먼저 복원 */
async function googleSignIn({ confirm = false, useChrome = false, agree = null } = {}) {
  const { acct, result } = await pickGoogleAccount({ confirm, useChrome });
  if (result) return result;
  const uid = googleUserId(acct.id);
  const name = displayNameOf(acct);
  const existed = !!(await loadDb(uid, name));
  const restored = await restoreInto(uid, name);
  const profile = await withSessionDb(uid, name, (db) => {
    db.profile = { ...db.profile, provider: 'google', googleId: acct.id, email: acct.email || db.profile.email, picture: acct.picture || db.profile.picture, lastLoginAt: Date.now() };
    if (agree && agree.age && agree.terms && agree.privacy) db.profile.terms = { version: TERMS_VERSION, at: Date.now() };
    if (!db.profile.displayName || (!existed && !restored)) db.profile.displayName = name;
    return db.profile;
  });
  await startSession(uid, profile.displayName, 'google', acct.email);
  scheduleBackup();
  refreshBadge();
  return { status: 'ok', isNew: !existed && !restored, restored, displayName: profile.displayName, email: acct.email, hasTraits: !!profile.traits, method: acct.method };
}

/** 이름 계정으로 쓰던 기록을 Google 계정으로 옮기기 (기존 기록은 지우지 않음) */
async function linkGoogle({ confirm = false, useChrome = false } = {}) {
  const s = await currentSession();
  if (!s) return { status: 'error', error: '먼저 로그인해 주세요' };
  if (s.provider === 'google') return { status: 'already', email: s.email };
  const { acct, result } = await pickGoogleAccount({ confirm, useChrome });
  if (result) return result;
  const uid = googleUserId(acct.id);
  const local = (await loadDb(s.userId, s.displayName)) || emptyDb(s.displayName);
  await restoreInto(uid, s.displayName);
  const profile = await withSessionDb(uid, s.displayName, (db) => {
    mergeInto(db, { ...local, ts: local.updatedAt || Date.now() });
    db.profile = { ...db.profile, ...local.profile, provider: 'google', googleId: acct.id, email: acct.email || null, picture: acct.picture || null, linkedFrom: s.userId, lastLoginAt: Date.now() };
    return db.profile;
  });
  await startSession(uid, profile.displayName, 'google', acct.email);
  scheduleBackup();
  return { status: 'ok', linked: true, displayName: profile.displayName, email: acct.email };
}

// ------------------------------------------------------------------ 구매 후 만족도
const CHECKIN_FIRST = 3;
const CHECKIN_SECOND = 14;

function addCheckin(db, order, stage, items) {
  if (!order || !order.orderId || db.checkins.some((c) => c.orderId === order.orderId && c.stage === stage)) return;
  db.checkins.push({
    orderId: order.orderId, key: order.key || null, name: order.name, price: order.price, qty: order.qty || 1,
    group: order.group, typeId: order.typeId, site: order.site, stage,
    dueAt: (order.orderedAt || Date.now()) + stage * DAY, done: false, items: items || null,
  });
  if (db.checkins.length > 100) db.checkins.splice(0, db.checkins.length - 100);
}

function dueCheckins(db, now = Date.now()) {
  return db.checkins.filter((c) => !c.done && c.dueAt <= now && now - c.dueAt < 45 * DAY).sort((a, b) => a.dueAt - b.dueAt);
}

async function refreshBadge() {
  if (!chrome.action) return;
  const s = await currentSession();
  const db = s ? await loadDb(s.userId, s.displayName) : null;
  const n = db ? dueCheckins(db).length : 0;
  await chrome.action.setBadgeText({ text: n ? String(n) : '' });
  if (n) await chrome.action.setBadgeBackgroundColor({ color: '#1f6feb' });
}

// ------------------------------------------------------------------ 다른 쇼핑몰 가격
const HOUR = 60 * 60 * 1000;

/** 이 상품의 가격 기록 + 다른 쇼핑몰의 같은 상품 (12시간 캐시). pool은 찾은 상품 전체(비슷한 상품 비교용) */
async function priceLookup(product, typeId, external = true, poolQuery = null) {
  if (!product || !product.key) return { history: null, offers: [], pool: [], sources: {} };
  const history = await priceHistory(product.key);
  const query = PR.cleanName(product.name, 6);
  const cacheKey = `offers2:${product.key}`;
  const cached = external ? await cacheGet(cacheKey) : null;
  if (cached) return { history, ...cached, cached: true };
  let items = [];
  const sources = {};
  // 11번가 상품은 같은 상품(다른 쇼핑몰)이 아니라 '비슷한 상품'을 모으려고 분류 이름(예: 건조기시트)으로 11번가를 검색
  const q11 = product.site === '11st' ? poolQuery || query : query;
  if (external && q11) {
    const { backoff11st = 0 } = await store.get('backoff11st');
    if (Date.now() < backoff11st) sources['11st'] = 'paused';
    else {
      try {
        const found = (await search11st(q11)).filter((i) => i.key !== product.key);
        items = items.concat(found);
        sources['11st'] = found.length;
        recordPrices(found).catch(() => {});
      } catch {
        sources['11st'] = 'error';
        await store.set({ backoff11st: Date.now() + HOUR });
      }
    }
  }
  const st = await stateFor();
  if (external && st.loggedIn && st.naverApi.enabled && query) {
    try {
      const secrets = await getSecrets();
      const found = await naverShopSearch({ clientId: secrets.naverId, clientSecret: secrets.naverSecret, query, display: 40 });
      items = items.concat(found);
      sources.naver = found.length;
      recordPrices(found).catch(() => {});
    } catch {
      sources.naver = 'error';
    }
  }
  const fetched = items.slice(0, 80).map(({ key, site, mall, name, price, rating, reviewCount, url }) => ({ key, site, mall, name, price, rating, reviewCount, url }));
  if (typeId) {
    const seen = (await marketGet(typeId)).filter((i) => i.site !== product.site);
    items = items.concat(seen);
    sources.seen = seen.length;
  }
  const out = { offers: PR.matchOffers(product, items), pool: fetched, sources, query };
  // 어느 한 곳이라도 실패했으면 1시간 뒤에 다시 찾아봄
  await cacheSet(cacheKey, out, Object.values(sources).includes('error') ? HOUR : 12 * HOUR);
  return { history, ...out };
}

/**
 * 최근 본 상품의 가격을 하루 한 번 확인 — 가격 그래프가 주식처럼 하루 한 칸씩 채워지도록
 *  - 11번가 상품: 11번가 검색(검색 화면이 쓰는 공개 API)에서 같은 상품 번호를 찾아 기록
 *  - 쿠팡·네이버 상품: 쇼핑몰이 자동 요청을 막으므로 그 쇼핑몰은 부르지 않고, 11번가의 같은 상품 가격만 함께 기록 (priceLookup, 12시간 캐시)
 *  최근 30일 안에 본 상품 중 최대 8개, 같은 상품은 20시간에 한 번, 요청 사이 1.5초 쉼
 */
async function refreshWatchedPrices(max = 8) {
  const s = await currentSession();
  if (!s) return 0;
  const db = await loadDb(s.userId, s.displayName);
  const now = Date.now();
  const { priceChecks = {} } = await store.get('priceChecks');
  const views = Object.values(db.views || {})
    .filter((v) => v.key && v.name && v.site && v.site !== 'moa' && now - v.lastSeenAt < 30 * T.DAY && now - (priceChecks[v.key] || 0) > 20 * HOUR)
    .sort((a, b) => b.lastSeenAt - a.lastSeenAt)
    .slice(0, max);
  let done = 0;
  for (const v of views) {
    const { backoff11st = 0 } = await store.get('backoff11st');
    if (Date.now() < backoff11st) break;
    priceChecks[v.key] = Date.now();
    try {
      if (v.site === '11st') await recordPrices(await search11st(PR.cleanName(v.name, 6)));
      else await priceLookup({ key: v.key, site: v.site, name: v.name, price: v.price }, v.typeId, true);
      done += 1;
    } catch {
      await store.set({ backoff11st: Date.now() + HOUR });
      break;
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  for (const k of Object.keys(priceChecks)) if (now - priceChecks[k] > 40 * T.DAY) delete priceChecks[k];
  await store.set({ priceChecks });
  return done;
}

async function demoOrders() {
  // 1) 시연용 쇼핑몰이 켜져 있으면 그 주문 API, 2) 아니면 확장프로그램에 들어 있는 예시 데이터
  try {
    const res = await fetch(`${await shopOrigin()}/api/orders`, { cache: 'no-store' });
    if (res.ok) return (await res.json()).orders;
  } catch {
    // 쇼핑몰이 꺼져 있음
  }
  const res = await fetch(chrome.runtime.getURL('data/demo-orders.json'));
  const now = Date.now();
  return (await res.json()).orders.map(({ daysAgo, ...o }) => ({ ...o, orderedAt: now - daysAgo * DAY }));
}

function normalizeOrder(o, source) {
  const price = Math.round(Number(o.price) || 0);
  return {
    orderId: o.orderId || `${source}-${T.normalize(o.name).slice(0, 30)}-${price}-${new Date(o.orderedAt || Date.now()).toISOString().slice(0, 10)}`,
    key: o.key || null,
    name: T.truncate(o.name, 120),
    price,
    qty: Math.max(1, Number(o.qty) || 1),
    orderedAt: Number(o.orderedAt) || Date.now(),
    site: o.site || null,
    source,
    ...classifyOrder(o),
  };
}

function addOrders(db, orders, source) {
  const known = new Set(db.purchases.map((o) => o.orderId));
  let added = 0;
  for (const raw of orders) {
    if (!raw || !raw.name || !(Number(raw.price) > 0)) continue;
    const o = normalizeOrder(raw, source);
    if (known.has(o.orderId)) continue;
    known.add(o.orderId);
    db.purchases.push(o);
    added += 1;
  }
  db.purchases.sort((a, b) => a.orderedAt - b.orderedAt);
  if (db.purchases.length > 1000) db.purchases.splice(0, db.purchases.length - 1000);
  return added;
}

async function aiConfig(db) {
  // 개발·테스트 전용: 저장소에 devAiBaseURL이 있으면 가짜 Claude 서버로 보냄 (일반 사용자에게는 없음)
  setBaseURLForTests((await store.get('devAiBaseURL')).devAiBaseURL || null);
  const secrets = await getSecrets();
  const enabled = !!(db && db.settings.ai.enabled && secrets.anthropicKey);
  return { enabled, apiKey: secrets.anthropicKey, model: (db && db.settings.ai.model) || DEFAULT_MODEL };
}

// ------------------------------------------------------------------ Gemini 연결 정보·사용량
const keyMask = (k) => (k ? `${k.slice(0, 6)}…${k.slice(-4)}` : '');

/** 붐벼서 잠시 쉬게 한 Gemini 모델 기억을 서비스 워커가 다시 켜져도 이어 씀 (브라우저를 닫으면 지워지는 session 저장소) */
let geminiRestLoaded = false;
async function loadGeminiRest() {
  if (geminiRestLoaded) return;
  geminiRestLoaded = true;
  try {
    const saved = (await chrome.storage.session.get('geminiRest')).geminiRest || {};
    useGeminiRestStore({ saved, save: (obj) => chrome.storage.session.set({ geminiRest: obj }) });
  } catch {
    // session 저장소를 못 쓰면 이번 서비스 워커 동안만 기억
  }
}

/** Gemini 설정 (키는 백그라운드 밖으로 나가지 않음). search: 설정에서 켰고, 이 키가 검색을 못 쓴다고 확인되지 않았을 때 */
async function geminiConfig(db) {
  // 개발·테스트 전용: 저장소에 devGeminiBaseURL이 있으면 가짜 Gemini 서버로 보냄 (일반 사용자에게는 없음)
  setGeminiBaseForTests((await store.get('devGeminiBaseURL')).devGeminiBaseURL || null);
  await loadGeminiRest();
  const secrets = await getSecrets();
  const g = { ...defaultSettings().gemini, ...((db && db.settings.gemini) || {}) };
  const apiKey = secrets.geminiKey || '';
  const blocked = (await store.get('geminiSearchBlocked')).geminiSearchBlocked;
  const searchBlocked = !!(blocked && blocked.key === keyMask(apiKey) && blocked.until > Date.now());
  // '내 컴퓨터 AI만'·'Claude만'·'AI 없이'를 고르면 Gemini는 쓰지 않음 (상품 정보가 Google로 가지 않게)
  const provider = ((db && db.settings.assistant) || {}).provider || 'auto';
  return { ...g, enabled: !!(g.enabled && apiKey) && ['auto', 'gemini'].includes(provider), apiKey, search: g.search !== false && !searchBlocked, searchBlocked };
}

/** 이 키가 웹 검색을 못 쓰면(무료 등급) 하루 동안 검색을 시도하지 않음 — 매번 실패했다가 다시 묻느라 느려지지 않게 */
async function noteSearch(gemini, r) {
  if (!gemini || !gemini.apiKey || !r) return;
  if (r.searchBlocked) await store.set({ geminiSearchBlocked: { key: keyMask(gemini.apiKey), until: Date.now() + DAY } });
  else if (r.searched) await store.remove('geminiSearchBlocked');
}

/** 자동 분석(상품을 열 때 저절로 하는 것) 하루 한도 — 무료 등급의 하루 요청 수를 다 쓰지 않게. 버튼·질문은 한도와 상관없이 */
async function geminiAutoAllowed(gemini) {
  const day = kstDate();
  const u = (await store.get('geminiUsage')).geminiUsage;
  const cur = u && u.day === day ? u : { day, auto: 0, all: 0 };
  if (cur.auto >= (Number(gemini.dailyCap) || 80)) return false;
  cur.auto += 1;
  cur.all += 1;
  await store.set({ geminiUsage: cur });
  return true;
}

/** 자체 AI 설정: 사용 순서 + Gemini·Claude 연결 정보 (키는 백그라운드 밖으로 나가지 않음) */
async function assistantConfig(db) {
  setLocalBaseForTests((await store.get('devLocalAiBaseURL')).devLocalAiBaseURL || null);
  const prefs = (db && db.settings.assistant) || defaultSettings().assistant;
  const cfg = await aiConfig(db);
  const gemini = await geminiConfig(db);
  return { prefs, gemini, claude: { enabled: cfg.enabled, apiKey: cfg.apiKey, model: cfg.model } };
}

/** 결제 질문 준비·답변 판정·가격 조사에 쓸 클라우드 AI: 사용 순서 설정에 맞춰 Gemini 먼저, 아니면 Claude */
async function cloudAi(db) {
  const { prefs, gemini, claude } = await assistantConfig(db);
  const p = prefs.provider || 'auto';
  const useG = gemini.enabled && ['auto', 'gemini'].includes(p);
  // Claude는 예전처럼 'AI 분석 사용'을 켰으면 씀 ('Gemini만'을 고른 경우만 빼고)
  const useC = claude.enabled && p !== 'gemini';
  return { gemini: useG ? gemini : null, claude: useC ? claude : null, provider: p };
}

async function currentDb() {
  const s = await currentSession();
  return s ? loadDb(s.userId, s.displayName) : null;
}

// ------------------------------------------------------------------ 상세 이미지 읽기
// 판매자가 상세 이미지를 쇼핑몰이 아닌 다른 이미지 서버에 올린 경우(11번가에 많음), 그 사이트는 사용자가 한 번 허락해야 받을 수 있음.
// 허락 범위는 이미지 서버의 사이트 하나 (예: https://*.ssgcdn.com/*) — 모든 사이트(https://*/*)를 한꺼번에 달라고 하지 않음
async function canFetchHost(url) {
  try {
    return await chrome.permissions.contains({ origins: [`${new URL(url).origin}/*`] });
  } catch {
    return false; // 매니페스트에 없는 범위면 오류가 남 → 허락 안 된 것으로
  }
}

/**
 * 판매자가 '상세페이지 참조'라고만 적은 항목을 AI가 상세 이미지에서 읽어 옴 (버튼을 눌렀을 때만, 결과는 30일 보관)
 * @param {{key, name, urls:string[], fields:string[], skipPermission?:boolean}} m
 *   skipPermission: 허락 안 된 이미지 서버의 이미지는 빼고, 받을 수 있는 것만 읽음
 */
/** 같은 항목인지 (예: '정격전압, 소비전력'과 '소비전력') */
function sameField(a, b) {
  const SP = globalThis.SGSpecs;
  return a === b || SP.factKeys(a).some((k) => SP.factKeys(b).includes(k));
}

/** AI가 읽어 온 값 중 요청한 항목(또는 같은 종류)만, 값이 비었거나 '모름'인 것은 뺌 */
function cleanImageItems(data, fields) {
  return (Array.isArray(data && data.items) ? data.items : [])
    .map((it) => ({ label: T.truncate(String((it && it.label) || '').trim(), 30), value: T.truncate(String((it && it.value) || '').replace(/\s+/g, ' ').trim(), 80) }))
    .filter((it) => it.value && !/^(없음|모름|알 수 없음|확인 불가|해당 없음|-)$/.test(it.value) && !globalThis.SGSpecs.isRefValue(it.value) && fields.some((f) => sameField(f, it.label)));
}

/**
 * 상세 이미지 읽기 ('AI로 읽어 오기' 버튼): 상세 이미지를 최대 16장(맨 위 4장 + 맨 아래 쪽) 받아,
 *  조각을 맨 위 조금 + 맨 아래부터 12개씩 최대 두 번 읽음 — 첫 번째에서 다 찾으면 거기서 끝
 *  (실제 쿠팡: 위에서부터 몇 장만 읽어 맨 아래 사양 표의 정격전압·KC 인증을 놓쳤음)
 */
async function readDetailImages(m) {
  const urls = [...new Set((m.urls || []).filter((u) => /^https?:\/\//.test(String(u))))].slice(0, 40);
  const fields = [...new Set((m.fields || []).map((f) => T.truncate(String(f).trim(), 30)).filter(Boolean))].slice(0, 12);
  if (!urls.length || !fields.length) return { ok: false, error: '읽을 이미지나 항목이 없어요.' };
  const cacheKey = `imgread2:${m.key}:${fields.join('|')}:${urls.length}`;
  const cached = await cacheGet(cacheKey);
  if (cached) return { ...cached, cached: true };
  const got = await loadImages(urls, { max: 16, head: 4 });
  const blocked = [];
  for (const u of got.failed) if (!(await canFetchHost(u))) blocked.push(u);
  const origins = [...new Set(blocked.map(grantPattern).filter(Boolean))].slice(0, 6);
  if (origins.length && !m.skipPermission) {
    return { ok: false, needPermission: true, origins, hosts: origins.map(patternHost), blocked: blocked.length, readable: got.imgs.length > 0 };
  }
  const skipped = got.skipped - blocked.length;
  if (!got.imgs.length) {
    return { ok: false, error: got.skipped ? "쇼핑몰이 이미지를 밖에서 받지 못하게 막아 두었어요. '상세 이미지 보기'로 직접 확인해 주세요." : '읽을 만한 상세 이미지가 없어요.' };
  }
  const plan = chunkPlan(got.imgs);
  const passes = passPlan(plan.length, 12, 2);
  const { prefs, gemini, claude } = await assistantConfig(await currentDb());
  let items = [];
  let last = null;
  let used = 0;
  let ms = 0;
  let rounds = 0;
  const seen = new Set();
  for (const idxs of passes) {
    const left = fields.filter((f) => !items.some((it) => sameField(f, it.label)));
    if (!left.length) break;
    const { chunks, images } = await renderChunks(got.imgs, plan, idxs);
    if (!chunks.length) continue;
    const r = await readImagesAny({ prefs, gemini, claude, images: chunks, name: m.name, fields: left });
    if (!r.data) {
      // 이미지는 받았는데 AI가 없거나 막힌 경우: 몇 장 받았는지도 알려 줌 (이미지 문제가 아니라 AI 연결 문제라는 걸 알 수 있게)
      if (!last) return { ok: false, error: imageReadHelp(r.tried), read: got.imgs.length, total: got.total, skipped, blocked: blocked.length };
      break;
    }
    rounds += 1;
    last = r;
    used += r.used || chunks.length;
    ms += r.ms || 0;
    // 내 컴퓨터 AI는 받은 조각 중 일부만 씀 (앞 1/3 + 뒤) → 실제로 쓴 이미지만 셈
    const usedIdx = r.used && r.used < idxs.length ? pickChunks([...idxs].sort((a, b) => a - b), r.used) : idxs;
    for (const k of usedIdx) if (plan[k] && images.has(got.imgs[plan[k].i].at)) seen.add(got.imgs[plan[k].i].at);
    items = items.concat(cleanImageItems(r.data, left));
    // 내 컴퓨터 AI(CPU)는 한 번에 수십 초씩 걸려 한 번만
    if (r.source === 'local') break;
  }
  if (!last) return { ok: false, error: '상세 이미지를 읽을 조각으로 나누지 못했어요.', read: 0, total: got.total, skipped, blocked: blocked.length };
  const out = { ok: true, items, source: last.source, model: last.model || null, read: seen.size, total: got.total, rounds, skipped, blocked: blocked.length, used, ms: ms || null };
  // 허락 안 한 이미지를 빼고 읽은 결과는 보관하지 않음 (나중에 허락하면 전부 다시 읽게)
  if (!blocked.length) await cacheSet(cacheKey, out, 30 * DAY);
  return out;
}

// ------------------------------------------------------------------ Gemini: 상품 학습 · 리뷰 분석 · 가격 판단
/**
 * 상품 학습: 상품 화면의 표·상세 설명 글·상세 이미지(+웹 검색)를 Gemini가 읽고 정리 (같은 상품은 7일 보관)
 *  자동(상품을 열 때)이면 하루 한도 안에서만, 다른 사이트 이미지 서버의 이미지는 허락 없이 받을 수 있는 것만
 * @param {{product, rows, fields, text, urls, auto, fresh}} m
 */
async function learnHandler(m) {
  const p = m.product || {};
  if (!p.key || !p.name) return { ok: false, error: '상품 정보가 없어요.' };
  const gemini = await geminiConfig(await currentDb());
  if (!gemini.enabled) return { ok: false, disabled: true };
  const cacheKey = `learn:${gemini.model}:${p.key}`;
  if (!m.fresh) {
    const cached = await cacheGet(cacheKey);
    if (cached) return { ...cached, cached: true };
  }
  const rows = (Array.isArray(m.rows) ? m.rows : []).slice(0, 40).map((r) => ({ label: T.truncate(String(r.label || ''), 30), value: T.truncate(String(r.value || ''), 100), ref: !!r.ref, missing: !!r.missing, generic: !!r.generic }));
  const fields = [...new Set((m.fields || []).map((f) => T.truncate(String(f).trim(), 30)).filter(Boolean))].slice(0, 12);
  // 상세 이미지: 이미지로만 적힌 항목이 있거나 글이 짧으면 읽음 (맨 위 조금 + 맨 아래 쪽 — 사양 표는 보통 맨 아래)
  const urls = [...new Set((m.urls || []).filter((u) => /^https?:\/\//.test(String(u))))].slice(0, 40);
  const text = String(m.text || '').slice(0, 8000);
  // 읽을 것이 거의 없고 웹 검색도 못 쓰면 상품명만 보고 지어낼 수밖에 없어서 하지 않음
  if (!rows.length && text.length < 200 && !urls.length && !gemini.search) return { ok: false, none: true };
  if (m.auto && (!gemini.autoLearn || !(await geminiAutoAllowed(gemini)))) return { ok: false, skipped: true };
  let images = [];
  let imageInfo = { read: 0, skipped: 0 };
  if (urls.length && (fields.length || text.length < 600)) {
    // 자동이면 이미지 6장까지만 받아 6조각, 다시 읽기면 12장까지 받아 10조각
    const got = await imageChunks(urls, { maxChunks: m.auto ? 6 : 10, maxImages: m.auto ? 6 : 12 }).catch(() => null);
    if (got) {
      images = got.chunks;
      imageInfo = { read: got.read, total: got.total, skipped: got.skipped };
    }
  }
  try {
    const r = await learnProduct({ gemini, product: { ...p, mall: PR.siteName(p.site) }, rows, fields, text, images, search: gemini.search });
    await noteSearch(gemini, r);
    const out = { ok: true, data: r.data, sources: r.sources, searched: r.searched, searchBlocked: r.searchBlocked || gemini.searchBlocked, model: r.model, ms: r.ms, images: imageInfo, at: Date.now() };
    await cacheSet(cacheKey, out, 7 * DAY);
    return out;
  } catch (e) {
    return { ok: false, error: e.message, kind: e.kind || null };
  }
}

/** AI 리뷰 분석: 가져온 리뷰를 모두 읽고 주제별 장단점·광고성 의심·후회 이유·나에게 중요한 점 (같은 리뷰 묶음은 1일 보관) */
async function reviewsHandler(m) {
  const p = m.product || {};
  const reviews = (Array.isArray(m.reviews) ? m.reviews : [])
    .map((r) => ({ rating: Number(r.rating) || null, text: T.truncate(String(r.text || r.content || '').replace(/\s+/g, ' ').trim(), 260) }))
    .filter((r) => r.text.length >= 4)
    .slice(0, 150);
  if (!p.key || reviews.length < 3) return { ok: false, error: '분석할 리뷰가 너무 적어요.' };
  const db = await currentDb();
  const gemini = await geminiConfig(db);
  if (!gemini.enabled) return { ok: false, disabled: true };
  const cacheKey = `aireviews:${gemini.model}:${p.key}:${reviews.length}`;
  if (!m.fresh) {
    const cached = await cacheGet(cacheKey);
    if (cached) return { ...cached, cached: true };
  }
  if (m.auto && (!gemini.autoReviews || !(await geminiAutoAllowed(gemini)))) return { ok: false, skipped: true };
  const profile = db ? T.truncate(String((db.profile.aiProfile && db.profile.aiProfile.summary) || (db.profile.traits ? PF.summaryOf(db.profile.traits, db.profile.goal) : '')), 120) : '';
  try {
    const r = await analyzeReviewsAI({ gemini, product: p, reviews, dist: m.dist || null, distFrom: m.distFrom || '', survey: m.survey || [], total: Number(p.reviewCount) || 0, profile });
    const out = { ok: true, data: r.data, n: r.n, model: r.model, ms: r.ms, at: Date.now() };
    await cacheSet(cacheKey, out, DAY);
    return out;
  } catch (e) {
    return { ok: false, error: e.message, kind: e.kind || null };
  }
}

/** AI 가격 판단: 같은 상품·같은 가격이면 12시간 보관 */
async function priceJudgeHandler(m) {
  const p = m.product || {};
  const prices = m.prices || {};
  if (!p.key || !(Number(prices.price) > 0)) return { ok: false, error: '가격 정보가 없어요.' };
  const gemini = await geminiConfig(await currentDb());
  if (!gemini.enabled) return { ok: false, disabled: true };
  const offersSig = (m.offers || []).map((o) => o.price).join(',');
  const dyn = m.dynamics || {};
  const cacheKey = `aiprice2:${gemini.model}:${p.key}:${prices.price}:${prices.wowPrice || ''}:${offersSig}:${dyn.level || ''}:${dyn.drop || ''}`;
  if (!m.fresh) {
    const cached = await cacheGet(cacheKey);
    if (cached) return { ...cached, cached: true };
  }
  if (m.auto && (!gemini.autoPrice || !(await geminiAutoAllowed(gemini)))) return { ok: false, skipped: true };
  try {
    const r = await judgePrice({ gemini, product: { ...p, mall: PR.siteName(p.site) }, prices, history: m.history || {}, offers: (m.offers || []).slice(0, 8), market: m.market || null, dynamics: m.dynamics || null });
    const out = { ok: true, data: r.data, model: r.model, ms: r.ms, at: Date.now() };
    await cacheSet(cacheKey, out, 12 * HOUR);
    return out;
  } catch (e) {
    return { ok: false, error: e.message, kind: e.kind || null };
  }
}

// 상세 이미지 서버 허락 창: 확장프로그램 창(grant/grant.html)에서 사용자가 버튼을 눌러야 크롬이 허락 창을 띄움
//  (쇼핑몰 화면의 소비가드 패널에서는 크롬 허락 창을 직접 띄울 수 없음). 창이 닫히면 허락됐는지 확인해서 알려 줌
const grantWindows = new Map(); // windowId → { origins, done }
async function openGrant(m) {
  const origins = [...new Set((m.origins || []).map(String).filter((o) => GRANT_PATTERN.test(o)))].slice(0, 6);
  if (!origins.length) return { granted: false };
  try {
    if (await chrome.permissions.contains({ origins })) return { granted: true };
  } catch {
    return { granted: false, error: '이 사이트는 허락할 수 없어요.' };
  }
  const win = await chrome.windows.create({ url: chrome.runtime.getURL(`grant/grant.html#${encodeURIComponent(JSON.stringify(origins))}`), type: 'popup', width: 480, height: 600, focused: true });
  return new Promise((resolve) => {
    const done = (granted) => {
      if (!grantWindows.has(win.id)) return;
      grantWindows.delete(win.id);
      resolve({ granted });
    };
    grantWindows.set(win.id, { origins, done });
    setTimeout(() => done(false), 4 * 60 * 1000);
  });
}
if (chrome.windows && chrome.windows.onRemoved) {
  chrome.windows.onRemoved.addListener(async (id) => {
    const w = grantWindows.get(id);
    if (!w) return;
    let granted = false;
    try {
      granted = await chrome.permissions.contains({ origins: w.origins });
    } catch {
      granted = false;
    }
    w.done(granted);
  });
}

// ------------------------------------------------------------------ 직접 찾아서 비교할 상품
/** 검색어로 비교할 상품 찾기: 11번가 검색 + 네이버 쇼핑(키가 있으면) + 내가 본 검색 결과 (같은 검색어는 6시간 캐시) */
async function findProducts({ query, site, typeId, exclude }) {
  const q = T.truncate(String(query || '').trim(), 60);
  if (!q) return { items: [], sources: {} };
  const sources = {};
  let found = [];
  if (site !== 'moa') {
    const cacheKey = `find:${T.normalize(q)}`;
    const cached = await cacheGet(cacheKey);
    if (cached) {
      found = cached.items;
      Object.assign(sources, cached.sources, { cached: true });
    } else {
      const { backoff11st = 0 } = await store.get('backoff11st');
      if (Date.now() < backoff11st) sources['11st'] = 'paused';
      else {
        try {
          const items = await search11st(q);
          found = found.concat(items.filter((i) => !i.ad));
          sources['11st'] = items.length;
        } catch {
          sources['11st'] = 'error';
          await store.set({ backoff11st: Date.now() + HOUR });
        }
      }
      const st = await stateFor();
      if (st.loggedIn && st.naverApi.enabled) {
        try {
          const secrets = await getSecrets();
          const items = await naverShopSearch({ clientId: secrets.naverId, clientSecret: secrets.naverSecret, query: q, display: 30 });
          found = found.concat(items);
          sources.naver = items.length;
        } catch {
          sources.naver = 'error';
        }
      }
      found = found.slice(0, 60).map(({ key, site: s, mall, name, price, rating, reviewCount, url }) => ({ key, site: s, mall, name, price, rating, reviewCount, url }));
      recordPrices(found).catch(() => {});
      await cacheSet(cacheKey, { items: found, sources }, Object.values(sources).includes('error') ? HOUR : 6 * HOUR);
    }
  }
  // 쿠팡처럼 백그라운드에서 검색할 수 없는 곳은 내가 직접 본 검색 결과에서
  const seen = (typeId ? await marketGet(typeId) : []).filter((i) => T.coverage(q, i.name) >= 0.5);
  sources.seen = seen.length;
  const byKey = new Map();
  for (const i of [...found, ...seen]) if (i.key && i.key !== exclude && i.price > 0 && !byKey.has(i.key)) byKey.set(i.key, i);
  const items = [...byKey.values()]
    .map((i) => ({ ...i, rel: T.coverage(q, i.name) }))
    .sort((a, b) => (b.rel - a.rel) || ((b.reviewCount || 0) - (a.reviewCount || 0)))
    .slice(0, 20);
  return { items, sources, query: q };
}

async function stateFor() {
  const s = await currentSession();
  const rawSecrets = await getSecrets();
  const secrets = secretStatus(rawSecrets);
  const meta = (await store.get('meta')).meta || {};
  const oauth = { clientId: await oauthClientId(), redirect: redirectUrl() };
  if (!s) return { loggedIn: false, shopOrigin: await shopOrigin(), secrets, meta, oauth };
  const db = (await loadDb(s.userId, s.displayName)) || emptyDb(s.displayName);
  const backupAt = (await store.get(`backupAt:${s.userId}`))[`backupAt:${s.userId}`] || null;
  const blocked = (await store.get('geminiSearchBlocked')).geminiSearchBlocked;
  return {
    loggedIn: true,
    user: { ...s, displayName: db.profile.displayName || s.displayName },
    account: { provider: ['google', 'email'].includes(s.provider) ? s.provider : 'local', email: s.email || db.profile.email || null, picture: db.profile.picture || null },
    db,
    shopOrigin: await shopOrigin(),
    secrets,
    meta,
    oauth,
    backup: { at: backupAt, enabled: true },
    checkinsDue: dueCheckins(db).length,
    // ai.enabled: 결제 질문 준비·웹 가격 조사에 쓸 클라우드 AI(Gemini 또는 Claude)가 있는지
    ai: (() => {
      const g = !!(db.settings.gemini && db.settings.gemini.enabled && secrets.gemini) && ['auto', 'gemini'].includes(db.settings.assistant.provider || 'auto');
      const c = !!(db.settings.ai.enabled && secrets.anthropic);
      // 무료 등급 키라 웹 검색을 못 쓰는지 (연결 확인·지난 요청에서 알게 된 것, 하루 기억) — 패널이 '웹 검색' 버튼 대신 안내를 보여 줌
      const searchBlocked = !!(g && blocked && blocked.key === keyMask(rawSecrets.geminiKey || '') && blocked.until > Date.now());
      return {
        enabled: g || c, gemini: g, claude: c, model: db.settings.ai.model, models: MODELS, geminiModel: db.settings.gemini ? db.settings.gemini.model : GEMINI_DEFAULT, geminiModels: GEMINI_MODELS,
        geminiSearchBlocked: searchBlocked, geminiSearch: g && db.settings.gemini.search !== false && !searchBlocked,
      };
    })(),
    naverApi: { enabled: db.settings.naverApi.enabled && secrets.naver },
  };
}

function deepMerge(target, patch) {
  for (const [k, v] of Object.entries(patch || {})) {
    if (v && typeof v === 'object' && !Array.isArray(v)) target[k] = deepMerge({ ...(target[k] || {}) }, v);
    else target[k] = v;
  }
  return target;
}

const handlers = {
  GET_STATE: () => {
    reloadIfUpdated();
    return stateFor();
  },
  CHECK_UPDATE: () => reloadIfUpdated(true),
  LOGIN: (m) => login(m),
  GOOGLE_SIGNIN: (m) => googleSignIn(m).catch((e) => ({ status: 'error', error: e.message })),
  LINK_GOOGLE: (m) => linkGoogle(m).catch((e) => ({ status: 'error', error: e.message })),
  // 비밀번호는 확장 프로그램의 회원가입 페이지에서만 받음 (쇼핑몰 화면의 스크립트에서 온 요청은 거절)
  EMAIL_SIGNUP: (m, sender) => (fromExtensionPage(sender) ? emailSignup(m) : { status: 'error', error: '회원가입 페이지에서만 가입할 수 있어요' }),
  EMAIL_LOGIN: (m, sender) => (fromExtensionPage(sender) ? emailLogin(m) : { status: 'error', error: '회원가입 페이지에서만 로그인할 수 있어요' }),
  EMAIL_EXISTS: async (m, sender) => (fromExtensionPage(sender) ? { exists: await emailAcct.exists(m.email) } : { exists: null }),
  OPEN_SIGNUP: async (m) => {
    await chrome.tabs.create({ url: chrome.runtime.getURL(`signup/signup.html${m.mode === 'login' ? '#login' : ''}`) });
    return { ok: true };
  },
  LOGOUT: async () => {
    // 로그아웃 전에 마지막으로 백업 (기록은 이 컴퓨터와 동기화 저장소에 그대로 남음)
    await backupNow().catch(() => {});
    await store.remove('session');
    refreshBadge();
    return { ok: true };
  },
  SET_PROFILE: (m) => withDb((db) => {
    if (m.traits !== undefined) db.profile.traits = m.traits ? PF.sanitize(m.traits) : null;
    if (m.goal !== undefined) db.profile.goal = PF.sanitizeGoal(m.goal);
    if (m.payday !== undefined) db.profile.payday = PF.sanitizePayday(m.payday);
    if (m.displayName) db.profile.displayName = T.truncate(String(m.displayName).trim(), 30);
    // 자기소개 글과 AI가 만든 프로필 요약·조언
    if (m.intro !== undefined) db.profile.intro = m.intro ? String(m.intro).slice(0, 1200) : null;
    if (m.aiProfile !== undefined) {
      const a = m.aiProfile;
      db.profile.aiProfile = a ? {
        summary: T.truncate(String(a.summary || ''), 160),
        advice: (Array.isArray(a.advice) ? a.advice : []).map((x) => T.truncate(String(x), 60)).slice(0, 3),
        source: ['gemini', 'local', 'claude', 'rules'].includes(a.source) ? a.source : 'rules',
        model: a.model ? T.truncate(String(a.model), 40) : null,
        at: Date.now(),
      } : null;
    }
    return db.profile;
  }, { backup: true }),

  // ---- 자체 AI
  AI_STATUS: async (m) => {
    const db = await currentDb();
    const { prefs, gemini, claude } = await assistantConfig(db);
    const local = await localStatus(prefs.local, { fresh: !!(m && m.fresh) });
    const p = prefs.provider || 'auto';
    let active = 'rules';
    if (p !== 'rules') {
      if (['auto', 'gemini'].includes(p) && gemini.enabled) active = 'gemini';
      else if (['auto', 'local'].includes(p) && local.status === 'ok') active = 'local';
      else if (['auto', 'claude'].includes(p) && claude.enabled) active = 'claude';
    }
    const model = active === 'gemini' ? gemini.model : active === 'local' ? local.model : active === 'claude' ? claude.model : null;
    return {
      provider: p, local, claude: claude.enabled, claudeModel: claude.enabled ? claude.model : null,
      gemini: gemini.enabled, geminiModel: gemini.enabled ? gemini.model : null, geminiSearch: gemini.enabled ? gemini.search : false, geminiSearchBlocked: gemini.searchBlocked,
      geminiAuto: gemini.enabled ? { learn: gemini.autoLearn !== false, reviews: gemini.autoReviews !== false, price: gemini.autoPrice !== false } : null,
      active, model, url: prefs.local.url, extensionId: chrome.runtime.id,
    };
  },
  PROFILE_FROM_TEXT: async (m) => {
    const text = String(m.text || '').trim();
    if (text.length < 5) return { ok: false, error: '조금 더 자세히 써 주세요 (나이, 하는 일, 자주 사는 것, 언제 사게 되는지 등)' };
    const { prefs, gemini, claude } = await assistantConfig(await currentDb());
    return { ok: true, ...(await profileFromText({ text, prefs, gemini, claude })) };
  },
  ASK_PRODUCT: async (m) => {
    const { prefs, gemini, claude } = await assistantConfig(await currentDb());
    const r = await askProduct({ question: m.question, ctx: m.ctx || {}, history: m.history || [], prefs, gemini, claude });
    if (r.source === 'gemini') await noteSearch(gemini, r);
    return r;
  },
  AI_SUMMARY: async (m) => {
    const { prefs, gemini, claude } = await assistantConfig(await currentDb());
    const ctx = m.ctx || {};
    const key = ctx.product && ctx.product.key;
    // 같은 상품·같은 정보면 6시간 동안 다시 분석하지 않음 (이 컴퓨터의 AI는 한 번에 30초쯤 걸림)
    const sig = key ? `aisum:${key}:${prefs.provider}:${gemini.enabled ? gemini.model : ''}:${globalThis.SGAssistant.contextText(ctx).length}` : null;
    if (sig && !m.fresh) {
      const cached = await cacheGet(sig);
      if (cached) return { ...cached, cached: true };
    }
    const out = await summarizeProduct({ ctx, prefs, gemini, claude });
    if (sig && out.source !== 'rules') await cacheSet(sig, out, 6 * HOUR);
    return out;
  },
  AI_LEARN: (m) => learnHandler(m),
  AI_REVIEWS: (m) => reviewsHandler(m),
  AI_PRICE_JUDGE: (m) => priceJudgeHandler(m),
  GEMINI_TEST: async (m) => {
    setGeminiBaseForTests((await store.get('devGeminiBaseURL')).devGeminiBaseURL || null);
    await loadGeminiRest();
    const secrets = await getSecrets();
    const apiKey = String(m.apiKey || secrets.geminiKey || '').trim();
    if (!apiKey) return { ok: false, error: 'Gemini API 키를 먼저 입력해 주세요.' };
    try {
      const r = await testGemini({ apiKey, model: m.model || GEMINI_DEFAULT });
      // 검색 가능 여부를 기억 (무료 등급 키면 하루 동안 검색을 시도하지 않음)
      if (r.search === false) await store.set({ geminiSearchBlocked: { key: keyMask(apiKey), until: Date.now() + DAY } });
      if (r.search === true) await store.remove('geminiSearchBlocked');
      return r;
    } catch (e) {
      return { ok: false, error: e.message, kind: e.kind || null };
    }
  },
  FIND_PRODUCTS: (m) => findProducts(m),
  READ_DETAIL_IMAGES: (m) => readDetailImages(m),
  OPEN_GRANT: (m) => openGrant(m),

  OAUTH_SET: async (m) => {
    const id = String(m.clientId || '').trim();
    if (id && !/^[\w-]+\.apps\.googleusercontent\.com$/.test(id)) return { ok: false, error: '클라이언트 ID 형식이 아니에요 (…apps.googleusercontent.com)' };
    if (id) await store.set({ oauthClientId: id });
    else await store.remove('oauthClientId');
    return { ok: true, clientId: id || null, redirect: redirectUrl() };
  },

  BACKUP_NOW: () => backupNow(),
  BACKUP_STATUS: async () => {
    const s = await currentSession();
    if (!s) return { ok: false };
    return { ok: true, meta: await backupMeta(s.userId), localAt: (await store.get(`backupAt:${s.userId}`))[`backupAt:${s.userId}`] || null };
  },
  RESTORE_BACKUP: async () => {
    const s = await currentSession();
    if (!s) return { ok: false, error: '로그인하지 않았어요' };
    const added = await restoreInto(s.userId, s.displayName);
    return added ? { ok: true, added } : { ok: false, error: '저장된 백업이 없어요' };
  },
  DELETE_BACKUP: async () => {
    const s = await currentSession();
    if (!s) return { ok: false };
    await deleteBackup(s.userId);
    await store.remove(`backupAt:${s.userId}`);
    return { ok: true };
  },
  IMPORT_DATA: (m) => withDb((db) => {
    const d = m.data || {};
    if (!Array.isArray(d.purchases)) throw new Error('소비가드에서 내보낸 파일이 아니에요');
    const blank = { savings: [], decisions: [], feedback: [], searchLogs: [], checkins: [] };
    return mergeInto(db, { ...blank, ...d, ts: Date.parse(d.exportedAt || '') || 0 });
  }, { backup: true }),

  CHECKINS_DUE: async () => {
    const s = await currentSession();
    if (!s) return [];
    const db = await loadDb(s.userId, s.displayName);
    return db ? dueCheckins(db).slice(0, 5).map(({ items, ...c }) => c) : [];
  },
  ADD_FEEDBACK: (m) => withDb((db) => {
    const c = db.checkins.find((x) => x.orderId === m.orderId && x.stage === m.stage && !x.done);
    if (!c) return { ok: false };
    c.done = true;
    const rating = ['good', 'meh', 'regret', 'unused'].includes(m.rating) ? m.rating : 'meh';
    db.feedback.push({ orderId: c.orderId, key: c.key, name: c.name, price: c.price, group: c.group, typeId: c.typeId, site: c.site, stage: c.stage, rating, ts: Date.now(), items: c.items });
    if (db.feedback.length > 300) db.feedback.splice(0, db.feedback.length - 300);
    let learned = null;
    if (rating === 'unused' && c.stage === CHECKIN_FIRST) {
      addCheckin(db, { ...c, orderedAt: c.dueAt - CHECKIN_FIRST * DAY }, CHECKIN_SECOND, c.items);
    } else {
      // 2주가 지나도 안 써 봤다면 대부분 충동구매였던 경우로 봄
      const y = rating === 'unused' ? 0.8 : E.RATING_LABEL[rating];
      if (c.items && c.items.length) {
        const r = E.learn(db.model, c.items, y);
        db.model = r.model;
        learned = { before: Math.round(r.before * 100), after: Math.round(r.after * 100) };
      }
    }
    refreshBadge();
    return { ok: true, learned, model: db.model };
  }, { backup: true }),
  RESET_MODEL: () => withDb((db) => {
    db.model = null;
    return { ok: true };
  }, { backup: true }),

  PRICE_RECORD: (m) => recordPrices(m.items || (m.item ? [m.item] : [])),
  PRICE_LOOKUP: (m) => priceLookup(m.product, m.typeId, m.external !== false, m.poolQuery || null),
  SET_META: async (m) => {
    const meta = { ...((await store.get('meta')).meta || {}), ...m.meta };
    await store.set({ meta });
    return meta;
  },

  SET_BUDGET: (m) => withDb((db) => {
    db.budget = Number(m.budget) || null;
    return { budget: db.budget };
  }, { backup: true }),
  SET_SETTINGS: (m) => withDb((db) => {
    db.settings = deepMerge(db.settings, m.settings);
    return db.settings;
  }, { backup: true }),

  LOG_SEARCH: (m) => withDb((db) => {
    const e = m.entry || {};
    const keyword = T.truncate(String(e.keyword || '').trim(), 80);
    if (!keyword) return { skipped: true };
    const last = db.searchLogs[db.searchLogs.length - 1];
    if (last && last.keyword === keyword && Date.now() - last.ts < 15000) return { skipped: true };
    db.searchLogs.push({
      keyword, site: e.site || null, url: e.url || null,
      type: e.type || (T.isResearchQuery(keyword) ? 'research' : 'search'),
      typeId: e.typeId !== undefined ? e.typeId : classifyQuery(keyword),
      ts: Date.now(),
    });
    if (db.searchLogs.length > 500) db.searchLogs.splice(0, db.searchLogs.length - 500);
    return { count: db.searchLogs.length };
  }, { backup: true }),

  LOG_VIEW: (m) => withDb((db) => {
    const v = m.view;
    if (!v || !v.key) return { skipped: true };
    const now = Date.now();
    const cur = db.views[v.key];
    db.views[v.key] = {
      key: v.key, site: v.site, name: T.truncate(v.name, 120), price: v.price || (cur && cur.price) || null,
      typeId: v.typeId || null, group: v.group || null, url: v.url || null,
      firstSeenAt: cur ? cur.firstSeenAt : now,
      lastSeenAt: now,
      visits: (cur ? cur.visits : 0) + (cur && now - cur.lastSeenAt < 30 * 60 * 1000 ? 0 : 1),
    };
    const keys = Object.keys(db.views);
    if (keys.length > 400) {
      keys.sort((a, b) => db.views[a].lastSeenAt - db.views[b].lastSeenAt).slice(0, keys.length - 400).forEach((k) => delete db.views[k]);
    }
    return db.views[v.key];
  }),

  LOG_CART: (m) => withDb((db) => {
    const it = m.item;
    if (!it || !it.key) return { skipped: true };
    if (!db.cart[it.key]) db.cart[it.key] = { addedAt: Date.now(), name: T.truncate(it.name, 120), price: it.price || null, site: it.site || null };
    return db.cart[it.key];
  }),

  ADD_PURCHASE: (m) => withDb((db) => {
    const source = m.source || 'live';
    const added = addOrders(db, [m.order], source);
    // 지금 결제한 구매는 3일 뒤 "잘 쓰고 있나요?"를 물어봄 (결정할 때의 위험도 항목을 같이 저장해 두었다가 가중치 학습에 씀)
    if (added && m.order && (source === 'live' || source === 'site')) {
      const o = normalizeOrder(m.order, source);
      const items = m.items || (db.pending && db.pending.key && db.pending.key === o.key ? db.pending.items : null);
      addCheckin(db, o, CHECKIN_FIRST, items);
    }
    if (m.order && m.order.key) {
      delete db.holds[m.order.key];
      delete db.cart[m.order.key];
    }
    db.pending = null;
    return { added, total: db.purchases.length };
  }, { backup: true }),
  IMPORT_ORDERS: (m) => withDb((db) => ({ added: addOrders(db, m.orders || [], m.source || 'import'), total: db.purchases.length }), { backup: true }),
  DELETE_PURCHASE: (m) => withDb((db) => {
    db.purchases = db.purchases.filter((o) => o.orderId !== m.orderId);
    return { total: db.purchases.length };
  }, { backup: true }),
  CLEAR_PURCHASES: (m) => withDb((db) => {
    db.purchases = m.source ? db.purchases.filter((o) => o.source !== m.source) : [];
    if (!m.source || m.source === 'demo' || m.source === 'sync') db.syncedAt = null;
    return { total: db.purchases.length };
  }, { backup: true }),
  LOAD_DEMO_ORDERS: () => withDb(async (db) => {
    const added = addOrders(db, await demoOrders(), 'demo');
    db.syncedAt = Date.now();
    return { added, total: db.purchases.length };
  }, { backup: true }),
  // v6 호환: 예전 이름
  SYNC_ORDERS: () => handlers.LOAD_DEMO_ORDERS(),

  SET_HOLD: (m) => withDb((db) => {
    if (m.until) db.holds[m.key] = m.until;
    else delete db.holds[m.key];
    return { holds: db.holds };
  }),
  ADD_SAVING: (m) => withDb((db) => {
    const sv = m.saving || {};
    db.savings.push({ key: sv.key || null, name: T.truncate(sv.name, 100), amount: Math.round(Number(sv.amount) || 0), ts: Date.now() });
    if (sv.key) {
      delete db.holds[sv.key];
      delete db.cart[sv.key];
    }
    db.pending = null;
    return { total: db.savings.reduce((t, x) => t + x.amount, 0), count: db.savings.length };
  }, { backup: true }),
  ADD_DECISION: (m) => withDb((db) => {
    db.decisions.push({ ...m.decision, ts: Date.now() });
    if (db.decisions.length > 300) db.decisions.splice(0, db.decisions.length - 300);
    return { count: db.decisions.length };
  }, { backup: true }),
  SET_PENDING: (m) => withDb((db) => {
    db.pending = m.pending ? { ...m.pending, ts: Date.now() } : null;
    return db.pending;
  }),

  CLEAR_SEARCH_LOGS: () => withDb((db) => {
    db.searchLogs = [];
    return { ok: true };
  }),
  CLEAR_VIEWS: () => withDb((db) => {
    db.views = {};
    db.cart = {};
    return { ok: true };
  }),
  RESET_USER: () => withDb((db, s) => {
    const keep = { settings: db.settings, provider: db.profile.provider, email: db.profile.email, googleId: db.profile.googleId, picture: db.profile.picture };
    Object.assign(db, emptyDb(s.displayName));
    db.settings = keep.settings;
    Object.assign(db.profile, { provider: keep.provider, email: keep.email, googleId: keep.googleId, picture: keep.picture });
    return { ok: true };
  }, { backup: true }),
  EXPORT_DATA: async () => {
    const st = await stateFor();
    return st.loggedIn ? { exportedAt: new Date().toISOString(), user: st.user.displayName, ...st.db } : null;
  },

  MARKET_ADD: (m) => {
    recordPrices(m.items).catch(() => {});
    return marketAdd(m.typeId, m.items);
  },
  MARKET_GET: (m) => marketGet(m.typeId),
  CACHE_GET: (m) => cacheGet(m.key),
  CACHE_SET: (m) => cacheSet(m.key, m.data, m.ttlMs || DAY),

  SECRETS_SET: (m) => setSecrets(m.secrets || {}),
  SECRETS_STATUS: async () => secretStatus(await getSecrets()),

  AI_TEST: async (m) => {
    setBaseURLForTests((await store.get('devAiBaseURL')).devAiBaseURL || null);
    const secrets = await getSecrets();
    const apiKey = (m.apiKey || secrets.anthropicKey || '').trim();
    if (!apiKey) return { ok: false, error: 'API 키를 먼저 입력해 주세요.' };
    try {
      return await testConnection({ apiKey, model: m.model || DEFAULT_MODEL });
    } catch (e) {
      return { ok: false, error: describeError(e) };
    }
  },
  // 결제 확인 질문 준비 (상품·리뷰 분석): Gemini → Claude 순서 (같은 상품은 7일 보관)
  AI_ANALYZE: async (m) => {
    const st = await stateFor();
    const { gemini, claude } = await cloudAi(st.db);
    if (!gemini && !claude) return { ok: false, disabled: true };
    const cacheKey = `ai:${gemini ? gemini.model : claude.model}:${m.product.key}`;
    const cached = await cacheGet(cacheKey);
    if (cached) return { ok: true, cached: true, ...cached };
    const errors = [];
    if (gemini) {
      try {
        const r = await geminiAnalyzeProduct({ gemini, product: m.product, insight: m.insight, tags: m.tags });
        const out = { data: r.data, model: r.model, source: 'gemini' };
        await cacheSet(cacheKey, out, 7 * DAY);
        return { ok: true, ...out };
      } catch (e) {
        errors.push(`Gemini: ${e.message}`);
      }
    }
    if (claude) {
      try {
        const r = await analyzeProduct({ apiKey: claude.apiKey, model: claude.model, product: m.product, insight: m.insight, tags: m.tags });
        const out = { data: r.data, model: r.model, source: 'claude' };
        await cacheSet(cacheKey, out, 7 * DAY);
        return { ok: true, ...out };
      } catch (e) {
        errors.push(describeError(e));
      }
    }
    return { ok: false, error: errors.join(' / ') };
  },
  AI_EVALUATE: async (m) => {
    const st = await stateFor();
    const { gemini, claude } = await cloudAi(st.db);
    if (!gemini && !claude) return { ok: false, disabled: true };
    const errors = [];
    if (gemini) {
      try {
        const r = await geminiEvaluateAnswer({ gemini, product: m.product, question: m.question, answer: m.answer, context: m.context });
        return { ok: true, data: r.data, model: r.model, source: 'gemini' };
      } catch (e) {
        errors.push(`Gemini: ${e.message}`);
      }
    }
    if (claude) {
      try {
        const r = await evaluateAnswer({ apiKey: claude.apiKey, model: claude.model, product: m.product, question: m.question, answer: m.answer, context: m.context });
        return { ok: true, data: r.data, model: r.model, source: 'claude' };
      } catch (e) {
        errors.push(describeError(e));
      }
    }
    return { ok: false, error: errors.join(' / ') };
  },

  // 모든 쇼핑몰 가격 조사 (AI 웹 검색, 사용자가 버튼을 눌렀을 때만 · 같은 상품은 12시간 동안 다시 묻지 않음)
  //  Gemini(Google 검색 — 결제 등록한 키) → Claude(웹 검색) 순서
  AI_PRICES: async (m) => {
    const st = await stateFor();
    const { gemini, claude } = await cloudAi(st.db);
    const g = gemini && gemini.search ? gemini : null;
    if (!g && !claude) {
      if (gemini && gemini.searchBlocked) return { ok: false, needsPaid: true, error: '지금 Gemini 키는 무료 등급이라 웹 검색을 쓸 수 없어요. Google AI Studio에서 결제를 등록하면 매달 5,000번까지 무료로 검색해요 (또는 설정에서 Claude를 켜세요).' };
      return { ok: false, disabled: true };
    }
    const p = m.product || {};
    const cacheKey = `aiprices:${g ? g.model : claude.model}:${p.key}`;
    const cached = await cacheGet(cacheKey);
    if (cached) return { ok: true, cached: true, ...cached };
    const mallSite = (mall) => (/쿠팡|coupang/i.test(mall) ? 'coupang' : /11번가|11st/i.test(mall) ? '11st' : /네이버|스마트스토어|naver/i.test(mall) ? 'naver' : 'web');
    const product = { name: p.name, price: p.price, siteName: PR.siteName(p.site) };
    const errors = [];
    let r = null;
    let source = null;
    if (g) {
      try {
        r = await geminiResearchPrices({ gemini: g, product });
        source = 'gemini';
      } catch (e) {
        if (e.kind === 'search') {
          await store.set({ geminiSearchBlocked: { key: keyMask(g.apiKey), until: Date.now() + DAY } });
          // 무료 등급 키: 실패가 아니라 '결제 등록한 키만 되는 기능'이라고 안내 (Claude가 있으면 Claude로)
          if (!claude) return { ok: false, needsPaid: true, error: e.message };
        }
        errors.push(`Gemini: ${e.message}`);
      }
    }
    if (!r && claude) {
      try {
        r = await researchPrices({ apiKey: claude.apiKey, model: claude.model, product });
        source = 'claude';
      } catch (e) {
        errors.push(describeError(e));
      }
    }
    if (!r) return { ok: false, error: errors.join(' / ') };
    const offers = (r.data.offers || []).filter((o) => o.price > 0).slice(0, 10).map((o, i) => ({
      key: `web:${p.key}:${i}`, site: mallSite(o.mall), mall: o.mall, name: T.truncate(o.name, 100), price: o.price,
      url: /^https?:\/\//.test(o.url) ? o.url : null, same: !!o.same_product, match: o.same_product ? 0.9 : 0.5,
    }));
    const out = { offers, summary: r.data.summary, sources: r.sources, searches: r.searches, model: r.model, source, at: Date.now() };
    await cacheSet(cacheKey, out, 12 * HOUR);
    return { ok: true, ...out };
  },

  NAVER_TEST: async (m) => {
    const secrets = await getSecrets();
    const clientId = (m.clientId || secrets.naverId || '').trim();
    const clientSecret = (m.clientSecret || secrets.naverSecret || '').trim();
    if (!clientId || !clientSecret) return { ok: false, error: 'Client ID와 Secret을 모두 입력해 주세요.' };
    try {
      return await testNaver({ clientId, clientSecret });
    } catch (e) {
      return { ok: false, error: e.message };
    }
  },
  NAVER_SEARCH: async (m) => {
    const st = await stateFor();
    if (!st.loggedIn || !st.naverApi.enabled) return { ok: false, disabled: true };
    const cacheKey = `naver:${T.normalize(m.query)}`;
    const cached = await cacheGet(cacheKey);
    if (cached) return { ok: true, items: cached, cached: true };
    const secrets = await getSecrets();
    try {
      const items = await naverShopSearch({ clientId: secrets.naverId, clientSecret: secrets.naverSecret, query: m.query, display: m.display || 30 });
      await cacheSet(cacheKey, items, 12 * 60 * 60 * 1000);
      return { ok: true, items };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  },

  OPEN_URL: async (m) => {
    if (chrome.tabs) await chrome.tabs.create({ url: m.url, active: m.active !== false });
    return { ok: true };
  },
  OPEN_SHOP: async (m) => handlers.OPEN_URL({ url: `${await shopOrigin()}${m.path || '/'}` }),
  // 크롬에 Google 계정이 로그인되어 있지 않을 때: 크롬의 'Google 계정' 설정 화면 (웹페이지에서는 못 여는 주소라 여기서 엶)
  OPEN_SIGNIN: async () => {
    if (chrome.tabs) await chrome.tabs.create({ url: 'chrome://settings/people' });
    return { ok: true };
  },
  OPEN_OPTIONS: async (m) => {
    const url = chrome.runtime.getURL(`options/options.html${m.section ? `#${m.section}` : ''}`);
    if (chrome.tabs) await chrome.tabs.create({ url });
    return { ok: true };
  },
};

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const h = handlers[msg && msg.type];
  if (!h) return false;
  Promise.resolve()
    .then(() => h(msg, sender))
    .then((data) => sendResponse({ ok: true, data }))
    .catch((err) => sendResponse({ ok: false, error: err && err.message ? err.message : String(err) }));
  return true; // 비동기 응답
});

// ------------------------------------------------------------------ 새 버전 자동 적용
// '압축해제된 확장 프로그램'은 폴더의 파일이 바뀌어도 크롬이 예전 코드를 계속 씀 (다시 불러오기 전까지).
// 폴더의 manifest 버전이 지금 돌고 있는 버전과 다르면 스스로 다시 불러옴 → 고친 코드가 자동으로 적용됨.
let lastVersionCheck = 0;
async function reloadIfUpdated(force = false) {
  if (!force && Date.now() - lastVersionCheck < 60 * 1000) return false;
  lastVersionCheck = Date.now();
  try {
    const disk = await (await fetch(chrome.runtime.getURL('manifest.json'), { cache: 'no-store' })).json();
    if (disk.version && disk.version !== chrome.runtime.getManifest().version) {
      setTimeout(() => chrome.runtime.reload(), 300);
      return true;
    }
  } catch {
    // 파일을 쓰는 중이면 다음 확인 때
  }
  return false;
}

if (chrome.alarms) {
  chrome.alarms.onAlarm.addListener(async (alarm) => {
    if (alarm.name === 'sg-backup') await backupNow();
    if (alarm.name === 'sg-daily') {
      await reloadIfUpdated(true);
      await refreshBadge();
      await prunePrices();
      await cleanup();
      await refreshWatchedPrices().catch(() => 0);
    }
  });
}
reloadIfUpdated(true);

function scheduleDaily() {
  if (chrome.alarms) chrome.alarms.create('sg-daily', { delayInMinutes: 1, periodInMinutes: 360 });
}

chrome.runtime.onInstalled.addListener(async (details) => {
  const { shopOrigin: o } = await store.get('shopOrigin');
  if (!o) await store.set({ shopOrigin: DEFAULT_SHOP_ORIGIN });
  await cleanup();
  scheduleDaily();
  refreshBadge();
  if (details && details.reason === 'install' && chrome.tabs) {
    chrome.tabs.create({ url: chrome.runtime.getURL('welcome/welcome.html') });
  }
});

chrome.runtime.onStartup.addListener(() => {
  scheduleDaily();
  refreshBadge();
});

// 디버깅·테스트용 (콘솔에서 확인)
globalThis.__sobiguard = { handlers, migrate, emptyDb, backupNow, priceLookup };
