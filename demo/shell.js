'use strict';
{
  const $ = s => document.querySelector(s), toast = m => { const t = $('#toast'); t.textContent = m; t.classList.add('on'); setTimeout(() => t.classList.remove('on'), 2400); };
  document.querySelectorAll('[data-l]').forEach(b => b.addEventListener('click', () => { document.querySelectorAll('[data-l]').forEach(x => x.classList.toggle('on', x === b)); $('#left').src = b.dataset.l; }));
  document.querySelectorAll('[data-r]').forEach(b => b.addEventListener('click', () => { document.querySelectorAll('[data-r]').forEach(x => x.classList.toggle('on', x === b)); $('#right').src = b.dataset.r; }));
  $('#fill').addEventListener('click', async () => { try { await navigator.clipboard.writeText('Demo-Password-2026'); toast('Password copied'); } catch { toast('Demo-Password-2026'); } });
  $('#reset').addEventListener('click', () => {
    try { localStorage.removeItem('ihq.demo.v1'); localStorage.removeItem('ihq.me'); } catch {}
    $('#left').src = $('#left').src; $('#right').src = $('#right').src; toast('Demo data reset');
  });
}
