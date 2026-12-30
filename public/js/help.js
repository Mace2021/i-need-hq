'use strict';
// Tabs for the guide: #user / #host (and any #u-… / #h-… anchor) pick the right section.
(() => {
  const tabs = { user: document.getElementById('tab-user'), host: document.getElementById('tab-host') };
  const show = (k, push) => {
    for (const [name, b] of Object.entries(tabs)) { const on = name === k; b.setAttribute('aria-selected', on); b.tabIndex = on ? 0 : -1; document.getElementById(name).hidden = !on; }
    if (push) history.replaceState(null, '', '#' + k);
  };
  const fromHash = () => { const h = location.hash.slice(1); const k = h === 'host' || h.startsWith('h-') ? 'host' : 'user'; show(k); if (h && h !== k) document.getElementById(h)?.scrollIntoView(); };
  tabs.user.addEventListener('click', () => show('user', true));
  tabs.host.addEventListener('click', () => show('host', true));
  document.querySelector('.gtabs').addEventListener('keydown', e => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { const k = tabs.user.getAttribute('aria-selected') === 'true' ? 'host' : 'user'; show(k, true); tabs[k].focus(); } });
  addEventListener('hashchange', fromHash); fromHash();
})();
// Tutorial videos: nothing loads from Loom until someone presses play.
document.querySelectorAll('.vid[data-loom]').forEach(box => box.querySelector('.vidplay').addEventListener('click', () => {
  const id = box.dataset.loom; if (!/^[a-f0-9]{32}$/.test(id)) return;
  const f = document.createElement('iframe');
  f.src = `https://www.loom.com/embed/${id}?autoplay=1&hide_owner=true&hide_share=true&hide_title=true`;
  f.title = box.dataset.title || 'Tutorial video'; f.allow = 'autoplay; fullscreen; picture-in-picture'; f.allowFullscreen = true; f.loading = 'lazy';
  f.referrerPolicy = 'strict-origin-when-cross-origin';
  box.replaceChildren(f); f.focus();
}));
// Full walkthrough: chapter buttons jump the video; the current chapter is highlighted while it plays.
(() => {
  const v = document.getElementById('walkV'); if (!v) return;
  const btns = [...document.querySelectorAll('.chapters button[data-t]')];
  btns.forEach(b => b.addEventListener('click', () => { v.currentTime = +b.dataset.t; v.play().catch(() => {}); v.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }));
  v.addEventListener('timeupdate', () => {
    let cur = null; for (const b of btns) if (v.currentTime + 0.5 >= +b.dataset.t) cur = b;
    btns.forEach(b => b.classList.toggle('on', b === cur)); if (cur) cur.setAttribute('aria-current', 'true');
    btns.forEach(b => { if (b !== cur) b.removeAttribute('aria-current'); });
  });
})();
