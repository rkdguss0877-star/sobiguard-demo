// Gemini (선택 기능): 사용자가 설정에 넣은 Google AI Studio API 키로 쓰는 AI
//  - 2026년 기준 Gemini API의 Interactions API(POST /v1beta/interactions, Api-Revision 2026-05-20)를 씀
//  - 구조화 출력(response_format: JSON 스키마)으로 항상 정해진 형식의 결과를 받음
//  - 웹 검색(Grounding with Google Search, tools: [{type:'google_search'}])으로 지금 시점의 정보를 찾고 출처(url_citation)를 받음
//    · 무료 등급 키는 웹 검색을 쓸 수 없음 → 검색 없이 다시 묻고 searchBlocked로 알려 줌
//    · 결제를 등록한 키는 매달 5,000번까지 검색 무료 (그 뒤 1,000번당 $14)
//  - 그림(상세 이미지 조각)은 input에 {type:'image', data, mime_type}으로 붙임
//  - store:false — Google 쪽에 대화를 보관하지 않게 함
//  - 키는 백그라운드에서만 쓰고 쇼핑몰 화면(콘텐츠 스크립트)으로는 절대 보내지 않음
// 응답 모양이 바뀌어도 읽을 수 있게 steps(현재)·outputs(2025 베타)·candidates(generateContent) 세 모양을 모두 읽음
// 실제 API에서 확인한 것 (2026-11-07, 무료 등급 키):
//  - 인기 모델(gemini-3.8-flash)은 '요청이 몰림'(503 high demand, retry-after 30)을 자주 내고, 가끔 3분 동안 붙잡고 있다가 503을 냄
//    → 고른 모델이 붐비면 잠시 쉬게 하고 다음 모델(3.5 Flash → 3.5 Flash-Lite)로 대신 물음. 한 모델에 남은 시간의 절반까지만 기다림
//  - 무료 등급 키로 웹 검색을 쓰면 429 'exceeded your current quota … billing'이 바로 옴 → 검색 없이 다시 물음
// (2026-11-08): 무료 등급 3.5 Flash는 하루 20번 — 429 'limit: 20 requests per day on Free Tier … retry in 14h34m48s'(retry-after 52488)
//  → '못 쓰는 모델'(limit: 0)과 나눠, 다시 쓸 수 있는 때까지 쉬게 하고 다음 모델로. 3.8 Flash는 90~120초씩 답이 없기도 해서
//    한 모델에 30초까지만 기다리고, 잇달아 멈추면 더 오래(10분 → 30분 → 2시간) 쉬게 함

