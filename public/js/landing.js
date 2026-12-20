'use strict';
{
  let started = false;
  const form = $('#signup');
  form.addEventListener('focusin', () => { if (!started) { started = true; Pow.start('signup'); } });
  form.addEventListener('submit', async e => {
    e.preventDefault(); $('#sErr').textContent = '';
    const body = { orgName: $('#sOrg').value.trim(), name: $('#sName').value.trim(), email: $('#sEmail').value.trim(), password: $('#sPw').value, website: $('#sHp').value };
    if (body.orgName.length < 2 || body.name.length < 2) return ($('#sErr').textContent = 'Enter your organization and your name.');
    if (!emailOk(body.email)) return ($('#sErr').textContent = 'Enter a valid email.');
    if (body.password.length < 12) return ($('#sErr').textContent = 'Use at least 12 characters for your password.');
    const btn = $('#sGo'); btn.disabled = true; btn.textContent = 'Creating…';
    try {
      if (!started) { started = true; Pow.start('signup'); }
      await api('auth/signup', { method: 'POST', body: { ...body, ...(await Pow.get()) } });
      $$('#signup .in, #signup label, #sGo, #signup .stepsub, #signup .small').forEach(el => el.hidden = true);
      $('#sDone').hidden = false;
    } catch (err) { $('#sErr').textContent = err.message; started = true; Pow.start('signup'); }
    finally { btn.disabled = false; btn.textContent = 'Create account'; }
  });
}
