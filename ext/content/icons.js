// 소비가드 아이콘 (v9): 이모지 대신 쓰는 선 아이콘 — 24×24, 선 두께 1.8, 색은 글자색(currentColor)을 따름
//  화면의 글과 같은 색·크기로 맞춰지고, 운영체제마다 모양이 달라지는 이모지와 달리 어디서나 똑같이 보임
globalThis.SGIcons = (() => {
  const S = 'fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"';
  const P = {
    // 소비가드 표시: 방패 안의 '잠깐 멈춤' 두 줄 (결제 전에 한 번 멈춰 생각하게)
    brand: '<path d="M12 2.6 4.4 5.5v6c0 4.7 3.2 8.6 7.6 9.9 4.4-1.3 7.6-5.2 7.6-9.9v-6Z" fill="currentColor"/><rect x="9" y="8.4" width="2.1" height="6.8" rx="1.05" fill="#fff"/><rect x="12.9" y="8.4" width="2.1" height="6.8" rx="1.05" fill="#fff"/>',
    sparkle: `<path ${S} d="M11 3.5 12.7 8l4.5 1.7-4.5 1.7L11 15.9l-1.7-4.5L4.8 9.7 9.3 8Z"/><path ${S} d="M18 14.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8Z"/>`,
    'chevron-right': `<path ${S} d="m9.5 5.5 6.5 6.5-6.5 6.5"/>`,
    'chevron-left': `<path ${S} d="M14.5 5.5 8 12l6.5 6.5"/>`,
    'chevron-down': `<path ${S} d="m5.5 9.5 6.5 6.5 6.5-6.5"/>`,
    x: `<path ${S} d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>`,
    more: '<circle cx="5.5" cy="12" r="1.6" fill="currentColor"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><circle cx="18.5" cy="12" r="1.6" fill="currentColor"/>',
    info: `<circle ${S} cx="12" cy="12" r="8.8"/><path ${S} d="M12 11v5.2"/><circle cx="12" cy="7.9" r="1.1" fill="currentColor"/>`,
    alert: `<path ${S} d="M10.4 4.3 2.9 17.6a1.8 1.8 0 0 0 1.6 2.7h15a1.8 1.8 0 0 0 1.6-2.7L13.6 4.3a1.8 1.8 0 0 0-3.2 0Z"/><path ${S} d="M12 9.5v4.2"/><circle cx="12" cy="16.9" r="1.1" fill="currentColor"/>`,
    check: `<path ${S} d="m5 12.6 4.4 4.4L19 7.4"/>`,
    'check-circle': `<circle ${S} cx="12" cy="12" r="8.8"/><path ${S} d="m8.2 12.3 2.6 2.6 5-5.2"/>`,
    star: '<path d="m12 3.4 2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.8l-5.2 2.8 1-5.9-4.3-4.1 5.9-.8Z" fill="currentColor"/>',
    tag: `<path ${S} d="M3.6 12.3V4.6a1 1 0 0 1 1-1h7.7l8.2 8.2a1.4 1.4 0 0 1 0 2l-6.4 6.4a1.4 1.4 0 0 1-2 0Z"/><circle cx="8.2" cy="8.2" r="1.3" fill="currentColor"/>`,
    'trend-down': `<path ${S} d="m3 7.5 6 6 4-4 7.5 7.5"/><path ${S} d="M20.5 11v6h-6"/>`,
    'trend-up': `<path ${S} d="m3 16.5 6-6 4 4 7.5-7.5"/><path ${S} d="M20.5 13V7h-6"/>`,
    cycle: `<path ${S} d="M19.5 10.5A7.8 7.8 0 0 0 5.6 7.3L4.2 9"/><path ${S} d="M4.2 4.6V9h4.4"/><path ${S} d="M4.5 13.5a7.8 7.8 0 0 0 13.9 3.2l1.4-1.7"/><path ${S} d="M19.8 19.4V15h-4.4"/>`,
    clock: `<circle ${S} cx="12" cy="12" r="8.8"/><path ${S} d="M12 7.2V12l3.2 2"/>`,
    box: `<path ${S} d="M3.8 7.6 12 3.4l8.2 4.2v8.8L12 20.6l-8.2-4.2Z"/><path ${S} d="M3.8 7.6 12 11.8l8.2-4.2M12 11.8v8.8"/>`,
    flame: `<path ${S} d="M12 3.2c.6 3.3 4.9 5.2 4.9 9.9a4.9 4.9 0 0 1-9.8 0c0-2 1-3.4 2.2-4.4.3 1.6 1.1 2.5 2.2 2.8-.9-2.6-.6-5.4.5-8.3Z"/>`,
    bolt: `<path ${S} d="M13.2 3 5.4 13.4h6.1L10.6 21l8-10.5h-6.2Z"/>`,
    image: `<rect ${S} x="3.5" y="4.5" width="17" height="15" rx="2.2"/><circle ${S} cx="9" cy="10" r="1.7"/><path ${S} d="m20.5 15.6-4.6-4.6-8.7 8.5"/>`,
    search: `<circle ${S} cx="11" cy="11" r="6.6"/><path ${S} d="m16 16 4.6 4.6"/>`,
    chat: `<path ${S} d="M5.4 4.8h13.2a1.6 1.6 0 0 1 1.6 1.6v8.8a1.6 1.6 0 0 1-1.6 1.6H10l-4.6 3.7V16.8h0a1.6 1.6 0 0 1-1.6-1.6V6.4a1.6 1.6 0 0 1 1.6-1.6Z"/>`,
    external: `<path ${S} d="M14 4h6v6M20 4l-8.5 8.5"/><path ${S} d="M18 13.5v5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6h5"/>`,
    sliders: `<path ${S} d="M4 7h9.5M18.5 7H20M4 17h3.5M12.5 17H20"/><circle ${S} cx="16" cy="7" r="2.3"/><circle ${S} cx="10" cy="17" r="2.3"/>`,
    user: `<circle ${S} cx="12" cy="8.4" r="3.6"/><path ${S} d="M4.8 20c1.2-3.6 4-5.2 7.2-5.2s6 1.6 7.2 5.2"/>`,
    lock: `<rect ${S} x="5" y="10.5" width="14" height="9.8" rx="2.2"/><path ${S} d="M8.2 10.5V8a3.8 3.8 0 0 1 7.6 0v2.5"/>`,
    wallet: `<path ${S} d="M17.5 7.5V5.8a1.3 1.3 0 0 0-1.3-1.3H5.6A1.6 1.6 0 0 0 4 6.1v11.4a2 2 0 0 0 2 2h12.4a1.6 1.6 0 0 0 1.6-1.6V9.1a1.6 1.6 0 0 0-1.6-1.6H5.6A1.6 1.6 0 0 1 4 5.9"/><circle cx="16.3" cy="13.6" r="1.2" fill="currentColor"/>`,
    chart: `<path ${S} d="M4 20h16"/><path ${S} d="M7 16.5v-5M12 16.5v-10M17 16.5v-7"/>`,
    columns: `<rect ${S} x="3.5" y="4.5" width="17" height="15" rx="2.2"/><path ${S} d="M12 4.5v15M3.5 9.5h17"/>`,
    truck: `<path ${S} d="M3 6.5h11v9.5H3Z"/><path ${S} d="M14 9.5h3.8l3.2 3.3V16H14"/><circle ${S} cx="7" cy="17.6" r="1.8"/><circle ${S} cx="17.2" cy="17.6" r="1.8"/>`,
    pause: '<rect x="7" y="5" width="3.4" height="14" rx="1.2" fill="currentColor"/><rect x="13.6" y="5" width="3.4" height="14" rx="1.2" fill="currentColor"/>',
    eye: `<path ${S} d="M2.6 12S6.1 5.6 12 5.6 21.4 12 21.4 12 17.9 18.4 12 18.4 2.6 12 2.6 12Z"/><circle ${S} cx="12" cy="12" r="2.8"/>`,
    doc: `<path ${S} d="M6.5 3.5h7.8l4.2 4.2V19a1.5 1.5 0 0 1-1.5 1.5h-10.5A1.5 1.5 0 0 1 5 19V5a1.5 1.5 0 0 1 1.5-1.5Z"/><path ${S} d="M14 3.7V8h4.3M8.5 12.5h7M8.5 16h5"/>`,
    arrow: `<path ${S} d="M5 12h13.5M13 6.5l5.5 5.5-5.5 5.5"/>`,
    calendar: `<rect ${S} x="4" y="5.5" width="16" height="14.5" rx="2.2"/><path ${S} d="M4 10h16M8.5 3.5v4M15.5 3.5v4"/>`,
    mail: `<rect ${S} x="3.5" y="5.5" width="17" height="13" rx="2.2"/><path ${S} d="m4.2 7.3 7.8 5.9 7.8-5.9"/>`,
    key: `<circle ${S} cx="8" cy="15.5" r="3.6"/><path ${S} d="m10.6 13 8.7-8.7M16.2 7.4l2.6 2.6"/>`,
    shield: `<path ${S} d="M12 3 5 5.7v5.7c0 4.3 2.9 7.9 7 9.1 4.1-1.2 7-4.8 7-9.1V5.7Z"/><path ${S} d="m8.8 12.1 2.3 2.3 4.3-4.6"/>`,
    gift: `<rect ${S} x="4" y="8.5" width="16" height="11.5" rx="1.6"/><path ${S} d="M3.5 8.5h17v3.5h-17ZM12 8.5V20M12 8.5c-1-3.2-5.3-4.2-5.3-1.6 0 1.2 1.6 1.6 5.3 1.6Zm0 0c1-3.2 5.3-4.2 5.3-1.6 0 1.2-1.6 1.6-5.3 1.6Z"/>`,
    dot: '<circle cx="12" cy="12" r="4" fill="currentColor"/>',
    minus: `<path ${S} d="M6 12h12"/>`,
    plus: `<path ${S} d="M12 6v12M6 12h12"/>`,
    smile: `<circle ${S} cx="12" cy="12" r="8.8"/><path ${S} d="M8.6 14.2a4.4 4.4 0 0 0 6.8 0"/><circle cx="9.2" cy="10" r="1.1" fill="currentColor"/><circle cx="14.8" cy="10" r="1.1" fill="currentColor"/>`,
    meh: `<circle ${S} cx="12" cy="12" r="8.8"/><path ${S} d="M8.8 14.8h6.4"/><circle cx="9.2" cy="10" r="1.1" fill="currentColor"/><circle cx="14.8" cy="10" r="1.1" fill="currentColor"/>`,
    frown: `<circle ${S} cx="12" cy="12" r="8.8"/><path ${S} d="M8.6 15.6a4.4 4.4 0 0 1 6.8 0"/><circle cx="9.2" cy="10" r="1.1" fill="currentColor"/><circle cx="14.8" cy="10" r="1.1" fill="currentColor"/>`,
    pin: `<path ${S} d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11Z"/><circle ${S} cx="12" cy="10" r="2.3"/>`,
  };

  /**
   * @param {string} name 아이콘 이름
   * @param {{size?: number, label?: string, cls?: string}} o label이 있으면 화면 읽기 프로그램이 읽는 그림, 없으면 꾸밈
   */
  function svg(name, { size = 16, label = '', cls = '' } = {}) {
    const body = P[name] || P.dot;
    const a11y = label ? `role="img" aria-label="${String(label).replace(/"/g, '&quot;')}"` : 'aria-hidden="true" focusable="false"';
    return `<svg class="sg-ic${cls ? ` ${cls}` : ''}" width="${size}" height="${size}" viewBox="0 0 24 24" ${a11y}>${body}</svg>`;
  }

  return { svg, names: Object.keys(P) };
})();
