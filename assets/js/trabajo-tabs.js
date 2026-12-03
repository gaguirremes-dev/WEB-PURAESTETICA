/* Tabs de "Nuestro trabajo" (sin handlers inline, compatible con CSP). */
(function () {
  'use strict';
  var tabs = document.querySelectorAll('.trabajo-tab[data-panel]');
  if (!tabs.length) return;

  function activate(btn) {
    var panel = document.getElementById(btn.getAttribute('data-panel'));
    if (!panel) return;
    document.querySelectorAll('.trabajo-tab').forEach(function (t) {
      t.classList.remove('active');
      t.setAttribute('aria-selected', 'false');
    });
    document.querySelectorAll('.trabajo-panel').forEach(function (p) {
      p.classList.remove('active');
    });
    btn.classList.add('active');
    btn.setAttribute('aria-selected', 'true');
    panel.classList.add('active');
  }

  tabs.forEach(function (btn) {
    btn.addEventListener('click', function () { activate(btn); });
  });
})();
