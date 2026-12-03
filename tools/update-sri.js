#!/usr/bin/env node
/*
 * update-sri.js — recalcula el hash SRI (sha384, base64) de los scripts de pago y
 * actualiza el atributo integrity en servicios.html. Si el hash cambio, ademas sube en 1 el
 * ?v=N del src (o agrega ?v=1) para forzar cache nueva en el navegador y en el borde
 * (los assets se sirven con cache de 1 ano). Idempotente: con el hash sin cambios no toca
 * nada. --check nunca escribe.
 *
 * Uso (desde cualquier carpeta, Node 18+, sin dependencias):
 *     node tools/update-sri.js            # escribe servicios.html si cambia algo
 *     node tools/update-sri.js --check    # solo comprueba (exit 1 si esta desactualizado)
 *     node tools/update-sri.js --root <dir>   # raiz alternativa del sitio (pruebas)
 *
 * IMPORTANTE: el hash se calcula sobre los BYTES EXACTOS del archivo en disco. Si el
 * servidor/CDN/FTP cambia un solo byte (saltos de linea, minificado), el navegador
 * rechaza el script y los botones de pago quedan desactivados (comportamiento previsto).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const args = process.argv.slice(2);
const rootIdx = args.indexOf('--root');
const ROOT = rootIdx >= 0 ? path.resolve(args[rootIdx + 1]) : path.join(__dirname, '..');
const CHECK_ONLY = args.includes('--check');
const PAGE = path.join(ROOT, 'servicios.html');
const FILES = ['pagos-data.js', 'pagos.js'];

const sri = (buf) => 'sha384-' + crypto.createHash('sha384').update(buf).digest('base64');

let html = fs.readFileSync(PAGE, 'utf8');
let changed = false;
let stale = false;

for (const name of FILES) {
  const hash = sri(fs.readFileSync(path.join(ROOT, 'assets', 'js', name)));
  const esc = name.replace('.', '\\.');
  const re = new RegExp('<script\\b[^>]*\\bsrc="assets/js/' + esc + '(?:\\?[^"]*)?"[^>]*>', 'g');
  const tags = html.match(re) || [];
  if (tags.length !== 1) {
    console.error('ERROR: se esperaba exactamente 1 <script src="assets/js/' + name + '"> en servicios.html, hay ' + tags.length);
    process.exit(2);
  }
  const tag = tags[0];
  const old = (/\bintegrity="([^"]*)"/.exec(tag) || [])[1] || '(ninguno)';
  if (old === hash) {
    console.log(name + ':\n  integrity: ' + hash + '  (sin cambios)');
    continue;
  }
  // quita integrity existente y lo inserta justo despues de src="..."
  const stripped = tag.replace(/\s+integrity="[^"]*"/g, '');
  let next = stripped.replace(/(\bsrc="[^"]*")/, '$1 integrity="' + hash + '"');
  // sube ?v=N en 1 (o agrega ?v=1): misma URL = cache de 1 ano en navegador y borde
  let oldVer = '(ninguna)';
  let newVer = '1';
  next = next.replace(/(\bsrc="assets\/js\/[^"?]+)(\?[^"]*)?"/, (m, base, q) => {
    const vm = q && /(^\?|&)v=(\d+)(?=&|$)/.exec(q);
    if (vm) {
      oldVer = vm[2];
      newVer = String(Number(vm[2]) + 1);
      return base + q.replace(/(^\?|&)v=\d+(?=&|$)/, '$1v=' + newVer) + '"';
    }
    return base + (q ? q + '&v=1' : '?v=1') + '"';
  });
  console.log(name + ':\n  integrity antes:   ' + old + '\n  integrity despues: ' + hash + '  (ACTUALIZADO)\n  version: ?v=' + oldVer + ' -> ?v=' + newVer + (CHECK_ONLY ? '  (solo --check: no se escribe)' : ''));
  html = html.replace(tag, () => next);
  changed = true;
  stale = true;
}

if (CHECK_ONLY) {
  if (stale) { console.error('SRI DESACTUALIZADO: ejecuta node tools/update-sri.js'); process.exit(1); }
  console.log('SRI al dia.');
} else if (changed) {
  fs.writeFileSync(PAGE, html, 'utf8');
  console.log('servicios.html actualizado.');
} else {
  console.log('servicios.html ya estaba al dia.');
}