export const GEMINI_MODELS = [
  { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash (추천 · 무료 등급 가능)' },
  { id: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash (덜 붐빔 · 무료 등급 가능)' },
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite (가장 빠르고 저렴 · 무료 등급 가능)' },
  { id: 'gemini-4-argon', label: 'Gemini 4 Argon (가장 똑똑함 · 결제 등록한 키만)' },
];
export const GEMINI_DEFAULT = 'gemini-3.8-flash';
/** 고른 모델이 붐빌 때 대신 물어볼 순서 */
export const GEMINI_FALLBACKS = ['gemini-3.8-flash', 'gemini-3.5-flash', 'gemini-3.5-flash-lite'];
export const API_REVISION = '2026-05-20';
const PROD_BASE = 'https://generativelanguage.googleapis.com';
const MIN = 60 * 1000;

let base = null; // 테스트에서 가짜 서버를 가리킬 때만
let minAttemptMs = 15000; // 다음 모델이 남아 있을 때 한 모델에 주는 최소 시간
let maxAttemptMs = 30000; // 다음 모델이 남아 있을 때 한 모델에 주는 최대 시간 (그림이 있으면 조금 더)
export function setGeminiBaseForTests(url) {
  base = url || null;
}
export function setGeminiTimingForTests({ minAttempt, maxAttempt } = {}) {
  minAttemptMs = minAttempt || 15000;
  maxAttemptMs = maxAttempt || 30000;
}

// ------------------------------------------------------------------ 붐비는 모델 잠시 쉬게 하기
const resting = new Map(); // 모델 → { until: 다시 써 볼 시각(ms), why: 쉬게 한 이유(busy·tier·quota…) }
let saveRest = null;
const untilOf = (m) => (resting.get(m) || { until: 0 }).until;
/** 쉬는 모델 기억을 서비스 워커가 다시 켜져도 이어 쓰게 (background.js가 chrome.storage.session으로 연결) */
export function useGeminiRestStore({ saved, save } = {}) {
  const now = Date.now();
  for (const [m, v] of Object.entries(saved || {})) {
    const e = typeof v === 'object' && v ? { until: Number(v.until) || 0, why: v.why || null } : { until: Number(v) || 0, why: null };
    if (e.until > now && e.until > untilOf(m)) resting.set(m, e);
  }
  saveRest = typeof save === 'function' ? save : null;
}
export function resetGeminiRest() {
  resting.clear();
}
/** 지금 쉬는 중인 모델 (설정 화면 안내용) */
export function restingModels(now = Date.now()) {
  return [...resting].filter(([, e]) => e.until > now).map(([model, e]) => ({ model, until: e.until, why: e.why }));
}
function rest(model, ms, why) {
  resting.set(model, { until: Date.now() + ms, why });
  if (saveRest) {
    try {
      Promise.resolve(saveRest(Object.fromEntries([...resting].filter(([, e]) => e.until > Date.now())))).catch(() => {});
    } catch {
      // 기억 못 해도 괜찮음
    }
  }
}
/** 물어볼 모델 순서: 고른 모델 → 대신 쓸 모델. 쉬는 중인 모델은 빼되, 모두 쉬는 중이면 그래도 순서대로 */
export function modelOrder(model, now = Date.now()) {
  const all = [model, ...GEMINI_FALLBACKS.filter((m) => m !== model)];
  const ready = all.filter((m) => !(untilOf(m) > now));
  return ready.length ? ready : all;
}
/** 오류 → 쉬게 한 이유 이름 (설정 화면 안내에 씀) */
const whyOf = (e) => (e.timedOut ? 'timeout' : e.perDay ? 'daily' : e.kind);
/** 이 오류면 그 모델을 얼마나 쉬게 하고 다음 모델로 넘어갈지 (0이면 넘어가지 않음: 키·요청 문제는 모델을 바꿔도 같음) */
export function restFor(e, model = null) {
  if (!(e instanceof GeminiError)) return 0;
  // 답 없이 붙잡고 있던 모델: 10분 쉬고, 또 그러면 30분 → 2시간 (실제 API: 3.8 Flash가 90초·120초씩 답이 없던 날이 있었음)
  if (e.timedOut) return [10, 30, 120][Math.min(2, (timeouts.get(model) || 1) - 1)] * MIN;
  if (e.kind === 'busy') return Math.min(10 * MIN, Math.max(MIN, (e.retryAfter || 60) * 2000));
  if (e.kind === 'server') return MIN;
  if (e.kind === 'quota') {
    // 하루 사용량을 다 쓴 모델은 다시 쓸 수 있는 때까지 (실제 API는 retry-after로 알려 줌 — 최대 하루)
    if (e.perDay || /per[\s_-]?day|daily|PerDay/i.test(`${e.raw} ${e.message}`)) return Math.min(24 * 60 * MIN, Math.max(60 * MIN, (e.retryAfter || 0) * 1000));
    return Math.min(5 * MIN, Math.max(30000, (e.retryAfter || 60) * 1000));
  }
  if (e.kind === 'model' || e.kind === 'tier') return 24 * 60 * MIN;
  return 0;
}
const timeouts = new Map(); // 모델 → 잇달아 답 없이 시간이 다 된 횟수 (답을 받으면 0으로)

export class GeminiError extends Error {
  /** kind: auth · model · tier(무료 등급으로는 못 쓰는 모델) · quota · busy · search · combo · request · server · network · empty · truncated · blocked */
  constructor(message, { status = 0, kind = 'server', retryAfter = null, raw = '', timedOut = false } = {}) {
    super(message);
    this.name = 'GeminiError';
    this.status = status;
    this.kind = kind;
    this.retryAfter = retryAfter;
    this.raw = raw;
    this.timedOut = timedOut;
  }
}

const SEARCH_ERR = /google[_\s]?search|grounding|search tool|tool.*(not (available|supported|enabled))|billing|free[\s_-]?tier|paid tier|requires a paid/i;

/** 'Please retry in 14h34m48s' · 'retry in 27.4s' → 초 */
export function retryIn(msg) {
  const m = String(msg || '').match(/retry in\s+((?:\d+(?:\.\d+)?\s*[hms]\s*)+)/i);
  if (!m) return null;
  let s = 0;
  for (const [, n, u] of m[1].matchAll(/(\d+(?:\.\d+)?)\s*([hms])/gi)) s += parseFloat(n) * ({ h: 3600, m: 60, s: 1 }[u.toLowerCase()]);
  return s > 0 ? Math.ceil(s) : null;
}
/** 초 → '14시간 35분' · '30초' */
export function waitText(sec) {
  const s = Math.max(1, Math.round(Number(sec) || 0));
  if (s < 90) return `${s}초`;
  const h = Math.floor(s / 3600);
  const m = Math.round((s % 3600) / 60);
  return h ? `${h}시간${m ? ` ${m}분` : ''}` : `${m}분`;
}
/** 'limit: 20 requests per day' → 20 */
const limitOf = (msg) => (String(msg || '').match(/limit:\s*(\d+)\s*requests/i) || [])[1] || null;
const COMBO_ERR = /response[_\s]?(format|schema|mime)|structured output|json mode|controlled generation/i;

/** HTTP 오류 → 사람이 읽을 말 + 종류 (retryAfter: 응답 머리글 retry-after 초) */
export function geminiError(status, bodyText, { withSearch = false, withSchema = false, retryAfter: headerRetry = null } = {}) {
  let msg = '';
  let code = '';
  let retryAfter = Number(headerRetry) > 0 ? Math.ceil(Number(headerRetry)) : null;
  try {
    const j = JSON.parse(bodyText);
    const e = j.error || (Array.isArray(j.errors) && j.errors[0]) || j;
    msg = String(e.message || '');
    code = String(e.status || e.code || '');
    for (const d of e.details || []) {
      if (d && d.retryDelay) retryAfter = Math.ceil(parseFloat(String(d.retryDelay)) || 0) || null;
      if (d && d.reason) code += ` ${d.reason}`;
    }
  } catch {
    msg = String(bodyText || '').slice(0, 200);
  }
  const all = `${code} ${msg}`;
  // 모델별 사용량 한도('… requests per day on Free Tier')는 검색 문제가 아님 (검색 없이 다시 물어도 똑같이 막힘)
  const modelLimit = status === 429 && /requests per (day|minute)|tokens per minute/i.test(all);
  if (withSearch && status >= 400 && status < 500 && !modelLimit && SEARCH_ERR.test(all)) {
    return new GeminiError('이 키로는 웹 검색(Google 검색 연결)을 쓸 수 없어요. 무료 등급 키는 검색이 안 되고, Google AI Studio에서 결제를 등록하면 매달 5,000번까지 무료예요.', { status, kind: 'search', raw: msg });
  }
  if (status === 400 && /API[_ ]?KEY[_ ]?INVALID|API key not valid|invalid api key/i.test(all)) {
    return new GeminiError('Gemini API 키가 올바르지 않아요. Google AI Studio에서 만든 키를 다시 확인해 주세요.', { status, kind: 'auth', raw: msg });
  }
  if (status === 401 || status === 403) {
    if (/location|region|country/i.test(all)) return new GeminiError('지금 위치(지역)에서는 이 Gemini 모델을 쓸 수 없어요.', { status, kind: 'auth', raw: msg });
    return new GeminiError('이 Gemini API 키로는 요청할 수 없어요 (권한 없음). 키를 다시 확인해 주세요.', { status, kind: 'auth', raw: msg });
  }
  if (status === 404) return new GeminiError('선택한 Gemini 모델을 찾을 수 없어요. 설정에서 다른 모델을 골라 주세요.', { status, kind: 'model', raw: msg });
  // 실제 API: 'Rate limit exceeded for model gemini-4-argon (limit: 0 input tokens per minute on Free Tier)' → 무료 등급으로는 아예 못 쓰는 모델
  //  (같은 '… on Free Tier'라도 'limit: 20 requests per day'는 하루 사용량을 다 쓴 것 — 아래 quota)
  if (status === 429 && /limit:\s*0\b/i.test(all)) {
    return new GeminiError('고른 Gemini 모델은 무료 등급 키로 쓸 수 없어요 (결제를 등록한 키만). 설정에서 다른 모델을 고르면 돼요.', { status, kind: 'tier', retryAfter, raw: msg });
  }
  if (status === 429) {
    // 실제 API (2026-11-08): 'Rate limit exceeded for model gemini-3.6-flash (limit: 20 requests per day on Free Tier). Please retry in 14h34m48s …' · retry-after 52488
    const wait = retryIn(msg);
    if (wait && (!retryAfter || wait > retryAfter)) retryAfter = wait;
    const perDay = /per[\s_-]?day|daily|PerDay/i.test(all);
    const when = retryAfter ? waitText(retryAfter) : '';
    const err = perDay
      ? new GeminiError(`오늘 이 Gemini 모델의 무료 사용량${limitOf(msg) ? `(하루 ${limitOf(msg)}번)` : ''}을 다 썼어요.${when ? ` ${when} 뒤에 다시 쓸 수 있어요.` : ' 내일 다시 쓸 수 있어요.'}`, { status, kind: 'quota', retryAfter, raw: msg })
      : new GeminiError(`Gemini 사용량 한도에 걸렸어요 (무료 등급은 분당·하루 요청 수가 정해져 있어요).${when ? ` ${when} 뒤에` : ' 잠시 뒤에'} 다시 시도해 주세요.`, { status, kind: 'quota', retryAfter, raw: msg });
    err.perDay = perDay;
    return err;
  }
  if (withSearch && withSchema && status === 400 && COMBO_ERR.test(all)) {
    return new GeminiError('이 모델은 웹 검색과 정해진 형식 답을 한 번에 못 해요.', { status, kind: 'combo', raw: msg });
  }
  if (status === 503 || (status >= 500 && /high demand|overloaded|unavailable|try again later/i.test(all))) {
    return new GeminiError(`Gemini가 지금 붐벼요 (요청이 몰렸어요).${retryAfter ? ` ${retryAfter}초쯤 뒤에` : ' 잠시 뒤에'} 다시 시도해 주세요.`, { status, kind: 'busy', retryAfter, raw: msg });
  }
  if (status >= 500) return new GeminiError(`Gemini 서버 오류 (${status}). 잠시 뒤 다시 시도해 주세요.`, { status, kind: 'server', raw: msg });
  return new GeminiError(`Gemini 요청 오류 (${status}): ${msg.slice(0, 120)}`, { status, kind: status === 400 ? 'request' : 'server', raw: msg });
}

/**
 * 응답에서 글·출처·검색 횟수 꺼내기
 * @returns {{text: string, sources: Array<{title, url}>, queries: number, status: string|null}}
 */
export function readInteraction(j) {
  const sources = [];
  const addSource = (url, title) => {
    if (!url || !/^https?:\/\//.test(url) || sources.some((s) => s.url === url)) return;
    sources.push({ title: String(title || url).slice(0, 120), url });
  };
  let queries = 0;
  let text = '';
  const takeContent = (content) => {
    const parts = [];
    for (const c of content || []) {
      if (!c || (c.type && c.type !== 'text') || typeof c.text !== 'string') continue;
      parts.push(c.text);
      for (const a of c.annotations || []) if (a && (a.type === 'url_citation' || a.url)) addSource(a.url, a.title);
    }
    return parts.join('');
  };
  if (Array.isArray(j && j.steps)) {
    // 현재 Interactions API: 마지막 model_output 단계의 글이 답 (그 앞은 생각·검색 단계)
    for (const s of j.steps) {
      if (!s) continue;
      if (s.type === 'google_search_call') queries += Math.max(1, ((s.arguments && s.arguments.queries) || []).length);
      if (s.type === 'model_output' || (!s.type && Array.isArray(s.content))) {
        const t = takeContent(s.content);
        if (t) text = t;
      }
      if (s.type === 'google_search_result') for (const r of s.result || []) addSource(r.url, r.title);
    }
  } else if (Array.isArray(j && j.outputs)) {
    // 2025년 베타 모양: outputs = [{type:'text', text, annotations}]
    text = takeContent(j.outputs);
  } else if (Array.isArray(j && j.candidates)) {
    // generateContent 모양
    const cand = j.candidates[0] || {};
    text = ((cand.content && cand.content.parts) || []).filter((p) => typeof p.text === 'string' && !p.thought).map((p) => p.text).join('');
    const gm = cand.groundingMetadata || {};
    for (const ch of gm.groundingChunks || []) if (ch.web) addSource(ch.web.uri, ch.web.title);
    queries = (gm.webSearchQueries || []).length;
  }
  return { text: text.trim(), sources, queries, status: (j && j.status) || null };
}

/** JSON 답 읽기 (```json 울타리가 붙어 와도) */
export function parseJsonText(text) {
  const t = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try {
    return JSON.parse(t);
  } catch {
    const a = t.indexOf('{');
    const b = t.lastIndexOf('}');
    if (a >= 0 && b > a) {
      try {
        return JSON.parse(t.slice(a, b + 1));
      } catch {
        // 아래에서 오류
      }
    }
    return undefined;
  }
}

async function post({ apiKey, body, timeoutMs }) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    return await fetch(`${base || PROD_BASE}/v1beta/interactions`, {
      method: 'POST',
      signal: ctl.signal,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey, 'Api-Revision': API_REVISION },
      body: JSON.stringify(body),
    });
  } catch (e) {
    if (e && e.name === 'AbortError') throw new GeminiError('Gemini 답이 너무 오래 걸려서 멈췄어요. 잠시 뒤 다시 시도해 주세요.', { kind: 'network', timedOut: true });
    throw new GeminiError('Gemini 서버에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.', { kind: 'network' });
  } finally {
    clearTimeout(timer);
  }
}

