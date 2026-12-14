// 소비가드 계정: Google 계정으로 가입·로그인 (서버 없이)
//  - 기본: 크롬에 로그인된 Google 계정을 그대로 씀 (chrome.identity.getProfileUserInfo) — 따로 설정할 것이 없음
//  - 선택: Google 로그인 창에서 계정 고르기 (설정에 OAuth 클라이언트 ID를 넣으면 chrome.identity.launchWebAuthFlow)
// 비밀번호는 다루지 않고, Google이 알려 주는 계정 ID·이메일·이름만 씀.

/** 개발·테스트 전용: 저장소에 devIdentity가 있으면 그 계정으로 간주 (일반 사용자에게는 없음) */
async function devIdentity() {
  const { devIdentity: d } = await chrome.storage.local.get('devIdentity');
  return d && d.id ? d : null;
}

/** 크롬에 로그인된 Google 계정 (없으면 null) */
export async function chromeGoogleAccount() {
  const dev = await devIdentity();
  if (dev) return { id: String(dev.id), email: dev.email || '', name: dev.name || null, picture: null, method: 'chrome' };
  if (!chrome.identity || !chrome.identity.getProfileUserInfo) return null;
  const info = await new Promise((resolve) => {
    try {
      chrome.identity.getProfileUserInfo({ accountStatus: 'ANY' }, (r) => resolve(r || null));
    } catch {
      resolve(null);
    }
  });
  if (!info || !info.id) return null;
  return { id: info.id, email: info.email || '', name: null, picture: null, method: 'chrome' };
}

/** Google 로그인 창 (OAuth 2.0 암시적 흐름 → 사용자 정보 API로 계정 확인) */
export async function oauthGoogleAccount(clientId) {
  const redirect = chrome.identity.getRedirectURL();
  const url = `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
    client_id: clientId,
    response_type: 'token',
    redirect_uri: redirect,
    scope: 'openid email profile',
    prompt: 'select_account',
  })}`;
  let result;
  try {
    result = await chrome.identity.launchWebAuthFlow({ url, interactive: true });
  } catch (e) {
    throw new Error(/did not approve|canceled|cancelled|closed/i.test(e.message || '') ? 'Google 로그인 창을 닫았어요' : `Google 로그인 실패: ${e.message}`);
  }
  const params = new URLSearchParams(new URL(result).hash.slice(1));
  const token = params.get('access_token');
  if (!token) throw new Error(params.get('error') === 'access_denied' ? 'Google 로그인을 허용하지 않았어요' : 'Google 로그인에 실패했어요');
  const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`Google 계정 정보를 받지 못했어요 (HTTP ${res.status})`);
  const u = await res.json();
  if (!u.sub) throw new Error('Google 계정 정보가 올바르지 않아요');
  return { id: u.sub, email: u.email || '', name: u.name || null, picture: u.picture || null, method: 'oauth' };
}

/** OAuth 클라이언트에 등록해야 하는 리디렉션 주소 */
export function redirectUrl() {
  return chrome.identity && chrome.identity.getRedirectURL ? chrome.identity.getRedirectURL() : null;
}

/** Google 계정 → 소비가드 사용자 ID (같은 계정이면 어느 컴퓨터에서든 같음) */
export const googleUserId = (id) => `g_${id}`;

export function displayNameOf(acct) {
  if (acct.name) return acct.name;
  if (acct.email) return acct.email.split('@')[0];
  return 'Google 사용자';
}
