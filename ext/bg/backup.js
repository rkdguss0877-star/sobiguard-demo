// 기록 백업: chrome.storage.sync에 저장 → 같은 Google 계정으로 로그인한 크롬이면 다른 컴퓨터·재설치 후에도 복원
// 크롬 동기화 저장소 한도(전체 약 100KB, 항목당 8KB) 때문에 gzip 압축 → base64 → 7,000자 조각으로 나눠 저장.
// 너무 크면 덜 중요한 것(검색 기록 → 결정 기록 → 오래된 구매 기록)부터 줄임. 조회 기록·가격 기록·캐시는 이 컴퓨터에만.
const PREFIX = 'sgb:';
const CHUNK = 7000;
const LIMIT = 92 * 1024;

function toB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function pack(obj) {
  const stream = new Blob([JSON.stringify(obj)]).stream().pipeThrough(new CompressionStream('gzip'));
  return toB64(new Uint8Array(await new Response(stream).arrayBuffer()));
}

export async function unpack(s) {
  const stream = new Blob([fromB64(s)]).stream().pipeThrough(new DecompressionStream('gzip'));
  return JSON.parse(await new Response(stream).text());
}

/** 백업할 내용만 골라 작게 (구매·검색 기록은 배열로) */
export function payloadOf(db) {
  return {
    v: 8,
    ts: Date.now(),
    profile: db.profile,
    budget: db.budget,
    settings: db.settings,
    purchases: db.purchases.map((o) => [o.orderId, o.name, o.price, o.qty, o.orderedAt, o.site, o.source, o.typeId, o.group, o.key || null]),
    savings: db.savings,
    decisions: db.decisions.slice(-120).map(({ items, ...d }) => d),
    feedback: db.feedback.map(({ items, ...f }) => f),
    checkins: db.checkins.filter((c) => !c.done),
    model: db.model,
    searchLogs: db.searchLogs.slice(-150).map((l) => [l.keyword, l.site, l.type, l.typeId, l.ts]),
  };
}

function expand(p) {
  return {
    ...p,
    purchases: (p.purchases || []).map(([orderId, name, price, qty, orderedAt, site, source, typeId, group, key]) => ({ orderId, name, price, qty, orderedAt, site, source, typeId, group, key })),
    searchLogs: (p.searchLogs || []).map(([keyword, site, type, typeId, ts]) => ({ keyword, site, type, typeId, ts })),
  };
}

const keyOf = (uid, i) => `${PREFIX}${uid}:${i}`;
const metaKeyOf = (uid) => `${PREFIX}${uid}:m`;

export async function writeBackup(uid, db) {
  const payload = payloadOf(db);
  let data = await pack(payload);
  const shrink = [
    (p) => { p.searchLogs = p.searchLogs.slice(-40); },
    (p) => { p.decisions = p.decisions.slice(-30); },
    (p) => { p.purchases = p.purchases.slice(-Math.ceil(p.purchases.length * 0.7)); },
    (p) => { p.purchases = p.purchases.slice(-Math.ceil(p.purchases.length * 0.7)); },
    (p) => { p.searchLogs = []; p.decisions = []; },
  ];
  for (const step of shrink) {
    if (data.length <= LIMIT) break;
    step(payload);
    data = await pack(payload);
  }
  if (data.length > LIMIT) throw new Error('백업할 기록이 너무 많아요');
  const chunks = [];
  for (let i = 0; i < data.length; i += CHUNK) chunks.push(data.slice(i, i + CHUNK));
  const old = (await chrome.storage.sync.get(metaKeyOf(uid)))[metaKeyOf(uid)];
  const meta = { v: 8, n: chunks.length, ts: payload.ts, bytes: data.length, purchases: payload.purchases.length };
  const obj = { [metaKeyOf(uid)]: meta };
  chunks.forEach((c, i) => { obj[keyOf(uid, i)] = c; });
  await chrome.storage.sync.set(obj);
  if (old && old.n > chunks.length) await chrome.storage.sync.remove(Array.from({ length: old.n - chunks.length }, (_, k) => keyOf(uid, chunks.length + k)));
  return meta;
}

export async function backupMeta(uid) {
  return (await chrome.storage.sync.get(metaKeyOf(uid)))[metaKeyOf(uid)] || null;
}

/** 백업 읽기 (아직 동기화 중이라 조각이 다 오지 않았으면 null) */
export async function readBackup(uid) {
  const meta = await backupMeta(uid);
  if (!meta || !meta.n) return null;
  const keys = Array.from({ length: meta.n }, (_, i) => keyOf(uid, i));
  const got = await chrome.storage.sync.get(keys);
  if (keys.some((k) => typeof got[k] !== 'string')) return null;
  return { meta, data: expand(await unpack(keys.map((k) => got[k]).join(''))) };
}

export async function deleteBackup(uid) {
  const meta = await backupMeta(uid);
  const keys = [metaKeyOf(uid), ...Array.from({ length: (meta && meta.n) || 0 }, (_, i) => keyOf(uid, i))];
  await chrome.storage.sync.remove(keys);
}

/**
 * 백업을 지금 기록에 합치기 (어느 쪽 기록도 지우지 않음)
 * 구매·아낀 돈·결정·만족도·검색은 합집합, 특징·예산·설정은 더 최근 쪽, 개인 가중치는 더 많이 배운 쪽
 */
export function mergeInto(db, b) {
  const added = { purchases: 0, feedback: 0 };
  const union = (arr, more, keyFn, counter) => {
    const seen = new Set(arr.map(keyFn));
    for (const x of more || []) {
      const k = keyFn(x);
      if (seen.has(k)) continue;
      seen.add(k);
      arr.push(x);
      if (counter) added[counter] += 1;
    }
  };
  union(db.purchases, b.purchases, (o) => o.orderId, 'purchases');
  db.purchases.sort((x, y) => x.orderedAt - y.orderedAt);
  union(db.savings, b.savings, (x) => `${x.ts}|${x.name}`);
  union(db.decisions, b.decisions, (x) => `${x.ts}|${x.key}`);
  union(db.feedback, b.feedback, (x) => `${x.orderId}|${x.stage}`, 'feedback');
  union(db.searchLogs, b.searchLogs, (x) => `${x.ts}|${x.keyword}`);
  union(db.checkins, b.checkins, (x) => `${x.orderId}|${x.stage}`);
  for (const arr of [db.savings, db.decisions, db.feedback, db.searchLogs]) arr.sort((x, y) => (x.ts || 0) - (y.ts || 0));
  const answered = new Set(db.feedback.map((f) => `${f.orderId}|${f.stage}`));
  for (const c of db.checkins) if (answered.has(`${c.orderId}|${c.stage}`)) c.done = true;
  if (db.searchLogs.length > 500) db.searchLogs.splice(0, db.searchLogs.length - 500);
  if (db.decisions.length > 300) db.decisions.splice(0, db.decisions.length - 300);

  const newer = (b.ts || 0) > (db.updatedAt || 0);
  if (b.profile && (newer || !db.profile.traits)) db.profile = { ...db.profile, ...b.profile };
  if (b.budget != null && (db.budget == null || newer)) db.budget = b.budget;
  if (b.settings && newer) db.settings = { ...db.settings, ...b.settings };
  if (b.model && (!db.model || (b.model.n || 0) > (db.model.n || 0))) db.model = b.model;
  return added;
}