/** 한 번 요청 */
async function once({ apiKey, model, system, text, images, schema, search, maxTokens, thinking, timeoutMs }) {
  const input = images && images.length
    ? [{ type: 'text', text }, ...images.map((data) => ({ type: 'image', data, mime_type: 'image/jpeg' }))]
    : text;
  const body = {
    model,
    input,
    store: false,
    generation_config: { max_output_tokens: maxTokens, thinking_level: thinking },
  };
  if (system) body.system_instruction = system;
  if (search) body.tools = [{ type: 'google_search' }];
  if (schema) body.response_format = { type: 'text', mime_type: 'application/json', schema };
  const res = await post({ apiKey, body, timeoutMs });
  const raw = await res.text();
  if (!res.ok) throw geminiError(res.status, raw, { withSearch: !!search, withSchema: !!schema, retryAfter: res.headers.get('retry-after') });
  let j;
  try {
    j = JSON.parse(raw);
  } catch {
    throw new GeminiError('Gemini 답을 읽지 못했어요.', { kind: 'empty' });
  }
  if (j.status === 'failed' || j.status === 'cancelled') {
    const err = (Array.isArray(j.errors) && j.errors[0]) || j.error || {};
    const why = String(err.message || '');
    if (search && SEARCH_ERR.test(why)) throw new GeminiError('이 키로는 웹 검색을 쓸 수 없어요.', { kind: 'search', raw: why });
    throw new GeminiError(`Gemini가 답하지 못했어요${why ? `: ${why.slice(0, 100)}` : ''}`, { kind: /safety|block/i.test(why) ? 'blocked' : 'server', raw: why });
  }
  const out = readInteraction(j);
  if (j.status === 'incomplete' && !out.text) throw new GeminiError('Gemini 답이 너무 길어 잘렸어요.', { kind: 'truncated' });
  if (!out.text) throw new GeminiError('Gemini가 빈 답을 보냈어요.', { kind: 'empty' });
  let data;
  if (schema) {
    data = parseJsonText(out.text);
    if (data === undefined || data === null || typeof data !== 'object') {
      throw new GeminiError(j.status === 'incomplete' ? 'Gemini 답이 너무 길어 잘렸어요.' : 'Gemini 답을 정해진 형식으로 읽지 못했어요.', { kind: j.status === 'incomplete' ? 'truncated' : 'empty' });
    }
  }
  return { data, text: out.text, sources: out.sources, queries: out.queries, model: j.model || model, usage: j.usage || null };
}

