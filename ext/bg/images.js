// 상세 이미지 가져오기 (백그라운드)
//  쇼핑몰 이미지 서버(쿠팡·네이버·11번가)에서 상세 이미지를 받아, AI가 읽기 좋게 가로 800px·세로 1,200px 조각으로 자름
//  - 버튼을 눌렀을 때만, 한 번에 최대 12장
//  - 쇼핑몰이 밖에서 받는 것을 막은 이미지는 건너뜀 (몇 장 건너뛰었는지 알려 줌)
//  - 판매자가 다른 이미지 서버(예: 11번가 판매자의 ssgcdn.com)에 올린 이미지는, 사용자가 그 사이트를 한 번 허락해야 받을 수 있음 → failed로 알려 줌
const MAX_BYTES = 12 * 1024 * 1024;

// 허락받을 사이트 범위의 모양: 사이트 하나(과 그 하위 주소)만 — https://*/* 같은 '모든 사이트'는 안 됨
export const GRANT_PATTERN = /^https?:\/\/(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?\/\*$/i;

/** 이미지 주소 → 허락받을 사이트 범위: https://salln-static.ssgcdn.com/a.jpg → https://*.ssgcdn.com/* (img.x.co.kr → *.x.co.kr) */
export function grantPattern(url) {
  try {
    const u = new URL(url);
    const h = u.hostname;
    if (!/^https?:$/.test(u.protocol) || !h.includes('.')) return null;
    if (/^[\d.]+$/.test(h)) return `${u.protocol}//${h}/*`;
    const parts = h.split('.');
    const n = parts.length >= 3 && parts[parts.length - 1].length === 2 && /^(co|or|ne|go|ac|re|pe|com|net|org)$/.test(parts[parts.length - 2]) ? 3 : 2;
    const p = `${u.protocol}//*.${parts.slice(-n).join('.')}/*`;
    return GRANT_PATTERN.test(p) ? p : null;
  } catch {
    return null;
  }
}

/** 'https://*.ssgcdn.com/*' → 'ssgcdn.com' (사용자에게 보여 줄 이름) */
export const patternHost = (p) => String(p).replace(/^https?:\/\//, '').replace(/\/\*$/, '').replace(/^\*\./, '');

async function toBase64(blob) {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  return btoa(s);
}

/**
 * 상세 이미지가 많으면 어느 것을 받을지: 맨 위 몇 장 + 맨 아래 쪽 (사양·KC 인증·정격전압 같은 법정 표기는 보통 맨 아래 그림에 있음)
 * @returns {number[]} 받을 이미지 번호 (위에서부터 차례로)
 */
export function pickUrls(n, max = 16, head = 4) {
  const all = Array.from({ length: n }, (_, i) => i);
  if (n <= max) return all;
  const h = Math.min(head, Math.floor(max / 3));
  return [...all.slice(0, h), ...all.slice(n - (max - h))];
}

/**
 * 이미지를 받아 크기만 잼 (조각은 고른 것만 나중에 만듦 — 긴 상세 이미지를 통째로 다 자르지 않도록)
 * @param {string[]} urls 위에서부터 차례로
 * @returns {Promise<{imgs: Array<{url, at, blob, w, h}>, total, skipped, failed: string[]}>}
 *   at: urls 안의 순서 · failed: 받지 못한 주소 (허락받지 않은 다른 사이트의 이미지 서버면 여기에 들어감)
 */
export async function loadImages(urls, { max = 16, head = 4, concurrency = 4 } = {}) {
  const list = (urls || []).filter(Boolean);
  const picks = pickUrls(list.length, max, head);
  const slots = new Array(picks.length).fill(null);
  const failed = [];
  let skipped = 0;
  let next = 0;
  const work = async () => {
    while (next < picks.length) {
      const k = next;
      next += 1;
      const url = list[picks[k]];
      let res;
      try {
        res = await fetch(url, { credentials: 'omit' });
      } catch {
        failed.push(url);
        skipped += 1;
        continue;
      }
      try {
        if (!res.ok) {
          skipped += 1;
          continue;
        }
        const blob = await res.blob();
        if (!/^image\//.test(blob.type) || blob.size > MAX_BYTES) {
          skipped += 1;
          continue;
        }
        const bmp = await createImageBitmap(blob);
        const w = bmp.width;
        const h = bmp.height;
        bmp.close();
        // 아이콘·작은 배너는 읽지 않음 (건너뛴 것으로 세지도 않음)
        if (w < 300 || h < 150) continue;
        slots[k] = { url, at: picks[k], blob, w, h };
      } catch {
        skipped += 1;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, picks.length) }, work));
  return { imgs: slots.filter(Boolean), total: list.length, skipped, failed };
}

/**
 * 받은 이미지들을 위에서부터 이어 붙였다고 보고, AI가 읽기 좋은 조각(가로 800px·세로 1,200px)으로 나눌 계획
 * @returns {Array<{i, y, sh, W, h}>} i: imgs 안의 번호 · y·sh: 원본에서 자를 위치·높이 · W·h: 조각 크기
 */
export function chunkPlan(imgs, { width = 800, chunk = 1200 } = {}) {
  const plan = [];
  (imgs || []).forEach((img, i) => {
    const scale = Math.min(1, width / img.w);
    const W = Math.round(img.w * scale);
    const H = Math.round(img.h * scale);
    for (let y = 0; y < H; y += chunk) {
      const h = Math.min(chunk, H - y);
      if (h < 80) break;
      plan.push({ i, y: y / scale, sh: h / scale, W, h });
    }
  });
  return plan;
}

/**
 * 조각을 몇 번에 나눠 읽을지: 첫 번째는 맨 위 조금 + 맨 아래 쪽, 그다음부터는 남은 것 중 아래쪽부터 위로
 *  (상세 설명이 길어도 사양 표가 있는 아래쪽을 먼저 읽음)
 * @returns {number[][]} 조각 번호 묶음 (묶음 안은 위에서부터 차례로)
 */
export function passPlan(n, per = 14, passes = 2) {
  if (n <= 0) return [];
  if (n <= per) return [Array.from({ length: n }, (_, i) => i)];
  const head = Math.min(4, Math.floor(per / 3));
  const tail = per - head;
  const out = [[...Array.from({ length: head }, (_, i) => i), ...Array.from({ length: tail }, (_, i) => n - tail + i)]];
  let hi = n - tail; // 아직 안 읽은 구간: [head, hi)
  while (out.length < passes && hi > head) {
    const lo = Math.max(head, hi - per);
    out.push(Array.from({ length: hi - lo }, (_, i) => lo + i));
    hi = lo;
  }
  return out;
}

/** 고른 조각만 JPEG로 만듦 → { chunks: base64[], images: 쓴 이미지 번호(urls 안의 순서) } */
export async function renderChunks(imgs, plan, idxs) {
  const chunks = [];
  const images = new Set();
  const byImg = new Map();
  for (const k of [...idxs].sort((a, b) => a - b)) {
    const c = plan[k];
    if (!c) continue;
    if (!byImg.has(c.i)) byImg.set(c.i, []);
    byImg.get(c.i).push(c);
  }
  for (const [i, parts] of [...byImg.entries()].sort((a, b) => a[0] - b[0])) {
    const img = imgs[i];
    let bmp;
    try {
      bmp = await createImageBitmap(img.blob);
    } catch {
      continue;
    }
    for (const c of parts) {
      try {
        const canvas = new OffscreenCanvas(c.W, c.h);
        const g = canvas.getContext('2d');
        g.fillStyle = '#FFFFFF';
        g.fillRect(0, 0, c.W, c.h);
        g.drawImage(bmp, 0, c.y, img.w, c.sh, 0, 0, c.W, c.h);
        chunks.push(await toBase64(await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.82 })));
        images.add(img.at);
      } catch {
        // 이 조각만 건너뜀
      }
    }
    bmp.close();
  }
  return { chunks, images };
}

/**
 * 상세 이미지 → 조각 (한 번에 읽을 만큼만: 맨 위 조금 + 맨 아래 쪽)
 * @param {string[]} urls
 * @returns {Promise<{chunks: string[], read: number, total: number, skipped: number, failed: string[]}>}
 *   read: 조각을 하나라도 쓴 이미지 수 · total: 받은 주소 수
 */
export async function imageChunks(urls, { width = 800, chunk = 1200, maxChunks = 24, maxImages = 16 } = {}) {
  const got = await loadImages(urls, { max: maxImages });
  const plan = chunkPlan(got.imgs, { width, chunk });
  const first = passPlan(plan.length, maxChunks, 1)[0] || [];
  const { chunks, images } = await renderChunks(got.imgs, plan, first);
  return { chunks, read: images.size, total: got.total, skipped: got.skipped, failed: got.failed };
}
