// 작은 그래프: 가격 추세(선), 쇼핑몰별 가격·별점 분포(가로 막대), 월별 지출·구매율(세로 막대·선)
// SVG·HTML 문자열을 만들고, bind()를 부르면 마우스를 올린 곳의 값을 말풍선으로 보여 줌
// 색은 CSS 변수(--sg-series-1, --sg-grid, --sg-axis, --sg-surface, --sg-ref)로 — 상품 패널(그림자 DOM)과 설정 화면이 각자 정의
globalThis.SGCharts = (() => {
  const T = globalThis.SGText;

  const FMT = {
    won: (v) => T.won(v),
    short: (v) => T.shortWon(v),
    pct: (v) => `${Math.round(v)}%`,
    num: (v) => Number(v).toLocaleString('ko-KR'),
  };
  const X_FMT = {
    date: (t) => {
      const d = new Date(t);
      return `${d.getMonth() + 1}/${d.getDate()}`;
    },
    month: (t) => `${new Date(t).getMonth() + 1}월`,
  };

  /**
   * 선 그래프 (한 줄짜리 — 범례 없이 제목이 이름을 대신함)
   * @param {object} o
   * @param {Array<{t:number, v:number}>} o.points
   * @param {{v:number, label:string}|null} o.ref  기준선 (예: 다른 쇼핑몰 최저가)
   * @param {'won'|'pct'|'num'} o.fmt   값 표시 방식 / o.axis 축 눈금 표시 방식 / o.x 'date'|'month'
   */
  function line({ points, ref = null, fmt = 'won', axis = 'short', x = 'date', width = 320, height = 150, label = '추세', markers = null, domain = null }) {
    const pts = (points || []).filter((p) => Number.isFinite(p.v) && Number.isFinite(p.t)).sort((a, b) => a.t - b.t);
    if (pts.length < 2) return '';
    const L = 48;
    const R = 16;
    const TOP = 18;
    const B = 24;
    const w = width - L - R;
    const h = height - TOP - B;
    const vs = pts.map((p) => p.v).concat(ref ? [ref.v] : []);
    let lo = domain ? domain[0] : Math.min(...vs);
    let hi = domain ? domain[1] : Math.max(...vs);
    if (lo === hi) {
      lo -= Math.abs(lo) * 0.05 || 1;
      hi += Math.abs(hi) * 0.05 || 1;
    }
    if (!domain) {
      const pad = (hi - lo) * 0.15;
      lo -= pad;
      hi += pad;
    }
    const t0 = pts[0].t;
    const t1 = pts[pts.length - 1].t;
    const sx = (t) => L + (t1 === t0 ? w / 2 : ((t - t0) / (t1 - t0)) * w);
    const sy = (v) => TOP + (1 - (v - lo) / (hi - lo)) * h;
    const xy = pts.map((p) => [p.t, p.v, +sx(p.t).toFixed(1), +sy(p.v).toFixed(1)]);
    const path = xy.map((p, i) => `${i ? 'L' : 'M'}${p[2]},${p[3]}`).join('');
    const dataMin = Math.min(...pts.map((p) => p.v));
    const dataMax = Math.max(...pts.map((p) => p.v));
    const ticks = dataMin === dataMax ? [dataMin] : [dataMin, dataMax];
    const af = FMT[axis] || FMT.short;
    const grid = ticks.map((v) => `<line x1="${L}" x2="${L + w}" y1="${sy(v).toFixed(1)}" y2="${sy(v).toFixed(1)}" class="g"/><text x="${L - 6}" y="${(sy(v) + 3.5).toFixed(1)}" text-anchor="end" class="a">${T.esc(af(v))}</text>`).join('');
    const xf = X_FMT[x] || X_FMT.date;
    const xLabels = `<text x="${L}" y="${height - 6}" class="a">${T.esc(xf(t0))}</text><text x="${L + w}" y="${height - 6}" text-anchor="end" class="a">${T.esc(xf(t1))}</text>`;
    const refLine = ref ? `<line x1="${L}" x2="${L + w}" y1="${sy(ref.v).toFixed(1)}" y2="${sy(ref.v).toFixed(1)}" class="ref"/><text x="${L + 4}" y="${(sy(ref.v) - 4).toFixed(1)}" class="a">${T.esc(ref.label)}</text>` : '';
    const showMarkers = markers ?? pts.length <= 14;
    const dots = (showMarkers ? xy : [xy[xy.length - 1]]).map((p) => `<circle cx="${p[2]}" cy="${p[3]}" r="4" class="m"/>`).join('');
    const last = xy[xy.length - 1];
    const lastLabel = `<text x="${Math.min(last[2], L + w)}" y="${(last[3] - 9).toFixed(1)}" text-anchor="end" class="v">${T.esc((FMT[fmt] || FMT.won)(last[1]))}</text>`;
    const data = T.esc(JSON.stringify({ pts: xy, fmt, x, width }));
    return `<div class="sg-chart" data-chart="line" data-d="${data}">
      <svg viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="${T.esc(label)}">
        ${grid}${xLabels}${refLine}
        <path d="${path}" class="s"/>${dots}${lastLabel}
        <line class="cross" x1="0" x2="0" y1="${TOP}" y2="${TOP + h}" visibility="hidden"/>
        <circle class="hov" r="5" cx="0" cy="0" visibility="hidden"/>
        <rect class="hit" x="${L - 8}" y="0" width="${w + 16}" height="${height}" fill="transparent"/>
      </svg><div class="sg-tip" hidden></div></div>`;
  }

  const DAY_MS = 24 * 60 * 60 * 1000;
  const WEEKDAY = ['일', '월', '화', '수', '목', '금', '토'];
  const dayLabel = (t) => {
    const d = new Date(t);
    return `${d.getMonth() + 1}/${d.getDate()} (${WEEKDAY[d.getDay()]})`;
  };
  const moveOf = (d) => (d.c > d.o ? 'up' : d.c < d.o ? 'down' : 'flat');

  /**
   * 주식 그래프처럼 보는 가격 기록 — 하루 한 칸(일봉)
   *  몸통: 전날 종가 → 그날 마지막 가격, 꼬리: 그날 본 가장 싼·비싼 가격
   *  오르면 빨강(▲)·내리면 파랑(▼)·그대로면 회색 (한국 증권 앱과 같은 색, 화살표로도 구분)
   *  하루 칸이 너무 좁아지면(긴 기간) 종가 선 그래프로 바꿈. 오른쪽 끝에 지금 가격 표시
   * @param {Array<{t, o, h, l, c}>} days  날짜순 일봉
   * @param {{v, label}|null} ref  기준선 (다른 쇼핑몰 최저가)
   * @param {number|null} avg      기간 평균 (점선)
   */
  function stock({ days, ref = null, avg = null, width = 340, height = 176, label = '가격 기록' }) {
    const list = (days || []).filter((d) => Number.isFinite(d.c) && Number.isFinite(d.t)).sort((a, b) => a.t - b.t);
    if (list.length < 2) return '';
    const L = 6;
    const R = 58;
    const TOP = 16;
    const B = 22;
    const w = width - L - R;
    const h = height - TOP - B;
    const vals = list.flatMap((d) => [d.h, d.l, d.c]).concat(ref ? [ref.v] : []);
    let lo = Math.min(...vals);
    let hi = Math.max(...vals);
    if (lo === hi) {
      lo -= Math.abs(lo) * 0.04 || 1;
      hi += Math.abs(hi) * 0.04 || 1;
    }
    const pad = (hi - lo) * 0.12;
    lo -= pad;
    hi += pad;
    const d0 = list[0].t;
    const span = Math.max(1, Math.round((list[list.length - 1].t - d0) / DAY_MS));
    const slot = w / (span + 1);
    const candles = slot >= 3;
    const cw = Math.max(2, Math.min(12, slot * 0.62));
    const sx = (t) => L + slot / 2 + Math.round((t - d0) / DAY_MS) * slot;
    const sy = (v) => TOP + (1 - (v - lo) / (hi - lo)) * h;
    const f = (v) => +v.toFixed(1);
    const dataMin = Math.min(...list.map((d) => d.l));
    const dataMax = Math.max(...list.map((d) => d.h));
    const ticks = dataMin === dataMax ? [dataMin] : [dataMax, (dataMin + dataMax) / 2, dataMin];
    const grid = ticks.map((v) => `<line x1="${L}" x2="${L + w}" y1="${f(sy(v))}" y2="${f(sy(v))}" class="g"/><text x="${L + w + 6}" y="${f(sy(v) + 3.5)}" class="a">${T.esc(T.shortWon(v))}</text>`).join('');
    const mid = list[Math.floor(list.length / 2)];
    const xl = (t, anchor) => `<text x="${f(Math.min(L + w, Math.max(L, sx(t))))}" y="${height - 6}" text-anchor="${anchor}" class="a">${T.esc(X_FMT.date(t))}</text>`;
    const xLabels = xl(list[0].t, 'start') + (list.length >= 5 ? xl(mid.t, 'middle') : '') + xl(list[list.length - 1].t, 'end');
    const avgLine = avg ? `<line x1="${L}" x2="${L + w}" y1="${f(sy(avg))}" y2="${f(sy(avg))}" class="avg"/><text x="${L + 2}" y="${f(sy(avg) - 4)}" class="a">평균 ${T.esc(T.shortWon(avg))}</text>` : '';
    const refLine = ref ? `<line x1="${L}" x2="${L + w}" y1="${f(sy(ref.v))}" y2="${f(sy(ref.v))}" class="ref"/><text x="${L + w}" y="${f(sy(ref.v) + 12)}" text-anchor="end" class="a">${T.esc(ref.label)}</text>` : '';
    let marks;
    if (candles) {
      // 기록이 없는 날을 건너뛴 곳은 점선으로 이어서 '그사이 가격은 모름'을 보여 줌
      const gaps = list.slice(1).map((d, i) => (Math.round((d.t - list[i].t) / DAY_MS) > 1 ? `<line x1="${f(sx(list[i].t))}" x2="${f(sx(d.t))}" y1="${f(sy(list[i].c))}" y2="${f(sy(d.o))}" class="gap"/>` : '')).join('');
      marks = gaps + list.map((d) => {
        const x = sx(d.t);
        const top = sy(Math.max(d.o, d.c));
        const bh = Math.max(2, Math.abs(sy(d.o) - sy(d.c)));
        return `<g class="cd ${moveOf(d)}"><line x1="${f(x)}" x2="${f(x)}" y1="${f(sy(d.h))}" y2="${f(sy(d.l))}" class="wk"/><rect x="${f(x - cw / 2)}" y="${f(top)}" width="${f(cw)}" height="${f(bh)}" rx="1"/></g>`;
      }).join('');
    } else {
      const path = list.map((d, i) => `${i ? 'L' : 'M'}${f(sx(d.t))},${f(sy(d.c))}`).join('');
      marks = `<path d="${path}" class="s"/>`;
    }
    const last = list[list.length - 1];
    const prev = list[list.length - 2];
    const lastMove = last.c > prev.c ? 'up' : last.c < prev.c ? 'down' : 'flat';
    const ty = Math.max(TOP, Math.min(TOP + h, sy(last.c)));
    const tag = `<line x1="${f(sx(last.t))}" x2="${L + w}" y1="${f(ty)}" y2="${f(ty)}" class="now ${lastMove}"/><g class="tag ${lastMove}"><rect x="${L + w + 2}" y="${f(ty - 9)}" width="${R - 4}" height="18" rx="4"/><text x="${L + w + 2 + (R - 4) / 2}" y="${f(ty + 4)}" text-anchor="middle">${T.esc(Math.round(last.c).toLocaleString('ko-KR'))}</text></g>`;
    const data = T.esc(JSON.stringify({ width, pts: list.map((d, i) => [f(sx(d.t)), f(sy(d.c)), d.t, d.o, d.h, d.l, d.c, i ? list[i - 1].c : null]) }));
    return `<div class="sg-chart sg-stock" data-chart="stock" data-d="${data}">
      <svg viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="${T.esc(label)}">
        ${grid}${xLabels}${avgLine}${refLine}${marks}${tag}
        <line class="cross" x1="0" x2="0" y1="${TOP}" y2="${TOP + h}" visibility="hidden"/>
        <circle class="hov" r="4.5" cx="0" cy="0" visibility="hidden"/>
        <rect class="hit" x="${L}" y="0" width="${w + 4}" height="${height}" fill="transparent"/>
      </svg><div class="sg-tip" hidden></div></div>`;
  }

  /**
   * 가로 막대 (쇼핑몰별 가격, 별점 분포) — 값은 막대 끝에 바로 적음
   * @param {Array<{label, value, text?, mark?, tip?}>} rows
   */
  function hbars(rows, { fmt = 'won', label = '', max = null } = {}) {
    const list = (rows || []).filter((r) => Number.isFinite(r.value));
    if (!list.length) return '';
    const m = max || Math.max(...list.map((r) => r.value), 1);
    const f = FMT[fmt] || FMT.won;
    return `<div class="sg-chart sg-hbars" role="img" aria-label="${T.esc(label)}">${list.map((r) => {
      const text = r.text || f(r.value);
      return `<div class="sg-hbar${r.mark ? ' mark' : ''}" data-tip="${T.esc(r.tip || `${r.label}: ${text}`)}"><span class="l">${T.esc(r.label)}</span><span class="track"><i style="width:${Math.max(1.5, (r.value / m) * 100).toFixed(1)}%"></i></span><span class="v">${T.esc(text)}</span></div>`;
    }).join('')}<div class="sg-tip" hidden></div></div>`;
  }

  /**
   * 세로 막대 (월별 지출) + 기준선(예산). 숫자는 가장 최근 막대와 가장 큰 막대에만 적고, 나머지는 마우스를 올리면 보임
   * @param {Array<{label, value, tip?}>} rows
   */
  function columns(rows, { ref = null, fmt = 'won', axis = 'short', width = 520, height = 190, label = '' } = {}) {
    const list = rows || [];
    if (!list.length) return '';
    const L = 52;
    const R = 12;
    const TOP = 20;
    const B = 26;
    const w = width - L - R;
    const h = height - TOP - B;
    const hi = Math.max(...list.map((r) => r.value), ref ? ref.v : 0, 1) * 1.12;
    const sy = (v) => TOP + (1 - v / hi) * h;
    const slot = w / list.length;
    const bw = Math.min(46, slot * 0.62);
    const f = FMT[fmt] || FMT.won;
    const af = FMT[axis] || FMT.short;
    const maxIdx = list.reduce((bi, r, i) => (r.value > list[bi].value ? i : bi), 0);
    const bars = list.map((r, i) => {
      const x = L + slot * i + (slot - bw) / 2;
      const top = sy(r.value);
      const base = TOP + h;
      const hgt = Math.max(0, base - top);
      // 위쪽 모서리만 둥글게 (4px), 바닥은 기준선에 붙임
      const rr = Math.min(4, hgt / 2, bw / 2);
      const d = hgt > 0 ? `M${x},${base}V${top + rr}Q${x},${top} ${x + rr},${top}H${x + bw - rr}Q${x + bw},${top} ${x + bw},${top + rr}V${base}Z` : '';
      const show = i === list.length - 1 || i === maxIdx;
      return `<g data-tip="${T.esc(r.tip || `${r.label}: ${f(r.value)}`)}"><rect x="${(x - (slot - bw) / 2).toFixed(1)}" y="${TOP}" width="${slot.toFixed(1)}" height="${h + B}" fill="transparent"/>${d ? `<path d="${d}" class="b"/>` : ''}${show && r.value ? `<text x="${(x + bw / 2).toFixed(1)}" y="${(top - 5).toFixed(1)}" text-anchor="middle" class="v">${T.esc(af(r.value))}</text>` : ''}<text x="${(x + bw / 2).toFixed(1)}" y="${height - 8}" text-anchor="middle" class="a">${T.esc(r.label)}</text></g>`;
    }).join('');
    const refLine = ref ? `<line x1="${L}" x2="${L + w}" y1="${sy(ref.v).toFixed(1)}" y2="${sy(ref.v).toFixed(1)}" class="ref"/><text x="${L + w}" y="${(sy(ref.v) - 5).toFixed(1)}" text-anchor="end" class="a">${T.esc(ref.label)}</text>` : '';
    const axisLine = `<line x1="${L}" x2="${L + w}" y1="${TOP + h}" y2="${TOP + h}" class="g"/><text x="${L - 6}" y="${TOP + h + 3}" text-anchor="end" class="a">0</text>`;
    return `<div class="sg-chart" data-chart="columns"><svg viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="${T.esc(label)}">${axisLine}${bars}${refLine}</svg><div class="sg-tip" hidden></div></div>`;
  }

  /** 마우스를 올리면 값 보여 주기: 선 그래프는 가장 가까운 점에 세로선, 막대는 그 막대의 값 */
  function bind(root) {
    if (!root) return;
    root.querySelectorAll('.sg-chart').forEach((chart) => {
      if (chart.dataset.bound) return;
      chart.dataset.bound = '1';
      const tip = chart.querySelector('.sg-tip');
      const place = (html, px, py) => {
        tip.innerHTML = html;
        tip.hidden = false;
        const cw = chart.clientWidth;
        const tw = tip.offsetWidth;
        tip.style.left = `${Math.max(0, Math.min(cw - tw, px - tw / 2))}px`;
        tip.style.top = `${Math.max(0, py - tip.offsetHeight - 10)}px`;
      };
      const hide = () => {
        tip.hidden = true;
      };
      if (chart.dataset.chart === 'line') {
        const d = JSON.parse(chart.dataset.d);
        const svg = chart.querySelector('svg');
        const cross = svg.querySelector('.cross');
        const hov = svg.querySelector('.hov');
        const move = (e) => {
          const box = svg.getBoundingClientRect();
          const scale = box.width / d.width;
          const vx = (e.clientX - box.left) / scale;
          let best = d.pts[0];
          for (const p of d.pts) if (Math.abs(p[2] - vx) < Math.abs(best[2] - vx)) best = p;
          cross.setAttribute('x1', best[2]);
          cross.setAttribute('x2', best[2]);
          cross.setAttribute('visibility', 'visible');
          hov.setAttribute('cx', best[2]);
          hov.setAttribute('cy', best[3]);
          hov.setAttribute('visibility', 'visible');
          const xf = X_FMT[d.x] || X_FMT.date;
          place(`<b>${T.esc((FMT[d.fmt] || FMT.won)(best[1]))}</b><span>${T.esc(xf(best[0]))}</span>`, best[2] * scale, best[3] * scale);
        };
        const leave = () => {
          cross.setAttribute('visibility', 'hidden');
          hov.setAttribute('visibility', 'hidden');
          hide();
        };
        svg.addEventListener('mousemove', move);
        svg.addEventListener('mouseleave', leave);
        return;
      }
      if (chart.dataset.chart === 'stock') {
        const d = JSON.parse(chart.dataset.d);
        const svg = chart.querySelector('svg');
        const cross = svg.querySelector('.cross');
        const hov = svg.querySelector('.hov');
        const won = (v) => `${Math.round(v).toLocaleString('ko-KR')}원`;
        svg.addEventListener('mousemove', (e) => {
          const box = svg.getBoundingClientRect();
          const scale = box.width / d.width;
          const vx = (e.clientX - box.left) / scale;
          let best = d.pts[0];
          for (const p of d.pts) if (Math.abs(p[0] - vx) < Math.abs(best[0] - vx)) best = p;
          const [x, y, t, o, hi, lo, c, prevC] = best;
          cross.setAttribute('x1', x);
          cross.setAttribute('x2', x);
          cross.setAttribute('visibility', 'visible');
          hov.setAttribute('cx', x);
          hov.setAttribute('cy', y);
          hov.setAttribute('visibility', 'visible');
          const base = prevC ?? o;
          const diff = c - base;
          const chg = diff ? `<span class="${diff > 0 ? 'up' : 'down'}">${diff > 0 ? '▲' : '▼'} ${won(Math.abs(diff))} (${diff > 0 ? '+' : '-'}${Math.abs((diff / base) * 100).toFixed(1)}%)</span>` : '<span>변동 없음</span>';
          const range = hi !== lo ? `<span>그날 가장 쌀 때 ${won(lo)} · 비쌀 때 ${won(hi)}</span>` : '';
          place(`<span>${T.esc(dayLabel(t))}</span><b>${won(c)}</b>${chg}${range}`, x * scale, y * scale);
        });
        svg.addEventListener('mouseleave', () => {
          cross.setAttribute('visibility', 'hidden');
          hov.setAttribute('visibility', 'hidden');
          hide();
        });
        return;
      }
      chart.querySelectorAll('[data-tip]').forEach((el) => {
        el.addEventListener('mouseenter', () => {
          const cb = chart.getBoundingClientRect();
          const b = el.getBoundingClientRect();
          el.classList.add('on');
          place(T.esc(el.dataset.tip), b.left - cb.left + b.width / 2, b.top - cb.top);
        });
        el.addEventListener('mouseleave', () => {
          el.classList.remove('on');
          hide();
        });
      });
    });
  }

  /**
   * 가격 분포 띠: 비슷한 상품들의 가격을 점으로, 지금 상품은 큰 점(라벨 '지금'), 중간값은 눈금
   * @param {Array<{v, tip}>} items  @param {number} now 지금 상품 가격  @param {number|null} median
   */
  function strip({ items, now, median = null, width = 340, height = 62, label = '가격 분포' }) {
    const list = (items || []).filter((i) => Number.isFinite(i.v));
    if (list.length < 2 || !Number.isFinite(now)) return '';
    const L = 14;
    const R = 14;
    const y = 30;
    const vs = list.map((i) => i.v).concat(now);
    const lo = Math.min(...vs);
    const hi = Math.max(...vs);
    const sx = (v) => +(L + (hi === lo ? 0.5 : (v - lo) / (hi - lo)) * (width - L - R)).toFixed(1);
    const dots = list.map((i) => `<g data-tip="${T.esc(i.tip)}"><circle cx="${sx(i.v)}" cy="${y}" r="9" fill="transparent"/><circle cx="${sx(i.v)}" cy="${y}" r="4.5" class="m"/></g>`).join('');
    const med = median ? `<line x1="${sx(median)}" x2="${sx(median)}" y1="${y - 10}" y2="${y + 10}" class="med"/><text x="${sx(median)}" y="${y + 24}" text-anchor="middle" class="a">중간값 ${T.esc(T.shortWon(median))}</text>` : '';
    const ends = `<text x="${L}" y="${y + 24}" class="a">${T.esc(T.shortWon(lo))}</text><text x="${width - R}" y="${y + 24}" text-anchor="end" class="a">${T.esc(T.shortWon(hi))}</text>`;
    const me = `<g data-tip="지금 상품: ${T.esc(T.won(now))}"><circle cx="${sx(now)}" cy="${y}" r="7" class="me"/><text x="${sx(now)}" y="${y - 12}" text-anchor="middle" class="v">지금</text></g>`;
    return `<div class="sg-chart sg-strip" data-chart="strip"><svg viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="${T.esc(label)}"><line x1="${L}" x2="${width - R}" y1="${y}" y2="${y}" class="g"/>${med}${dots}${me}${ends}</svg><div class="sg-tip" hidden></div></div>`;
  }

  /**
   * 가격 범위 막대: 이 상품에 기록된 최저~최고 사이에서 지금 가격의 위치 (+ 노려볼 가격 눈금)
   *  라벨이 겹치면 양 끝 라벨을 빼고 눈금 라벨을 남김 (최저·최고는 위 통계 칸에도 있음)
   */
  function range({ lo, hi, now, target = null, width = 340, height = 58, label = '가격 범위' }) {
    if (!(hi > lo) || !Number.isFinite(now)) return '';
    const L = 14;
    const R = 14;
    const y = 28;
    const v0 = Math.min(lo, now);
    const v1 = Math.max(hi, now);
    const sx = (v) => +(L + ((v - v0) / (v1 - v0)) * (width - L - R)).toFixed(1);
    const hasT = target && target > v0 && target < v1 && Math.abs(sx(target) - sx(now)) > 14;
    const tgt = hasT ? `<g data-tip="노려볼 가격 (기록 중 낮은 쪽): ${T.esc(T.won(target))}"><circle cx="${sx(target)}" cy="${y}" r="9" fill="transparent"/><line x1="${sx(target)}" x2="${sx(target)}" y1="${y - 8}" y2="${y + 8}" class="med"/><text x="${sx(target)}" y="${y + 22}" text-anchor="middle" class="a">노려볼 ${T.esc(T.shortWon(target))}</text></g>` : '';
    const far = (x) => !hasT || Math.abs(x - sx(target)) > 72;
    const ends = `${far(L) ? `<text x="${L}" y="${y + 22}" class="a">최저 ${T.esc(T.shortWon(lo))}</text>` : ''}${far(width - R) ? `<text x="${width - R}" y="${y + 22}" text-anchor="end" class="a">최고 ${T.esc(T.shortWon(hi))}</text>` : ''}`;
    const me = `<g data-tip="지금: ${T.esc(T.won(now))}"><circle cx="${sx(now)}" cy="${y}" r="7" class="me"/><text x="${sx(now)}" y="${y - 12}" text-anchor="middle" class="v">지금</text></g>`;
    return `<div class="sg-chart sg-strip sg-range" data-chart="range"><svg viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="${T.esc(`${label}: 최저 ${T.won(lo)}, 최고 ${T.won(hi)}, 지금 ${T.won(now)}`)}"><line x1="${L}" x2="${width - R}" y1="${y}" y2="${y}" class="g"/><line x1="${sx(lo)}" x2="${sx(hi)}" y1="${y}" y2="${y}" class="rng"/>${tgt}${me}${ends}</svg><div class="sg-tip" hidden></div></div>`;
  }

  return { line, stock, strip, range, hbars, columns, bind, FMT, dayLabel };
})();
