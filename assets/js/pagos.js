/* ============================================================
   PAGOS — Pura Estética
   Flujo guiado: elegir opción → pagar en Mercado Pago →
   enviar comprobante por WhatsApp.
   Script clásico, sin dependencias. Datos en pagos-data.js.
   Nunca se usa innerHTML: todo se construye con la API del DOM.
   ============================================================ */
(function () {
  'use strict';

  var PAY_URL_RE = /^https:\/\/mpago\.la\/[A-Za-z0-9]{5,12}$/;
  var WHATSAPP_RE = /^52\d{10}$/;

  /* Validación estricta de los datos. Si CUALQUIER servicio u opción falla,
     el flujo completo se desactiva (no se añade "pago-ready" y los botones
     quedan ocultos). No se registra nada en consola. */
  function isValidData(d) {
    try {
      if (!d || typeof d !== 'object') return false;
      if (typeof d.whatsapp !== 'string' || !WHATSAPP_RE.test(d.whatsapp)) return false;
      if (!d.servicios || typeof d.servicios !== 'object') return false;
      var slugs = Object.keys(d.servicios);
      if (!slugs.length) return false;
      return slugs.every(function (slug) {
        var s = d.servicios[slug];
        if (!s || typeof s.nombre !== 'string' || !s.nombre) return false;
        if (!Array.isArray(s.opciones) || !s.opciones.length) return false;
        return s.opciones.every(function (o) {
          return !!o && typeof o.id === 'string' && !!o.id &&
            typeof o.label === 'string' && !!o.label &&
            typeof o.precio === 'number' && isFinite(o.precio) && o.precio > 0 &&
            typeof o.url === 'string' && PAY_URL_RE.test(o.url);
        });
      });
    } catch (e) {
      return false;
    }
  }

  var DATA = window.PURA_PAGOS;
  if (!isValidData(DATA)) return;
  /* Copia congelada: ya validada, no se puede alterar después desde window.PURA_PAGOS. */
  DATA = (function deepFreeze(o) {
    Object.keys(o).forEach(function (k) {
      if (o[k] && typeof o[k] === 'object') deepFreeze(o[k]);
    });
    return Object.freeze(o);
  })(JSON.parse(JSON.stringify(DATA)));

  var STORAGE_KEY = 'pura_pedido';
  var MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
  var STEP_LABELS = ['Elige', 'Paga', 'Comprobante'];

  var dialog = null;
  var refs = {};
  var state = { slug: null, optionId: null, step: 1, done: false };
  var lastFocus = null;
  var banner = null;
  var form = { nombre: '', fecha: '', comentario: '' };

  /* ── Utilidades ───────────────────────────────────────── */
  function has(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
  }

  function el(tag, props, children) {
    var node = document.createElement(tag);
    if (props) {
      Object.keys(props).forEach(function (k) {
        var v = props[k];
        if (v === null || v === undefined || v === false) return;
        if (k === 'class') node.className = v;
        else if (k === 'text') node.textContent = v;
        else node.setAttribute(k, v === true ? '' : v);
      });
    }
    (children || []).forEach(function (c) {
      if (c) node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    });
    return node;
  }

  function money(n) {
    return '$' + String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',') + ' ' + (DATA.currency || 'MXN');
  }

  function getService(slug) {
    return typeof slug === 'string' && has(DATA.servicios, slug) ? DATA.servicios[slug] : null;
  }

  function getOption(service, id) {
    if (!service || typeof id !== 'string') return null;
    for (var i = 0; i < service.opciones.length; i++) {
      if (service.opciones[i].id === id) return service.opciones[i];
    }
    return null;
  }

  function isPayUrl(url) {
    return typeof url === 'string' && PAY_URL_RE.test(url);
  }

  /* Recorta por caracteres completos (no por unidades UTF-16) para no partir un emoji
     y dejar un surrogate suelto, que haría fallar encodeURIComponent. */
  function clip(text, max) {
    var chars = Array.from(text);
    return chars.length > max ? chars.slice(0, max).join('') : text;
  }

  function cleanText(value, max) {
    return clip(String(value || '')
      .replace(/[\u0000-\u001f\u007f]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim(), max);
  }

  function cleanMultiline(value, max) {
    return clip(String(value || '')
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
      .replace(/\r\n?/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim(), max);
  }

  /* ── Almacenamiento (puede estar bloqueado) ───────────── */
  function savePedido() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ slug: state.slug, optionId: state.optionId, ts: Date.now() }));
    } catch (e) { /* almacenamiento bloqueado */ }
  }

  function clearPedido() {
    try { localStorage.removeItem(STORAGE_KEY); } catch (e) { /* ignorar */ }
  }

  function readPedido() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      var p = JSON.parse(raw);
      if (!p || typeof p.ts !== 'number') return null;
      var service = getService(p.slug);
      if (!service || !getOption(service, p.optionId)) { clearPedido(); return null; }
      if (Date.now() - p.ts > MAX_AGE_MS || p.ts > Date.now() + 60000) { clearPedido(); return null; }
      return p;
    } catch (e) {
      return null;
    }
  }

  /* ── Mensaje de WhatsApp ──────────────────────────────── */
  function buildMessage() {
    var service = getService(state.slug);
    var option = getOption(service, state.optionId);
    var lines = [
      'Hola, ya realicé mi pago en Mercado Pago.',
      '',
      'Tratamiento: ' + service.nombre,
      'Opción: ' + option.label,
      'Monto pagado: ' + money(option.precio),
      'Nombre: ' + (cleanText(form.nombre, 80) || '(escribe tu nombre)')
    ];
    var fecha = cleanText(form.fecha, 80);
    var comentario = cleanMultiline(form.comentario, 300);
    if (fecha) lines.push('Fecha u horario preferido: ' + fecha);
    if (comentario) lines.push('Comentarios: ' + comentario);
    lines.push('', 'Adjunto mi comprobante de pago a continuación.');
    return lines.join('\n');
  }

  function buildWhatsappUrl() {
    return 'https://wa.me/' + encodeURIComponent(DATA.whatsapp) + '?text=' + encodeURIComponent(buildMessage());
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText && window.isSecureContext) {
      return navigator.clipboard.writeText(text);
    }
    return new Promise(function (resolve, reject) {
      var ta = el('textarea', { 'aria-hidden': 'true', tabindex: '-1', class: 'pago-offscreen' });
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      document.body.removeChild(ta);
      ok ? resolve() : reject(new Error('copy failed'));
    });
  }

  /* ── Tarjetas de la página (precio y nota) ────────────── */
  function priceLine(service) {
    if (service.precioTexto) return service.precioTexto;
    var prices = service.opciones.map(function (o) { return o.precio; });
    var min = Math.min.apply(null, prices);
    var max = Math.max.apply(null, prices);
    return (min !== max ? 'Desde ' : '') + money(min);
  }

  function fillCards() {
    document.querySelectorAll('[data-pago-precio]').forEach(function (node) {
      var s = getService(node.getAttribute('data-pago-precio'));
      if (s) node.textContent = priceLine(s);
    });
    document.querySelectorAll('[data-pago-nota]').forEach(function (node) {
      var s = getService(node.getAttribute('data-pago-nota'));
      if (s) node.textContent = s.nota;
    });
  }

  /* ── Modal: estructura ────────────────────────────────── */
  function buildDialog() {
    if (dialog) return;

    refs.title = el('h2', { class: 'pago-title', id: 'pago-title', tabindex: '-1' });
    refs.close = el('button', { type: 'button', class: 'pago-close', 'aria-label': 'Cerrar' }, [
      closeIcon()
    ]);
    refs.steps = el('ol', { class: 'pago-steps', 'aria-label': 'Progreso de tu compra' });
    STEP_LABELS.forEach(function (label, i) {
      refs.steps.appendChild(el('li', { class: 'pago-step' }, [
        el('span', { class: 'pago-step-num', 'aria-hidden': 'true', text: String(i + 1) }),
        el('span', { class: 'pago-step-label', text: label })
      ]));
    });

    refs.scroll = el('div', { class: 'pago-scroll' });
    refs.footer = el('div', { class: 'pago-footer' });
    refs.status = el('p', { class: 'pago-offscreen', role: 'status', 'aria-live': 'polite' });

    var head = el('header', { class: 'pago-head' }, [
      el('div', { class: 'pago-head-row' }, [refs.title, refs.close]),
      refs.steps
    ]);

    dialog = el('dialog', { class: 'pago-dialog', 'aria-labelledby': 'pago-title' }, [
      head, refs.scroll, refs.footer, refs.status
    ]);
    document.body.appendChild(dialog);

    refs.close.addEventListener('click', function () { closeDialog(); });

    // Cerrar al hacer clic en el fondo (backdrop)
    var downOnBackdrop = false;
    dialog.addEventListener('mousedown', function (e) { downOnBackdrop = e.target === dialog; });
    dialog.addEventListener('click', function (e) {
      if (e.target === dialog && downOnBackdrop) closeDialog();
    });

    dialog.addEventListener('close', onDialogClosed);
  }

  function closeIcon() {
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '20');
    svg.setAttribute('height', '20');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.8');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('aria-hidden', 'true');
    [['18', '6', '6', '18'], ['6', '6', '18', '18']].forEach(function (c) {
      var l = document.createElementNS(ns, 'line');
      l.setAttribute('x1', c[0]); l.setAttribute('y1', c[1]);
      l.setAttribute('x2', c[2]); l.setAttribute('y2', c[3]);
      svg.appendChild(l);
    });
    return svg;
  }

  function lockScroll() {
    var root = document.documentElement;
    var sbw = window.innerWidth - root.clientWidth;
    root.classList.add('pago-lock');
    if (sbw > 0) root.style.paddingRight = sbw + 'px';
  }

  function unlockScroll() {
    var root = document.documentElement;
    root.classList.remove('pago-lock');
    root.style.paddingRight = '';
  }

  function openDialog() {
    buildDialog();
    if (dialog.hasAttribute('open')) return;
    lastFocus = document.activeElement;
    lockScroll();
    try {
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
    } catch (e) {
      unlockScroll(); /* si no se pudo abrir, no dejar la página bloqueada */
    }
  }

  function closeDialog() {
    /* hasAttribute('open') funciona también donde <dialog> no está soportado (iOS < 15.4) */
    if (!dialog || !dialog.hasAttribute('open')) return;
    if (typeof dialog.close === 'function') dialog.close();
    else { dialog.removeAttribute('open'); onDialogClosed(); }
  }

  function onDialogClosed() {
    unlockScroll();
    var target = lastFocus;
    lastFocus = null;
    if (target && typeof target.focus === 'function' && document.contains(target)) {
      try { target.focus({ preventScroll: true }); } catch (e) { /* ignorar */ }
    }
    refreshBanner();
  }

  /* ── Modal: render por paso ───────────────────────────── */
  function updateProgress() {
    var items = refs.steps.children;
    for (var i = 0; i < items.length; i++) {
      var n = i + 1;
      var done = state.done || n < state.step;
      items[i].className = 'pago-step' + (n === state.step && !state.done ? ' is-current' : '') + (done ? ' is-done' : '');
      if (n === state.step && !state.done) items[i].setAttribute('aria-current', 'step');
      else items[i].removeAttribute('aria-current');
    }
  }

  function goToStep(step, opts) {
    state.step = step;
    state.done = false;
    updateProgress();
    refs.scroll.textContent = '';
    refs.footer.textContent = '';
    refs.scroll.scrollTop = 0;
    if (step === 1) renderStep1();
    else if (step === 2) renderStep2();
    else renderStep3();
    if (!opts || !opts.keepFocus) refs.title.focus({ preventScroll: true });
  }

  function btn(label, cls, onClick, extra) {
    var props = { type: 'button', class: 'btn ' + cls, text: label };
    if (extra) Object.keys(extra).forEach(function (k) { props[k] = extra[k]; });
    var b = el('button', props);
    if (onClick) b.addEventListener('click', onClick);
    return b;
  }

  function noticeBlock(service) {
    var nodes = [el('p', { class: 'pago-notice', text: service.nota })];
    if (service.aviso) nodes.push(el('p', { class: 'pago-notice pago-notice-info', text: service.aviso }));
    return nodes;
  }

  /* "Qué incluye": la fuente de verdad es el HTML de la tarjeta (.pago-incluye).
     Se leen solo textContent y se reconstruyen nodos; nunca innerHTML. */
  function getIncluye(slug) {
    var trigger = document.querySelector('[data-pago="' + slug + '"]');
    var card = trigger && trigger.closest('article');
    var src = card && card.querySelector('.pago-incluye');
    if (!src) return null;
    var items = [];
    src.querySelectorAll('li').forEach(function (li) {
      var t = cleanText(li.textContent, 300);
      if (t) items.push(t);
    });
    if (!items.length) return null;
    var gift = src.querySelector('.pago-regalo');
    return { items: items, regalo: gift ? cleanText(gift.textContent, 200) : '' };
  }

  function incluyeBody(info) {
    var ul = el('ul', { class: 'pago-incluye-list' });
    info.items.forEach(function (t) { ul.appendChild(el('li', { text: t })); });
    var nodes = [ul];
    if (info.regalo) nodes.push(el('p', { class: 'pago-regalo', text: info.regalo }));
    return nodes;
  }

  /* Paso 1 */
  function renderStep1() {
    var service = getService(state.slug);
    refs.title.textContent = 'Elige tu opción';

    var list = el('div', { class: 'pago-opts', role: 'radiogroup', 'aria-label': 'Opciones de ' + service.nombre });
    var many = service.opciones.length > 5;
    if (many) list.className += ' pago-opts--compact';

    var continueBtn = btn('Continuar', 'btn-primary', function () {
      if (getOption(service, state.optionId)) goToStep(2);
    }, { disabled: true });

    function select(id) {
      state.optionId = id;
      continueBtn.disabled = !getOption(service, id);
    }

    var lastGroup = null;
    service.opciones.forEach(function (o) {
      if (o.grupo && o.grupo !== lastGroup) {
        list.appendChild(el('p', { class: 'pago-group', text: o.grupo }));
        lastGroup = o.grupo;
      }
      var input = el('input', { type: 'radio', name: 'pago-opcion', value: o.id, class: 'pago-opt-input' });
      if (state.optionId === o.id) input.checked = true;
      input.addEventListener('change', function () { if (input.checked) select(o.id); });
      var text = el('span', { class: 'pago-opt-text' }, [
        el('span', { class: 'pago-opt-label', text: o.label }),
        o.detalle ? el('span', { class: 'pago-opt-detail', text: o.detalle }) : null
      ]);
      var box = el('span', { class: 'pago-opt-box' }, [
        el('span', { class: 'pago-opt-radio', 'aria-hidden': 'true' }),
        text,
        el('span', { class: 'pago-opt-price', text: money(o.precio) })
      ]);
      list.appendChild(el('label', { class: 'pago-opt' }, [input, box]));
    });

    // Una sola opción: se preselecciona pero se muestra
    if (service.opciones.length === 1) {
      state.optionId = service.opciones[0].id;
      list.querySelector('input').checked = true;
    }
    continueBtn.disabled = !getOption(service, state.optionId);

    refs.scroll.appendChild(el('p', { class: 'pago-service', text: service.nombre }));
    noticeBlock(service).forEach(function (n) { refs.scroll.appendChild(n); });
    refs.scroll.appendChild(list);
    var inc = getIncluye(state.slug);
    if (inc) {
      refs.scroll.appendChild(el('section', { class: 'pago-incluye pago-incluye--modal', 'aria-label': 'Qué incluye' },
        [el('h3', { class: 'pago-incluye-title', text: 'Qué incluye' })].concat(incluyeBody(inc))));
    }
    refs.footer.appendChild(continueBtn);
  }

  /* Paso 2 */
  function summaryRow(term, value, strong) {
    return el('div', { class: 'pago-sum-row' + (strong ? ' pago-sum-total' : '') }, [
      el('dt', { text: term }),
      el('dd', { text: value })
    ]);
  }

  function renderStep2() {
    var service = getService(state.slug);
    var option = getOption(service, state.optionId);
    refs.title.textContent = 'Paga con Mercado Pago';

    refs.scroll.appendChild(el('dl', { class: 'pago-summary' }, [
      summaryRow('Tratamiento', service.nombre),
      summaryRow('Opción', option.label),
      summaryRow('Total', money(option.precio), true)
    ]));
    var inc = getIncluye(state.slug);
    if (inc) {
      refs.scroll.appendChild(el('details', { class: 'pago-incluye pago-incluye--modal' },
        [el('summary', { text: 'Qué incluye tu tratamiento' })].concat(incluyeBody(inc))));
    }
    noticeBlock(service).forEach(function (n) { refs.scroll.appendChild(n); });
    refs.scroll.appendChild(el('p', { class: 'pago-notice pago-notice-info', text:
      'Pagarás en mercadopago.com.mx (enlace mpago.la). Verifica que el beneficiario sea «Pura Estetica» y que el monto sea ' +
      money(option.precio) + '. No pagues por otros enlaces ni transferencias que recibas por chat.' }));
    refs.scroll.appendChild(el('h3', { class: 'pago-sub', text: 'Cómo pagar' }));
    var how = el('ol', { class: 'pago-list' });
    [
      'Se abrirá Mercado Pago en una pestaña nueva.',
      'Elige tu medio de pago y completa el pago.',
      'Guarda o toma captura de tu comprobante.',
      'Regresa a esta página para enviarlo.'
    ].forEach(function (t) { how.appendChild(el('li', { text: t })); });
    refs.scroll.appendChild(how);

    refs.footer.appendChild(btn('Atrás', 'btn-ghost', function () { goToStep(1); }));
    refs.footer.appendChild(btn('Ya pagué, continuar', 'btn-ghost', function () {
      savePedido();
      goToStep(3);
    }));

    if (isPayUrl(option.url)) {
      var pay = el('a', {
        class: 'btn btn-primary',
        href: option.url,
        target: '_blank',
        rel: 'noopener noreferrer',
        text: 'Ir a pagar con Mercado Pago'
      });
      // El enlace nativo abre la pestaña (no lo bloquea el navegador).
      pay.addEventListener('click', function () {
        savePedido();
        window.setTimeout(function () { goToStep(3); }, 150);
      });
      refs.footer.appendChild(pay);
    } else {
      refs.scroll.appendChild(el('p', { class: 'pago-notice', text: 'No pudimos cargar el enlace de pago. Escríbenos por WhatsApp y te ayudamos.' }));
    }
  }

  /* Paso 3 */
  function renderStep3() {
    var service = getService(state.slug);
    var option = getOption(service, state.optionId);
    refs.title.textContent = 'Envía tu comprobante por WhatsApp';

    refs.scroll.appendChild(el('p', { class: 'pago-lead', text: 'WhatsApp no permite adjuntar archivos desde una página web, así que lo haremos en dos pasos sencillos.' }));

    var how = el('ol', { class: 'pago-list' });
    [
      'Escribe tu nombre (y, si quieres, la fecha u horario que prefieres).',
      'Toca “Abrir WhatsApp”: se abrirá el chat de la clínica con tu mensaje listo.',
      'En WhatsApp toca el clip o el signo + → Galería, elige la captura (o PDF) de tu comprobante y envíala.',
      'Nuestro equipo confirmará tu pago y agendará tu cita.'
    ].forEach(function (t) { how.appendChild(el('li', { text: t })); });
    refs.scroll.appendChild(how);

    var nameInput = el('input', { type: 'text', id: 'pago-nombre', class: 'pago-input', maxlength: '80', autocomplete: 'name', required: true, 'aria-describedby': 'pago-nombre-error', value: form.nombre });
    var nameError = el('p', { class: 'pago-error', id: 'pago-nombre-error', role: 'alert', hidden: true, text: 'Escribe tu nombre para continuar.' });
    var fechaInput = el('input', { type: 'text', id: 'pago-fecha', class: 'pago-input', maxlength: '80', placeholder: 'Ej. martes por la tarde', value: form.fecha });
    var comInput = el('textarea', { id: 'pago-comentario', class: 'pago-input pago-textarea', maxlength: '300', rows: '2' });
    comInput.value = form.comentario;

    refs.scroll.appendChild(el('div', { class: 'pago-form' }, [
      el('div', { class: 'pago-field' }, [
        el('label', { for: 'pago-nombre', text: 'Tu nombre (obligatorio)' }), nameInput, nameError
      ]),
      el('div', { class: 'pago-field' }, [
        el('label', { for: 'pago-fecha', text: 'Fecha u horario preferido (opcional)' }), fechaInput
      ]),
      el('div', { class: 'pago-field' }, [
        el('label', { for: 'pago-comentario', text: 'Comentario (opcional)' }), comInput
      ])
    ]));

    var preview = el('pre', { class: 'pago-preview', id: 'pago-preview' });
    refs.scroll.appendChild(el('h3', { class: 'pago-sub', text: 'Así se verá tu mensaje' }));
    refs.scroll.appendChild(preview);
    refs.scroll.appendChild(el('p', { class: 'pago-notice pago-notice-info', text: 'Importante: después de enviar el mensaje, adjunta tu comprobante en el chat.' }));
    refs.scroll.appendChild(el('p', { class: 'pago-notice pago-notice-info', text: 'En tu comprobante cubre los números de tu tarjeta y nunca envíes CVV, NIP ni códigos de verificación por WhatsApp.' }));
    refs.scroll.appendChild(el('p', { class: 'pago-consent' }, [
      'Al continuar aceptas el ',
      el('a', { href: 'privacidad.html', target: '_blank', rel: 'noopener noreferrer', text: 'Aviso de Privacidad' }),
      '.'
    ]));

    var waLink = el('a', {
      class: 'btn btn-primary',
      target: '_blank',
      rel: 'noopener noreferrer',
      text: 'Abrir WhatsApp'
    });

    function refresh() {
      form.nombre = nameInput.value;
      form.fecha = fechaInput.value;
      form.comentario = comInput.value;
      preview.textContent = buildMessage();
      waLink.setAttribute('href', buildWhatsappUrl());
      if (cleanText(nameInput.value, 80)) {
        nameError.hidden = true;
        nameInput.removeAttribute('aria-invalid');
      }
    }

    function validName() {
      if (cleanText(nameInput.value, 80)) return true;
      nameError.hidden = false;
      nameInput.setAttribute('aria-invalid', 'true');
      nameInput.focus();
      return false;
    }

    [nameInput, fechaInput, comInput].forEach(function (i) { i.addEventListener('input', refresh); });
    refresh();

    waLink.addEventListener('click', function (e) {
      if (!validName()) { e.preventDefault(); return; }
      refresh();
      clearPedido();
      // Deja que el navegador abra el enlace antes de cambiar la vista
      window.setTimeout(renderDone, 150);
    });

    var copyBtn = btn('Copiar mensaje', 'btn-ghost', function () {
      if (!validName()) return;
      refresh();
      copyText(buildMessage()).then(function () {
        copyBtn.textContent = 'Mensaje copiado';
        refs.status.textContent = 'Mensaje copiado al portapapeles.';
        window.setTimeout(function () { copyBtn.textContent = 'Copiar mensaje'; }, 2500);
      }, function () {
        refs.status.textContent = 'No se pudo copiar. Selecciona el texto del mensaje y cópialo manualmente.';
        var r = document.createRange();
        r.selectNodeContents(preview);
        var sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(r);
      });
    });

    refs.footer.appendChild(btn('Atrás', 'btn-ghost', function () { goToStep(2); }));
    refs.footer.appendChild(copyBtn);
    refs.footer.appendChild(waLink);
    // Resumen compacto del pedido arriba del formulario
    refs.scroll.insertBefore(
      el('p', { class: 'pago-recap', text: service.nombre + ' · ' + option.label + ' · ' + money(option.precio) }),
      refs.scroll.firstChild
    );
  }

  /* Pantalla final */
  function renderDone() {
    if (!dialog || !dialog.open) return;
    state.done = true;
    updateProgress();
    refs.title.textContent = '¡Listo!';
    refs.scroll.textContent = '';
    refs.footer.textContent = '';
    refs.scroll.appendChild(el('div', { class: 'pago-done' }, [
      el('div', { class: 'pago-done-icon', 'aria-hidden': 'true', text: '✓' }),
      el('p', { class: 'pago-lead', text: 'Abrimos WhatsApp con tu mensaje listo.' }),
      el('p', { class: 'pago-notice pago-notice-info', text: 'No olvides adjuntar tu comprobante en el chat.' }),
      el('p', { class: 'pago-lead', text: 'En cuanto lo recibamos, confirmaremos tu pago y agendaremos tu cita.' })
    ]));
    var again = el('a', {
      class: 'btn btn-ghost',
      href: buildWhatsappUrl(),
      target: '_blank',
      rel: 'noopener noreferrer',
      text: 'Abrir WhatsApp de nuevo'
    });
    refs.footer.appendChild(again);
    refs.footer.appendChild(btn('Cerrar', 'btn-primary', closeDialog));
    refs.title.focus({ preventScroll: true });
    refreshBanner();
  }

  /* ── API: abrir el flujo ──────────────────────────────── */
  function openFlow(slug, step, optionId) {
    var service = getService(slug);
    if (!service) return;
    buildDialog();
    var option = getOption(service, optionId);
    if (slug !== state.slug) form = { nombre: form.nombre, fecha: '', comentario: '' };
    state.slug = slug;
    state.optionId = option ? option.id : (service.opciones.length === 1 ? service.opciones[0].id : null);
    var n = step === 2 || step === 3 ? step : 1;
    if (n > 1 && !getOption(service, state.optionId)) n = 1;
    openDialog();
    goToStep(n);
  }

  /* ── Banner de pedido pendiente ───────────────────────── */
  function removeBanner() {
    if (banner && banner.parentNode) banner.parentNode.removeChild(banner);
    banner = null;
  }

  function refreshBanner() {
    removeBanner();
    var pedido = readPedido();
    if (!pedido || (dialog && dialog.open)) return;
    var service = getService(pedido.slug);

    var open = btn('Enviar comprobante', 'btn-primary', function () {
      openFlow(pedido.slug, 3, pedido.optionId);
    });
    var dismiss = el('button', { type: 'button', class: 'pago-banner-close', 'aria-label': 'Descartar aviso' }, [closeIcon()]);
    dismiss.addEventListener('click', function () {
      clearPedido();
      removeBanner();
    });
    banner = el('div', { class: 'pago-banner', role: 'region', 'aria-label': 'Pedido pendiente' }, [
      el('p', { class: 'pago-banner-text' }, [
        '¿Ya pagaste ',
        el('strong', { text: service.nombre }),
        '? Envía tu comprobante'
      ]),
      open,
      dismiss
    ]);
    document.body.appendChild(banner);
  }

  /* ── Deep link ────────────────────────────────────────── */
  function handleDeepLink() {
    var params;
    try { params = new URLSearchParams(window.location.search); } catch (e) { return false; }
    var slug = params.get('pagar');
    var service = getService(slug);
    if (!service) return false;
    var paso = parseInt(params.get('paso'), 10);
    if (paso !== 1 && paso !== 2 && paso !== 3) paso = 1;
    var option = getOption(service, params.get('opcion'));
    openFlow(slug, paso, option ? option.id : null);
    return true;
  }

  /* ── Arranque ─────────────────────────────────────────── */
  function init() {
    /* Muestra los botones "Pagar y reservar" solo cuando el script y los datos cargaron. */
    document.documentElement.classList.add('pago-ready');
    fillCards();

    document.addEventListener('click', function (e) {
      var trigger = e.target.closest && e.target.closest('[data-pago]');
      if (!trigger) return;
      var slug = trigger.getAttribute('data-pago');
      if (!getService(slug)) return;
      e.preventDefault();
      openFlow(slug, 1, null);
    });

    if (!handleDeepLink()) refreshBanner();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