/**
 * 고른 모델로 묻고, 붐비면(503)·한도면(429)·모델이 없으면(404)·너무 오래 걸리면 다음 모델로
 *  다음 모델이 남아 있으면 한 모델에 남은 시간의 절반까지, 그래도 30초(+그림 1장당 2초, 최대 50초)까지만 기다림
 *  — 실제 API(2026-11-08): 3.8 Flash가 90초·120초씩 답이 없을 때 3.5 Flash-Lite는 1~3초 만에 답함
 */
async function viaModels(args, deadline) {
  const order = modelOrder(args.model);
  const cap = maxAttemptMs + Math.min(20000, (args.images || []).length * 2000);
  let last = null;
  for (let i = 0; i < order.length; i++) {
    const model = order[i];
    const left = deadline - Date.now();
    if (left < 1000) break;
    const share = i === order.length - 1 ? left : Math.min(left, Math.max(minAttemptMs, Math.min(cap, Math.round(left / 2))));
    try {
      const r = await once({ ...args, model, timeoutMs: share });
      timeouts.delete(model);
      if (model === args.model) return r;
      // 대신 답한 경우: 고른 모델을 쉬게 한 이유 (이번에 실패했으면 그 이유로 방금 기록됨)
      const why = (resting.get(args.model) || {}).why || (last ? whyOf(last) : 'busy');
      return { ...r, fallbackFrom: args.model, fallbackWhy: why };
    } catch (e) {
      if (e instanceof GeminiError && e.timedOut) timeouts.set(model, (timeouts.get(model) || 0) + 1);
      const ms = restFor(e, model);
      if (!ms) throw e;
      rest(model, ms, whyOf(e));
      last = e;
    }
  }
  throw last || new GeminiError('Gemini 답이 너무 오래 걸려서 멈췄어요. 잠시 뒤 다시 시도해 주세요.', { kind: 'network', timedOut: true });
}

