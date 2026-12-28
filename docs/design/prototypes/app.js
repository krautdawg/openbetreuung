// Prototype behaviour only: theme switch and the one import question.
document.querySelector('[data-theme-toggle]')?.addEventListener('click', () => {
  const r = document.documentElement, dark = getComputedStyle(r).colorScheme === 'dark' || (r.dataset.theme !== 'light' && r.dataset.theme !== 'dark' && matchMedia('(prefers-color-scheme: dark)').matches);
  r.dataset.theme = dark ? 'light' : 'dark';
});
const $ = (s) => document.querySelector(s);
$('[data-accept]')?.addEventListener('click', () => {
  const row = $('#late');
  row.hidden = false; row.classList.add('is-new');
  $('#ask').remove();
  $('.live').textContent = 'Eingetragen. Der November stimmt mit dem Kontoauszug überein.';
  $('.sumbar').dataset.state = 'geprueft';
  $('#s-aus').textContent = $('#s-aus').dataset.after;
  const calc = $('#s-calc'); calc.dataset.state = 'geprueft'; calc.classList.add('draw');
  calc.textContent = calc.closest('div').nextElementSibling.querySelector('dd').textContent;
  $('#s-word').replaceChildren($('#s-ok').content.cloneNode(true));
  $('#l').setAttribute('tabindex', '-1'); $('#l').focus({ preventScroll: true });
});
$('[data-reject]')?.addEventListener('click', () => {
  $('.live').textContent = 'Nicht eingetragen. Die Differenz bleibt offen, bis Du sie klärst.';
});
