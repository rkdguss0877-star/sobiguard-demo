// 이메일 회원가입·로그인 (서버 없이, 이 컴퓨터의 크롬 저장소에만)
//  - 비밀번호는 저장하지 않고 PBKDF2(SHA-256, 21만 번) + 계정마다 다른 무작위 솔트로 만든 값만 저장
//  - 로그인 5번 틀리면 5분 동안 잠금 (같은 컴퓨터에서 비밀번호를 마구 넣어 보는 것을 막음)
//  - 전화번호(선택)는 계정 정보에만 두고, 크롬 동기화 백업에는 넣지 않음
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const hex = (buf) => [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, '0')).join('');

export const ITERATIONS = 210000;
export const TERMS_VERSION = '2026-10';
const MAX_FAILS = 5;
const LOCK_MS = 5 * 60 * 1000;

export const normEmail = (e) => String(e || '').trim().toLowerCase();
const EMAIL_RE = /^[^\s@()<>,;:"[\]]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i;
const PHONE_RE = /^01[016789]-?\d{3,4}-?\d{4}$/;

/** 비밀번호 규칙: 10자 이상 + 영문·숫자·특수문자 모두 */
export function passwordChecks(pw) {
  const s = String(pw || '');
  return { length: s.length >= 10, letter: /[a-z]/i.test(s), digit: /\d/.test(s), special: /[^a-z0-9\s]/i.test(s), noSpace: !/\s/.test(s) };
}
export const passwordOk = (pw) => Object.values(passwordChecks(pw)).every(Boolean);

/** 입력 확인 → 틀린 칸과 이유 (없으면 빈 객체) */
export function validateSignup({ email, password, password2, name, phone, agree } = {}) {
  const err = {};
  const e = normEmail(email);
  if (!e) err.email = '이메일을 입력해 주세요';
  else if (!EMAIL_RE.test(e) || e.length > 120) err.email = '이메일 형식이 올바르지 않아요';
  if (!password) err.password = '비밀번호를 입력해 주세요';
  else if (!passwordOk(password)) err.password = '10자 이상이면서 영문, 숫자, 특수문자를 모두 포함해 주세요 (띄어쓰기 없이)';
  else if (e && password.toLowerCase().includes(e.split('@')[0]) && e.split('@')[0].length >= 4) err.password = '비밀번호에 이메일 아이디를 넣지 말아 주세요';
  if (password && password2 !== undefined && password !== password2) err.password2 = '비밀번호가 서로 달라요';
  const n = String(name || '').trim();
  if (!n) err.name = '이름을 입력해 주세요';
  else if (n.length > 20) err.name = '이름은 20자까지 쓸 수 있어요';
  const p = String(phone || '').trim();
  if (p && !PHONE_RE.test(p)) err.phone = '휴대폰 번호 형식이 아니에요 (예: 010-1234-5678)';
  const a = agree || {};
  if (!a.age || !a.terms || !a.privacy) err.agree = '필수 항목에 모두 동의해 주세요';
  return err;
}

export async function hashPassword(password, saltB64 = null, iterations = ITERATIONS) {
  const salt = saltB64 ? unb64(saltB64) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  return { salt: b64(salt), hash: b64(bits), iterations };
}

/** 길이가 같으면 끝까지 비교 (어디서 틀렸는지 시간으로 드러나지 않게) */
function sameString(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i += 1) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/** 이메일 → 소비가드 사용자 ID (같은 이메일이면 어느 컴퓨터에서든 같음 — 백업을 이어 쓰도록) */
export async function emailUserId(email) {
  return `e_${hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(normEmail(email)))).slice(0, 20)}`;
}

export const formatPhone = (p) => {
  const d = String(p || '').replace(/\D/g, '');
  if (!d) return null;
  return d.length === 11 ? `${d.slice(0, 3)}-${d.slice(3, 7)}-${d.slice(7)}` : `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`;
};

/**
 * 계정 저장소: chrome.storage.local 'emailAccounts' = { [이메일]: {email, uid, name, phone, salt, hash, iterations, terms, createdAt, fails, lockUntil} }
 * @param {{get, set}} store
 */
export function emailAccounts(store) {
  const all = async () => (await store.get('emailAccounts')).emailAccounts || {};
  const save = async (map) => store.set({ emailAccounts: map });

  return {
    async exists(email) {
      return !!(await all())[normEmail(email)];
    },

    async signup(input) {
      const err = validateSignup(input);
      if (Object.keys(err).length) return { ok: false, fields: err };
      const email = normEmail(input.email);
      const map = await all();
      if (map[email]) return { ok: false, fields: { email: '이미 가입된 이메일이에요. 로그인해 주세요' }, exists: true };
      const pw = await hashPassword(input.password);
      const acct = {
        email,
        uid: await emailUserId(email),
        name: String(input.name).trim(),
        phone: formatPhone(input.phone),
        ...pw,
        terms: { version: TERMS_VERSION, age: true, terms: true, privacy: true, at: Date.now() },
        createdAt: Date.now(),
        fails: 0,
        lockUntil: 0,
      };
      map[email] = acct;
      await save(map);
      return { ok: true, account: { email, uid: acct.uid, name: acct.name } };
    },

    async login({ email, password }) {
      const e = normEmail(email);
      if (!e || !password) return { ok: false, error: '이메일과 비밀번호를 입력해 주세요' };
      const map = await all();
      const acct = map[e];
      if (!acct) return { ok: false, error: '이메일 또는 비밀번호가 맞지 않아요', unknown: true };
      if (acct.lockUntil > Date.now()) return { ok: false, error: `비밀번호를 여러 번 틀려서 ${Math.ceil((acct.lockUntil - Date.now()) / 60000)}분 동안 로그인할 수 없어요`, locked: true };
      const { hash } = await hashPassword(password, acct.salt, acct.iterations || ITERATIONS);
      if (!sameString(hash, acct.hash)) {
        acct.fails = (acct.fails || 0) + 1;
        if (acct.fails >= MAX_FAILS) {
          acct.lockUntil = Date.now() + LOCK_MS;
          acct.fails = 0;
        }
        await save(map);
        return { ok: false, error: acct.lockUntil > Date.now() ? '비밀번호를 5번 틀려서 5분 동안 로그인할 수 없어요' : `이메일 또는 비밀번호가 맞지 않아요 (${MAX_FAILS - acct.fails}번 더 틀리면 5분 잠금)` };
      }
      acct.fails = 0;
      acct.lockUntil = 0;
      acct.lastLoginAt = Date.now();
      await save(map);
      return { ok: true, account: { email: e, uid: acct.uid, name: acct.name } };
    },

    async changePassword({ email, current, next }) {
      const r = await this.login({ email, password: current });
      if (!r.ok) return r;
      if (!passwordOk(next)) return { ok: false, error: '새 비밀번호는 10자 이상이면서 영문, 숫자, 특수문자를 모두 포함해 주세요' };
      const map = await all();
      Object.assign(map[normEmail(email)], await hashPassword(next));
      await save(map);
      return { ok: true };
    },

    async remove(email) {
      const map = await all();
      delete map[normEmail(email)];
      await save(map);
      return { ok: true };
    },
  };
}