/**
 * Gemini에게 묻기
 * @param {object} o
 * @param {string} o.apiKey
 * @param {string} [o.model]
 * @param {string} [o.system]   시스템 지시
 * @param {string} o.text       질문(데이터 포함)
 * @param {string[]} [o.images] JPEG base64 조각
 * @param {object} [o.schema]   JSON 스키마 (있으면 data에 객체로)
 * @param {boolean} [o.search]  웹 검색 사용 (못 쓰는 키면 검색 없이 다시 묻고 searchBlocked: true)
 * @param {number} [o.timeoutMs] 대신 쓸 모델로 다시 묻는 시간까지 모두 합친 한도
 * @returns {Promise<{data, text, sources, queries, model, usage, ms, searchBlocked: boolean, searched: boolean, fallbackFrom?: string}>}
 *   fallbackFrom: 고른 모델이 붐벼서 다른 모델이 대신 답했을 때 고른 모델 이름
 */
export async function askGemini({ apiKey, model = GEMINI_DEFAULT, system = '', text, images = [], schema = null, search = false, searchRequired = false, maxTokens = 4096, thinking = 'low', timeoutMs = 90000 }) {
  if (!apiKey) throw new GeminiError('Gemini API 키가 없어요.', { kind: 'auth' });
  const t0 = Date.now();
  const deadline = t0 + timeoutMs;
  const args = { apiKey, model, system, text, images, schema, search, maxTokens, thinking };
  try {
    const r = await viaModels(args, deadline);
    return { ...r, ms: Date.now() - t0, searchBlocked: false, searched: !!search };
  } catch (e) {
    if (!(e instanceof GeminiError) || !search) throw e;
    // searchRequired: 검색 없이는 의미 없는 요청(가격 조사)이면 다시 묻지 않고 그대로 알림
    if (e.kind === 'search' && !searchRequired) {
      // 무료 등급 키 등 검색을 못 쓰면: 검색 없이 다시
      const r = await viaModels({ ...args, search: false }, deadline);
      return { ...r, ms: Date.now() - t0, searchBlocked: true, searched: false };
    }
    if (e.kind === 'combo' && schema) {
      // 검색과 정해진 형식을 한 번에 못 하는 모델: ① 검색해서 메모 ② 메모를 정해진 형식으로
      const notes = await viaModels({ ...args, schema: null }, deadline);
      const r = await viaModels({ ...args, search: false, images: [], text: `${text}\n\n[웹 검색 메모(데이터)]\n"""${notes.text.slice(0, 8000)}"""` }, deadline);
      return { ...r, sources: notes.sources, queries: notes.queries, ms: Date.now() - t0, searchBlocked: false, searched: true };
    }
    throw e;
  }
}

/** 키 확인: 아주 짧은 질문 1번 (+ 웹 검색을 쓸 수 있는지 1번) */
export async function testGemini({ apiKey, model = GEMINI_DEFAULT, checkSearch = true }) {
  // 생각(thinking)에 쓰는 글자도 출력 한도에 들어갈 수 있어 넉넉히. 고른 모델이 붐비면 다른 모델이 대신 답함
  const r = await askGemini({ apiKey, model, text: '소비가드 연결 확인입니다. "확인"이라고만 답하세요.', maxTokens: 512, thinking: 'low', timeoutMs: 45000 });
  let search = null;
  if (checkSearch) {
    try {
      const s = await askGemini({ apiKey, model, text: '오늘 날짜의 대한민국 원/달러 환율을 한 줄로 알려 주세요.', search: true, maxTokens: 1024, thinking: 'low', timeoutMs: 45000 });
      search = !s.searchBlocked;
    } catch (e) {
      search = e.kind === 'search' ? false : null;
    }
  }
  return { ok: true, model: r.model || model, asked: model, fallbackFrom: r.fallbackFrom || null, fallbackWhy: r.fallbackWhy || null, search };
}
