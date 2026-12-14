// 검색창 아래 추천 검색어 (설계도 2부 '탐색 유도형 추천 검색어')
// 실제 쇼핑몰은 자체 자동완성 목록이 검색창 아래를 쓰므로 가리지 않도록 검색 결과 화면의 패널로 보여 주고,
// 이 드롭다운은 자동완성이 없는 시연용 쇼핑몰에서만 쓴다.
globalThis.SGNudge = (() => {
  const T = globalThis.SGText;
  const K = globalThis.SGKB;
  const M = globalThis.SGMarket;
  const U = globalThis.SGUI;
  const I = (name, o) => globalThis.SGIcons.svg(name, o);

  function attach(site) {
    if (!site.researchInSite) return;
    for (const input of site.searchInputs()) {
      if (input.dataset.sgNudge) continue;
      input.dataset.sgNudge = '1';
      const anchor = input.closest('form') || input;
      let box = null;
      let timer = null;
      const place = () => {
        if (!box) return;
        const r = anchor.getBoundingClientRect();
        Object.assign(box.style, { top: `${r.bottom + 6}px`, left: `${r.left}px`, width: `${r.width}px` });
      };
      const hide = () => {
        U.unmount('nudge');
        box = null;
      };
      const show = async () => {
        const q = input.value.trim();
        const chips = q.length >= 2 ? M.researchChips({ query: q, cls: K.classify({ name: q }), site: site.id }).filter((c) => c.kind !== 'price') : [];
        if (!chips.length) return hide();
        const { el } = await U.mount('nudge');
        box = U.html(`<div class="sg-nudge" role="listbox" aria-label="소비가드 추천 검색어">
          <p class="sg-nudge-title">${I('brand', { size: 16 })}사기 전에 이것도 검색해 보세요</p>
          <div class="sg-chips">${chips.map((c) => `<button type="button" class="sg-chip" data-q="${T.esc(c.query)}">${T.esc(c.label)}</button>`).join('')}</div></div>`);
        box.addEventListener('mousedown', (e) => e.preventDefault());
        box.addEventListener('click', (e) => {
          const chip = e.target.closest('.sg-chip');
          if (chip) location.href = `/search.html?q=${encodeURIComponent(chip.dataset.q)}&sg=verify`;
        });
        el.append(box);
        place();
      };
      input.addEventListener('input', () => {
        clearTimeout(timer);
        timer = setTimeout(show, 250);
      });
      input.addEventListener('focus', () => {
        if (input.value.trim().length >= 2) show();
      });
      input.addEventListener('blur', () => setTimeout(hide, 150));
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') hide();
      });
      window.addEventListener('scroll', place, { passive: true });
      window.addEventListener('resize', place);
    }
  }

  return { attach };
})();
