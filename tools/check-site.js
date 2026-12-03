#!/usr/bin/env node
/*
 * check-site.js — verificador independiente anti-manipulacion de links de pago y WhatsApp.
 * Solo lectura (salvo --update-baseline). Node 18+, solo modulos nativos.
 *
 * USO
 *   node tools/check-site.js                     # = --local: lee los archivos del repo
 *   node tools/check-site.js --local --root dist # revisa otra carpeta (p. ej. dist/ o copias de prueba)
 *   node tools/check-site.js --live              # descarga https://puraestetica.com (HTTPS GET)
 *   node tools/check-site.js --live --base https://puraestetica.com
 *   node tools/check-site.js --live --mp         # ademas verifica los 47 links en Mercado Pago
 *   node tools/check-site.js --local --mp
 *   node tools/check-site.js --update-baseline   # reescribe tools/baseline.json (VER ADVERTENCIA)
 *   Opciones: --baseline <archivo>  (otra linea base)   --help
 *
 * Codigo de salida: 0 = todo PASS (los WARN no fallan) | 1 = al menos un FAIL | 2 = error fatal.
 *
 * QUE COMPRUEBA (cada chequeo imprime PASS / FAIL / WARN)
 *   a. Hash sha256 de pagos-data.js y pagos.js == baseline; integrity="sha384-..." de servicios.html
 *      == sha384 real de los archivos.
 *   b. Todas las URL de pago cumplen ^https://mpago.la/[A-Za-z0-9]{5,12}$, cantidad == baseline,
 *      sin duplicados, precios validos y whatsapp == baseline.
 *   c. Escaneo de las 7 paginas HTML: todo href/src/data-src/action/srcset/content debe ser relativo
 *      o de un host de la lista blanca (constante ALLOWED_HOSTS); wa.me solo al numero oficial;
 *      mpago.la en HTML = FAIL; mailto/tel inesperados = FAIL; javascript:/data: = FAIL; scripts que
 *      no sean del mismo origen ni JSON-LD = FAIL; telephone de JSON-LD; target=_blank sin noopener.
 *      Tambien: JS propio sin hosts raros, y hashes del resto de scripts == baseline.
 *   d. (--live) Cabeceras: Strict-Transport-Security, X-Content-Type-Options: nosniff y un
 *      Content-Security-Policy ENFORZADO con script-src 'self'. Si pagos*.js dan 404 =>
 *      "NOT DEPLOYED YET" (aviso, no error).
 *   e. (--mp) Verifica en Mercado Pago (og:title/description) monto y beneficiario de cada link,
 *      reutilizando tools/verify-pay-links.js.
 *
 * LINEA BASE (tools/baseline.json): se escribe SOLO con --update-baseline, y unicamente despues de
 * un cambio intencional y revisado. Quien pueda editar el baseline y los archivos a la vez puede
 * "legalizar" un cambio malicioso: guarda copia en git y revisa el diff del baseline en cada commit.
 *
 * PROGRAMAR LA EJECUCION
 *  - Windows (Programador de tareas), cada lunes 08:00, una sola linea (ajusta la ruta):
 *      schtasks /Create /SC WEEKLY /D MON /ST 08:00 /TN "PuraEstetica check-site" /TR "cmd /c cd /d D:\TRABAJO\PAGINAS WEB\WEB-PURAESTETICA && node tools\check-site.js --live --mp >> check-site.log 2>&1"
 *    (diario: /SC DAILY en lugar de /SC WEEKLY /D MON). Revisa el codigo de salida / el log.
 *  - GitHub Actions (ejemplo, solo comentario; NO se crea ningun workflow):
 *      # .github/workflows/check-site.yml
 *      # on:
 *      #   schedule: [{ cron: "0 14 * * 1" }]   # lunes 14:00 UTC
 *      #   workflow_dispatch: {}
 *      # jobs:
 *      #   check:
 *      #     runs-on: ubuntu-latest
 *      #     steps:
 *      #       - uses: actions/checkout@v4
 *      #       - uses: actions/setup-node@v4
 *      #         with: { node-version: 20 }
 *      #       - run: node tools/check-site.js --live --mp
 *      #   (un job fallido envia correo al propietario del repositorio)
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const zlib = require('zlib');
const https = require('https');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

/* ───────────── CONFIGURACION (lista blanca unica) ───────────── */
const OFFICIAL_WA_PATH = '/529842660085';
const OFFICIAL_PHONE_E164 = '+529842660085';
const ALLOWED_MAILTO = ['puraestetica.cancun@gmail.com'];
const ALLOWED_TEL = ['529842660085'];           // solo digitos
const PAY_URL_RE = /^https:\/\/mpago\.la\/[A-Za-z0-9]{5,12}$/;
const WHATSAPP_RE = /^52\d{10}$/;
const ANY = /^.*$/;
// host -> regla de ruta. Todo host que no este aqui es FAIL.
const ALLOWED_HOSTS = {
  'puraestetica.com': ANY,
  'www.puraestetica.com': ANY,
  'wa.me': /^\/529842660085\/?$/,                         // numero oficial, ?text= opcional
  'www.google.com': /^\/maps(\/|$)/,                      // mapa embebido
  'maps.google.com': ANY,
  'maps.app.goo.gl': ANY,
  'www.instagram.com': /^\/puraestetica\.mx\/?$/,
  'instagram.com': /^\/puraestetica\.mx\/?$/,
  'fonts.googleapis.com': ANY,
  'fonts.gstatic.com': ANY,
  'schema.org': ANY,                                      // JSON-LD @context
  'www.schema.org': ANY,
  'home.inai.org.mx': ANY                                 // aviso de privacidad (INAI)
};
// Solo en modo --live: elementos que Cloudflare inyecta en el borde. Se toleran (aviso, no error)
// con reglas muy estrictas. OJO: con la CSP enforzada (script-src 'self') el navegador bloquea el
// beacon y el snippet inline de deteccion de bots: no afecta al sitio, solo a esa telemetria.
const CF_LIVE_HOSTS = { 'static.cloudflareinsights.com': /^\/beacon\.min\.js(\/[A-Za-z0-9]+)?$/ };
const CF_INLINE_SIGNATURE = (code) => code.length < 4000 && code.startsWith('(function(){function c(){var b=a.contentDocument') &&
  code.includes('__CF$cv$params') && code.includes('/cdn-cgi/challenge-platform/scripts/jsd/main.js') && !/:\/\//.test(code);
// Solo cuando el sitio nuevo aun NO esta desplegado: restos legitimos de la version anterior.
const LEGACY_RE = /cdn\.jsdelivr\.net|manejador inline|<script> inline no permitido/;
const SITE_HOSTS = ['puraestetica.com', 'www.puraestetica.com'];
const PAGES = ['index.html', 'servicios.html', 'nosotros.html', 'nuestro-trabajo.html',
  'contacto.html', 'privacidad.html', 'aviso-legal.html'];
const PAGOS_DATA = 'assets/js/pagos-data.js';
const PAGOS_JS = 'assets/js/pagos.js';
const UA = 'Mozilla/5.0 (compatible; PuraEsteticaSiteCheck/1.0)';
const DELAY_MS = 300;
const DEFAULT_BASE = 'https://puraestetica.com';
const URL_ATTRS = ['href', 'src', 'data-src', 'action', 'formaction', 'poster', 'data-href', 'data-url',
  'xlink:href', 'cite', 'background', 'ping', 'manifest', 'data'];
const SRCSET_ATTRS = ['srcset', 'data-srcset'];

/* ───────────── Argumentos ───────────── */
const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);
const opt = (f, d) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : d);
if (has('--help') || has('-h')) {
  const src = fs.readFileSync(__filename, 'utf8');
  console.log(src.slice(src.indexOf('/*') + 3, src.indexOf('*/')).replace(/^ \* ?/gm, ''));
  process.exit(0);
}
const LIVE = has('--live');
const MP = has('--mp');
const UPDATE = has('--update-baseline');
const ROOT = path.resolve(opt('--root', path.join(__dirname, '..')));
const BASE = opt('--base', DEFAULT_BASE).replace(/\/+$/, '');
const BASELINE_FILE = path.resolve(opt('--baseline', path.join(__dirname, 'baseline.json')));

/* ───────────── Utilidades ───────────── */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const sha384 = (b) => 'sha384-' + crypto.createHash('sha384').update(b).digest('base64');
const txt = (b) => b.toString('utf8').replace(/^\uFEFF/, '');
const results = [];
function add(status, check, detail) {
  results.push({ status, check, detail: detail || '' });
  console.log(('[' + status + ']').padEnd(7) + ' ' + check + (detail ? '  -  ' + detail : ''));
}
const pass = (c, d) => add('PASS', c, d);
const fail = (c, d) => add('FAIL', c, d);
const warn = (c, d) => add('WARN', c, d);

/* ───────────── Acceso a archivos: local o en vivo ───────────── */
function httpGet(url, hops) {
  hops = hops || 0;
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: { 'User-Agent': UA, 'Accept-Encoding': 'identity', 'Accept-Language': 'es-MX' },
      timeout: 20000
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && hops < 5) {
        res.resume();
        const next = new URL(res.headers.location, url);
        if (!/^https:$/.test(next.protocol)) return reject(new Error('redireccion a ' + next.protocol));
        return resolve(httpGet(next.toString(), hops + 1));
      }
      const chunks = [];
      let size = 0;
      res.on('data', (c) => { size += c.length; if (size < 20e6) chunks.push(c); });
      res.on('end', () => {
        let buf = Buffer.concat(chunks);
        try {
          const enc = (res.headers['content-encoding'] || '').toLowerCase();
          if (enc === 'gzip') buf = zlib.gunzipSync(buf);
          else if (enc === 'br') buf = zlib.brotliDecompressSync(buf);
          else if (enc === 'deflate') buf = zlib.inflateSync(buf);
        } catch (e) { /* se queda como llego */ }
        resolve({ status: res.statusCode, headers: res.headers, buf, url });
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

const cache = new Map();
async function getFile(rel) {
  rel = rel.replace(/^\/+/, '');
  if (cache.has(rel)) return cache.get(rel);
  let r;
  if (LIVE) {
    await sleep(DELAY_MS);
    try {
      r = await httpGet(BASE + '/' + rel);
      const ct = String(r.headers['content-type'] || '');
      // "soft 404": ErrorDocument devuelve index.html
      r.missing = r.status !== 200 || (/\.js$/.test(rel) && /text\/html/i.test(ct));
    } catch (e) {
      r = { status: 0, headers: {}, buf: Buffer.alloc(0), missing: true, error: e.message };
    }
  } else {
    const p = path.join(ROOT, rel);
    if (fs.existsSync(p) && fs.statSync(p).isFile()) r = { status: 200, headers: {}, buf: fs.readFileSync(p), missing: false };
    else r = { status: 404, headers: {}, buf: Buffer.alloc(0), missing: true };
  }
  cache.set(rel, r);
  return r;
}

function listLocalScripts() {
  const out = [];
  const walk = (dir) => {
    const abs = path.join(ROOT, dir);
    if (!fs.existsSync(abs)) return;
    fs.readdirSync(abs, { withFileTypes: true }).forEach((e) => {
      const rel = dir + '/' + e.name;
      if (e.isDirectory()) walk(rel);
      else if (/\.m?js$/i.test(e.name)) out.push(rel);
    });
  };
  walk('assets/js');
  walk('assets/vendor');
  return out.sort();
}

/* ───────────── pagos-data.js en sandbox ───────────── */
function loadPagos(buf) {
  const sandbox = { window: {} };
  vm.createContext(sandbox);
  vm.runInContext(txt(buf), sandbox, { timeout: 2000 });
  return sandbox.window.PURA_PAGOS;
}
function pagosOptions(data) {
  const rows = [];
  Object.keys(data.servicios || {}).forEach((slug) => {
    ((data.servicios[slug] || {}).opciones || []).forEach((o) => rows.push({ slug, o }));
  });
  return rows;
}

/* ───────────── Mini parser de HTML ───────────── */
const ENT = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', colon: ':', sol: '/', Tab: '\t', NewLine: '\n' };
function decodeEnt(s) {
  return s.replace(/&#x([0-9a-f]+);?/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);?/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&([A-Za-z]+);/g, (m, n) => (n in ENT ? ENT[n] : m));
}
function parseAttrs(str) {
  const attrs = {};
  const re = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = re.exec(str))) {
    const k = m[1].toLowerCase();
    if (!(k in attrs)) attrs[k] = decodeEnt(m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4] !== undefined ? m[4] : '');
  }
  return attrs;
}
function parseHtml(html) {
  const noComments = html.replace(/<!--[\s\S]*?-->/g, ' ');
  const scripts = [];
  let rest = noComments.replace(/<script\b((?:"[^"]*"|'[^']*'|[^>"'])*)>([\s\S]*?)<\/script\s*>/gi,
    (m, a, body) => { scripts.push({ attrs: parseAttrs(a), body }); return ' '; });
  const styles = [];
  rest = rest.replace(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi, (m, body) => { styles.push(body); return ' '; });
  const tags = [];
  const re = /<([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g;
  let m;
  while ((m = re.exec(rest))) tags.push({ name: m[1].toLowerCase(), attrs: parseAttrs(m[2]) });
  return { noComments, scripts, styles, tags, rest };
}

/* ───────────── Validacion de URLs ───────────── */
const cfNotes = new Set();
function checkHost(u, where) {
  const host = u.hostname.toLowerCase();
  if (LIVE && Object.prototype.hasOwnProperty.call(CF_LIVE_HOSTS, host) && u.protocol === 'https:' && CF_LIVE_HOSTS[host].test(u.pathname)) {
    cfNotes.add('Cloudflare beacon'); return [];
  }
  if (!Object.prototype.hasOwnProperty.call(ALLOWED_HOSTS, host)) return [where + ': host no permitido ' + host + ' (' + u.href.slice(0, 90) + ')'];
  if (u.username || u.password) return [where + ': credenciales en URL'];
  if (!ALLOWED_HOSTS[host].test(u.pathname)) return [where + ': ruta no permitida en ' + host + ' (' + u.pathname.slice(0, 60) + ')'];
  if (u.port && !(u.protocol === 'https:' && u.port === '443')) return [where + ': puerto no permitido ' + u.port];
  return [];
}
function badDataPayload(decoded) {
  return /<script|javascript:|\bon[a-z]+\s*=/i.test(decoded);
}
function decodeDataUri(v) {
  const m = /^data:([^,]*?),(.*)$/is.exec(v);
  if (!m) return null;
  try {
    return /;base64/i.test(m[1]) ? Buffer.from(m[2], 'base64').toString('utf8') : decodeURIComponent(m[2]);
  } catch (e) { return null; }
}
function checkUrl(raw, where, ctx) {
  const v = decodeEnt(String(raw)).trim();
  if (v === '' || v[0] === '#') return [];
  const flat = v.replace(/[\u0000-\u0020\u00a0]/g, '');
  const low = flat.toLowerCase();
  const sm = /^([a-z][a-z0-9+.-]*):/.exec(low);
  if (sm) {
    const scheme = sm[1];
    if (scheme === 'javascript' || scheme === 'vbscript') return [where + ': esquema ' + scheme + ':'];
    if (scheme === 'data') {
      const okTag = (ctx.tag === 'img' && ctx.attr === 'src' && v.length <= 4096) ||
        (ctx.tag === 'link' && /\bicon\b/i.test(ctx.rel || '') && ctx.attr === 'href' && v.length <= 30000);
      const dec = decodeDataUri(v);
      if (!okTag || !/^data:image\//i.test(flat) || dec === null || badDataPayload(dec)) return [where + ': data: no permitido (' + v.slice(0, 40) + '...)'];
      return [];
    }
    if (scheme === 'mailto') {
      const addr = decodeURIComponent(low.slice(7).split('?')[0]).trim();
      return ALLOWED_MAILTO.includes(addr) ? [] : [where + ': mailto no permitido ' + addr];
    }
    if (scheme === 'tel') {
      const digits = low.slice(4).replace(/[^\d]/g, '');
      return ALLOWED_TEL.includes(digits) ? [] : [where + ': tel no permitido ' + low.slice(4)];
    }
    if (scheme === 'http') return [where + ': http:// no seguro (' + v.slice(0, 80) + ')'];
    if (scheme !== 'https') return [where + ': esquema no permitido ' + scheme + ':'];
    try { return checkHost(new URL(v), where); } catch (e) { return [where + ': URL invalida']; }
  }
  if (/^[\\/]{2}/.test(v)) {
    try { return checkHost(new URL('https:' + v.replace(/\\/g, '/')), where); } catch (e) { return [where + ': URL invalida']; }
  }
  return []; // relativa
}

function cfDecodeEmail(hex) {
  try {
    const key = parseInt(hex.slice(0, 2), 16);
    let out = '';
    for (let i = 2; i + 1 < hex.length; i += 2) out += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ key);
    return out;
  } catch (e) { return '?'; }
}
/* ───────────── Escaneo de una pagina ───────────── */
function sameOriginScript(src) {
  const v = decodeEnt(src).trim();
  if (/^[\\/]{2}/.test(v)) { try { return SITE_HOSTS.includes(new URL('https:' + v.replace(/\\/g, '/')).hostname) ; } catch (e) { return false; } }
  if (/^[a-z][a-z0-9+.-]*:/i.test(v)) { try { const u = new URL(v); return u.protocol === 'https:' && SITE_HOSTS.includes(u.hostname.toLowerCase()); } catch (e) { return false; } }
  return true;
}
function scanPage(name, html) {
  const problems = [];
  const P = (m) => { if (!problems.includes(m)) problems.push(m); };
  const doc = parseHtml(html);

  // mpago.la en cualquier parte del HTML (tambien con entidades)
  if (/mpago\.la/i.test(html) || /mpago\.la/i.test(decodeEnt(html))) P('contiene "mpago.la" (los links de pago solo viven en pagos-data.js)');

  // cualquier https?:// en el texto (comentarios excluidos), incluye JSON-LD y scripts
  const urlRe = /\bhttps?:\/\/[^\s"'<>)\\`$]+/gi;
  let m;
  const scanText = doc.noComments;
  while ((m = urlRe.exec(scanText))) {
    const raw = m[0].replace(/[.,;]+$/, '');
    if (/^http:/i.test(raw)) {
      // http:// solo se tolera en namespaces XML dentro de SVG (no hay) -> se reporta
      P('texto: http:// no seguro (' + raw.slice(0, 80) + ')');
      continue;
    }
    try { checkHost(new URL(raw), 'texto').forEach(P); } catch (e) { P('texto: URL invalida ' + raw.slice(0, 60)); }
  }

  // etiquetas peligrosas / atributos
  doc.tags.forEach((t) => {
    if (['base', 'object', 'embed', 'applet'].includes(t.name)) P('<' + t.name + '> no permitido');
    if (t.name === 'script') P('<script> mal formado o sin cerrar');
    const rel = t.attrs.rel || '';
    Object.keys(t.attrs).forEach((a) => {
      const val = t.attrs[a];
      if (/^on[a-z]+$/.test(a)) P('<' + t.name + '> con manejador inline ' + a);
      if (URL_ATTRS.includes(a)) checkUrl(val, '<' + t.name + ' ' + a + '>', { tag: t.name, attr: a, rel }).forEach(P);
      else if (SRCSET_ATTRS.includes(a)) {
        val.split(',').map((s) => s.trim().split(/\s+/)[0]).filter(Boolean).forEach((u) =>
          checkUrl(u, '<' + t.name + ' ' + a + '>', { tag: t.name, attr: a, rel }).forEach(P));
      } else if (a === 'style') {
        (val.match(/url\(\s*['"]?[^'")]+/gi) || []).forEach((x) => checkUrl(x.replace(/^url\(\s*['"]?/i, ''), '<' + t.name + ' style>', { tag: t.name, attr: 'style' }).forEach(P));
      } else if (/^\s*(https?:)?\/\//i.test(val)) {
        checkUrl(val, '<' + t.name + ' ' + a + '>', { tag: t.name, attr: a, rel }).forEach(P);
      }
    });
    // Cloudflare "Email Address Obfuscation": decodifica y valida el correo real
    const cfHex = /^\/cdn-cgi\/l\/email-protection#([0-9a-f]+)$/i.exec(t.attrs.href || '') || (t.attrs['data-cfemail'] ? [null, t.attrs['data-cfemail']] : null);
    if (cfHex) {
      const dec = cfDecodeEmail(cfHex[1]);
      if (!ALLOWED_MAILTO.includes(dec.split('?')[0].toLowerCase())) P('correo ofuscado por Cloudflare no permitido: ' + dec.slice(0, 60));
    }
    if (t.name === 'meta' && /refresh/i.test(t.attrs['http-equiv'] || '')) {
      const um = /url\s*=\s*(.+)$/i.exec(t.attrs.content || '');
      if (um) checkUrl(um[1].replace(/^['"]|['"]$/g, ''), '<meta refresh>', { tag: 'meta', attr: 'content' }).forEach(P);
      else P('<meta http-equiv=refresh> sin url (no permitido)');
    }
    if ((t.attrs.target || '').toLowerCase() === '_blank' && !/(^|\s)noopener(\s|$)/i.test(rel)) {
      P('<' + t.name + ' target=_blank> sin rel="noopener" (' + String(t.attrs.href || t.attrs.action || '').slice(0, 60) + ')');
    }
  });

  // <style> embebido
  doc.styles.forEach((css) => {
    (css.match(/url\(\s*['"]?[^'")]+/gi) || []).forEach((x) => checkUrl(x.replace(/^url\(\s*['"]?/i, ''), '<style>', { tag: 'style', attr: 'url' }).forEach(P));
    (css.match(/@import\s+(?:url\()?['"]?[^'")\s;]+/gi) || []).forEach((x) => checkUrl(x.replace(/^@import\s+(?:url\()?['"]?/i, ''), '<style @import>', { tag: 'style', attr: 'url' }).forEach(P));
    if (/expression\s*\(|javascript:/i.test(css)) P('<style> con expression()/javascript:');
  });

  // scripts
  const scriptSrcs = [];
  doc.scripts.forEach((s) => {
    const type = (s.attrs.type || '').trim().toLowerCase();
    if (s.attrs.src !== undefined) {
      if (LIVE && checkUrl(s.attrs.src, 'x', { tag: 'script', attr: 'src' }).length === 0 && /^https:\/\/static\.cloudflareinsights\.com\//i.test(s.attrs.src.trim())) return;
      if (!sameOriginScript(s.attrs.src)) P('<script src> de otro origen: ' + s.attrs.src.slice(0, 80));
      else scriptSrcs.push(s.attrs.src);
      if (s.body.trim()) P('<script src> con cuerpo inline');
      return;
    }
    if (LIVE && type === '' && CF_INLINE_SIGNATURE(s.body.trim())) { cfNotes.add('Cloudflare JS-detections inline'); return; }
    if (type !== 'application/ld+json') { P('<script> inline no permitido (type="' + type + '")'); return; }
    let json;
    try { json = JSON.parse(s.body); } catch (e) { P('JSON-LD invalido'); return; }
    (function walk(o) {
      if (Array.isArray(o)) return o.forEach(walk);
      if (o && typeof o === 'object') {
        Object.keys(o).forEach((k) => {
          if (k.toLowerCase() === 'telephone' && o[k] !== OFFICIAL_PHONE_E164) P('JSON-LD telephone ' + JSON.stringify(o[k]) + ' != ' + OFFICIAL_PHONE_E164);
          walk(o[k]);
        });
      }
    })(json);
  });

  return { problems, scriptSrcs, tags: doc.tags, scripts: doc.scripts };
}

function resolveScript(pageName, src) {
  let v = decodeEnt(src).trim();
  if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(v)) { try { v = new URL(v.startsWith('//') ? 'https:' + v : v).pathname; } catch (e) { return null; } }
  v = v.split('#')[0].split('?')[0];
  v = path.posix.normalize(v.startsWith('/') ? v : path.posix.join(path.posix.dirname(pageName), v));
  return v.replace(/^\/+/, '');
}

/* ───────────── Linea base ───────────── */
function readBaseline() {
  if (!fs.existsSync(BASELINE_FILE)) return null;
  return JSON.parse(fs.readFileSync(BASELINE_FILE, 'utf8'));
}

async function updateBaseline() {
  console.log('==============================================================');
  console.log(' ADVERTENCIA: --update-baseline redefine lo que se considera');
  console.log(' "legitimo". Ejecutalo SOLO despues de un cambio INTENCIONAL y');
  console.log(' revisado (nuevo link/precio, nuevo numero, JS editado a mano).');
  console.log(' Si no hiciste ese cambio, NO lo ejecutes: investiga primero.');
  console.log('==============================================================');
  const dataBuf = fs.readFileSync(path.join(ROOT, PAGOS_DATA));
  const jsBuf = fs.readFileSync(path.join(ROOT, PAGOS_JS));
  const data = loadPagos(dataBuf);
  const rows = pagosOptions(data);
  const bad = rows.filter((r) => !PAY_URL_RE.test(String(r.o.url)));
  if (bad.length || !WHATSAPP_RE.test(String(data.whatsapp)) || !rows.length) {
    console.error('ERROR: pagos-data.js no es valido (URL fuera de la lista blanca o whatsapp invalido). Baseline NO escrito.');
    process.exit(2);
  }
  const assets = {};
  listLocalScripts().filter((f) => f !== PAGOS_DATA && f !== PAGOS_JS).forEach((f) => { assets[f] = sha256(fs.readFileSync(path.join(ROOT, f))); });
  const baseline = {
    _aviso: 'Generado por: node tools/check-site.js --update-baseline. No editar a mano.',
    generated: new Date().toISOString(),
    pagosDataSha256: sha256(dataBuf),
    pagosJsSha256: sha256(jsBuf),
    linkCount: rows.length,
    serviceCount: Object.keys(data.servicios).length,
    whatsapp: data.whatsapp,
    allowedHosts: Object.keys(ALLOWED_HOSTS).sort(),
    pages: PAGES,
    scriptSha256: assets
  };
  fs.writeFileSync(BASELINE_FILE, JSON.stringify(baseline, null, 2) + '\n', 'utf8');
  console.log('Baseline escrito: ' + BASELINE_FILE);
  console.log('  links: ' + baseline.linkCount + ' | servicios: ' + baseline.serviceCount + ' | whatsapp: ' + baseline.whatsapp);
  console.log('  pagos-data.js sha256: ' + baseline.pagosDataSha256);
  console.log('  pagos.js      sha256: ' + baseline.pagosJsSha256);
  console.log('  otros scripts hasheados: ' + Object.keys(assets).length);
}

/* ───────────── Principal ───────────── */
async function main() {
  if (UPDATE) { await updateBaseline(); return; }

  const mode = LIVE ? 'LIVE ' + BASE : 'LOCAL ' + ROOT;
  console.log('check-site: modo ' + mode + (MP ? ' + Mercado Pago' : ''));
  console.log('-'.repeat(70));

  const baseline = readBaseline();
  if (!baseline) {
    fail('baseline', 'No existe ' + BASELINE_FILE + '. Ejecuta (solo si el sitio es el correcto): node tools/check-site.js --update-baseline');
  } else {
    const a = JSON.stringify(Object.keys(ALLOWED_HOSTS).sort());
    const b = JSON.stringify((baseline.allowedHosts || []).slice().sort());
    a === b ? pass('allowlist == baseline', Object.keys(ALLOWED_HOSTS).length + ' hosts')
      : fail('allowlist == baseline', 'ALLOWED_HOSTS del script difiere del baseline (cambio sin revisar)');
  }

  /* ---- a/b: pagos-data.js y pagos.js ---- */
  const dataFile = await getFile(PAGOS_DATA);
  const jsFile = await getFile(PAGOS_JS);
  let data = null;
  const where = LIVE ? 'live' : 'local';

  if (dataFile.missing) {
    if (LIVE) warn('pagos-data.js (' + where + ')', 'NOT DEPLOYED YET (HTTP ' + dataFile.status + (dataFile.error ? ' ' + dataFile.error : '') + ')');
    else fail('pagos-data.js (' + where + ')', 'archivo no encontrado');
  } else {
    if (baseline) {
      const h = sha256(dataFile.buf);
      h === baseline.pagosDataSha256 ? pass('a. pagos-data.js sha256 == baseline', h.slice(0, 16) + '...')
        : fail('a. pagos-data.js sha256 == baseline', 'esperado ' + baseline.pagosDataSha256.slice(0, 16) + '... obtenido ' + h.slice(0, 16) + '...');
    }
    try { data = loadPagos(dataFile.buf); } catch (e) { fail('b. pagos-data.js se ejecuta', e.message); }
  }
  if (jsFile.missing) {
    if (LIVE) warn('pagos.js (' + where + ')', 'NOT DEPLOYED YET (HTTP ' + jsFile.status + (jsFile.error ? ' ' + jsFile.error : '') + ')');
    else fail('pagos.js (' + where + ')', 'archivo no encontrado');
  } else if (baseline) {
    const h = sha256(jsFile.buf);
    h === baseline.pagosJsSha256 ? pass('a. pagos.js sha256 == baseline', h.slice(0, 16) + '...')
      : fail('a. pagos.js sha256 == baseline', 'esperado ' + baseline.pagosJsSha256.slice(0, 16) + '... obtenido ' + h.slice(0, 16) + '...');
  }

  if (data) {
    const rows = pagosOptions(data);
    const badUrl = rows.filter((r) => !PAY_URL_RE.test(String(r.o.url)));
    badUrl.length === 0 ? pass('b. URLs de pago con formato estricto', rows.length + ' URLs')
      : fail('b. URLs de pago con formato estricto', badUrl.map((r) => r.slug + '/' + r.o.id + ' -> ' + r.o.url).join('; '));
    if (baseline) {
      rows.length === baseline.linkCount ? pass('b. cantidad de links == baseline', String(rows.length))
        : fail('b. cantidad de links == baseline', 'esperado ' + baseline.linkCount + ' obtenido ' + rows.length);
      data.whatsapp === baseline.whatsapp ? pass('b. whatsapp == baseline', data.whatsapp)
        : fail('b. whatsapp == baseline', 'esperado ' + baseline.whatsapp + ' obtenido ' + data.whatsapp);
    }
    const seen = {};
    const dup = [];
    rows.forEach((r) => { if (seen[r.o.url]) dup.push(r.o.url); seen[r.o.url] = true; });
    dup.length === 0 ? pass('b. sin URLs duplicadas') : fail('b. sin URLs duplicadas', dup.join(', '));
    const badPrice = rows.filter((r) => !(typeof r.o.precio === 'number' && isFinite(r.o.precio) && r.o.precio > 0));
    badPrice.length === 0 ? pass('b. precios validos') : fail('b. precios validos', badPrice.map((r) => r.slug + '/' + r.o.id).join(', '));
    WHATSAPP_RE.test(String(data.whatsapp)) ? pass('b. formato whatsapp 52 + 10 digitos') : fail('b. formato whatsapp', String(data.whatsapp));
  }

  /* ---- c: paginas ---- */
  const pageInfo = {};
  const referencedScripts = new Set();
  for (const name of PAGES) {
    const f = await getFile(name);
    if (f.missing) { fail('c. ' + name, LIVE ? 'no se pudo descargar (HTTP ' + f.status + (f.error ? ' ' + f.error : '') + ')' : 'archivo no encontrado'); continue; }
    const html = txt(f.buf);
    const r = scanPage(name, html);
    pageInfo[name] = { html, r, headers: f.headers };
    r.scriptSrcs.forEach((s) => { const p = resolveScript(name, s); if (p && !p.startsWith('cdn-cgi/')) referencedScripts.add(p); });
  }

  // En vivo: "desplegado" = la version nueva (con pagos*.js y servicios.html que los carga) ya esta arriba.
  const svScripts = pageInfo['servicios.html'] ? pageInfo['servicios.html'].r.scripts.filter((s) => s.attrs.src !== undefined && [PAGOS_DATA, PAGOS_JS].includes(resolveScript('servicios.html', s.attrs.src))).length : 0;
  const deployed = !LIVE || (!dataFile.missing && !jsFile.missing && svScripts === 2);
  if (!deployed) warn('version desplegada', 'el sitio en vivo aun tiene la version ANTERIOR: se tolera lo heredado (CDN jsdelivr, handlers inline, cabeceras/hashes) como aviso; mpago.la, wa.me, correos, telefonos y hosts desconocidos siguen siendo FAIL');
  const downgrade = (label, detail) => (deployed ? fail(label, detail) : warn(label, 'NOT DEPLOYED YET: ' + detail));

  for (const name of PAGES) {
    const pi = pageInfo[name];
    if (!pi) continue;
    const r = pi.r;
    const hard = deployed ? r.problems : r.problems.filter((p) => !LEGACY_RE.test(p) && !/texto: host no permitido cdn\.jsdelivr\.net/.test(p));
    const legacy = r.problems.length - hard.length;
    if (hard.length === 0) {
      legacy ? warn('c. ' + name, 'NOT DEPLOYED YET: ' + legacy + ' elemento(s) heredados de la version anterior') : pass('c. ' + name, r.tags.length + ' etiquetas, ' + r.scripts.length + ' scripts');
    } else {
      fail('c. ' + name, hard.length + ' problema(s)');
      hard.slice(0, 12).forEach((p) => console.log('           - ' + p));
    }
  }
  if (cfNotes.size) warn('Cloudflare inyecta en el borde', Array.from(cfNotes).join(', ') + ' (tolerado; con CSP enforzada el navegador los bloquea, sin impacto funcional)');

  /* ---- a: integrity en servicios.html ---- */
  if (pageInfo['servicios.html']) {
    const sv = pageInfo['servicios.html'].r;
    const tagsOf = (file) => sv.scripts.filter((s) => s.attrs.src !== undefined && resolveScript('servicios.html', s.attrs.src) === file);
    for (const [file, fileRes] of [[PAGOS_DATA, dataFile], [PAGOS_JS, jsFile]]) {
      const tg = tagsOf(file);
      const label = 'a. integrity de ' + path.posix.basename(file) + ' en servicios.html';
      if (tg.length !== 1) {
        if (LIVE && tg.length === 0) warn(label, 'NOT DEPLOYED YET (servicios.html en vivo aun no carga este script)');
        else fail(label, 'se esperaba 1 <script>, hay ' + tg.length);
        continue;
      }
      const integ = (tg[0].attrs.integrity || '').trim();
      if (fileRes.missing) { LIVE ? warn(label, 'archivo en vivo no disponible: no se puede comparar') : fail(label, 'archivo no encontrado'); continue; }
      const real = sha384(fileRes.buf);
      integ === real ? pass(label, real.slice(0, 22) + '...') : fail(label, integ ? 'integrity no coincide con el archivo (' + integ.slice(0, 22) + '... vs ' + real.slice(0, 22) + '...)' : 'falta el atributo integrity');
    }
  }

  /* ---- c: JS propio y hashes del resto de scripts ---- */
  const scriptList = LIVE
    ? Array.from(new Set(Object.keys((baseline && baseline.scriptSha256) || {}).concat(Array.from(referencedScripts)))).filter((p) => p !== PAGOS_DATA && p !== PAGOS_JS).sort()
    : listLocalScripts().filter((p) => p !== PAGOS_DATA && p !== PAGOS_JS);
  const jsProblems = [];
  const hashProblems = [];
  const seenScripts = new Set();
  for (const p of scriptList) {
    seenScripts.add(p);
    const f = await getFile(p);
    if (f.missing) {
      if (referencedScripts.has(p) || !LIVE) jsProblems.push(p + ': no encontrado');
      else hashProblems.push(p + ': no disponible en vivo');
      continue;
    }
    const code = txt(f.buf);
    if (/mpago\.la/i.test(code)) jsProblems.push(p + ': contiene mpago.la');
    (code.match(/wa\.me\/[^\s"'`$?)]*/gi) || []).forEach((w) => { if (w.replace(/\/+$/, '') !== 'wa.me' + OFFICIAL_WA_PATH) jsProblems.push(p + ': wa.me distinto ' + w); });
    if (p.startsWith('assets/js/')) {
      const re = /\bhttps?:\/\/[^\s"'<>)\\`$]+/gi;
      let m;
      while ((m = re.exec(code))) {
        const raw = m[0].replace(/[.,;]+$/, '');
        if (/^http:/i.test(raw)) { jsProblems.push(p + ': http:// ' + raw.slice(0, 60)); continue; }
        try { checkHost(new URL(raw), p).forEach((x) => jsProblems.push(x)); } catch (e) { jsProblems.push(p + ': URL invalida'); }
      }
    }
    if (baseline && baseline.scriptSha256) {
      const exp = baseline.scriptSha256[p];
      if (!exp) hashProblems.push(p + ': script nuevo que no esta en el baseline');
      else if (sha256(f.buf) !== exp) hashProblems.push(p + ': hash distinto al baseline');
    }
  }
  if (baseline && baseline.scriptSha256 && !LIVE) {
    Object.keys(baseline.scriptSha256).forEach((p) => { if (!seenScripts.has(p)) hashProblems.push(p + ': falta (estaba en el baseline)'); });
  }
  jsProblems.length === 0 ? pass('c. JS propio: sin hosts/wa.me/mpago.la inesperados', scriptList.length + ' archivos')
    : (fail('c. JS propio', jsProblems.length + ' problema(s)'), jsProblems.slice(0, 12).forEach((p) => console.log('           - ' + p)));
  if (baseline && baseline.scriptSha256) {
    hashProblems.length === 0 ? pass('a. hashes del resto de scripts == baseline', Object.keys(baseline.scriptSha256).length + ' archivos')
      : (downgrade('a. hashes del resto de scripts == baseline', hashProblems.length + ' diferencia(s)'), hashProblems.slice(0, 12).forEach((p) => console.log('           - ' + p)));
  }

  /* ---- d: cabeceras (solo live) ---- */
  if (LIVE) {
    for (const name of PAGES) {
      const pi = pageInfo[name];
      if (!pi) continue;
      const h = pi.headers;
      const probs = [];
      if (!h['strict-transport-security']) probs.push('falta Strict-Transport-Security');
      if (String(h['x-content-type-options'] || '').toLowerCase() !== 'nosniff') probs.push('falta X-Content-Type-Options: nosniff');
      const csp = h['content-security-policy'];
      if (!csp) probs.push('falta Content-Security-Policy ENFORZADO (solo Report-Only no cuenta)');
      else {
        const dir = csp.split(';').map((s) => s.trim()).find((s) => /^script-src\s/i.test(s));
        const toks = dir ? dir.split(/\s+/).slice(1) : [];
        if (!dir) probs.push('CSP sin script-src');
        else if (!(toks.length === 1 && toks[0] === "'self'")) probs.push("script-src distinto de 'self': " + dir);
      }
      probs.length === 0 ? pass('d. cabeceras ' + name, 'HSTS + nosniff + CSP script-src \'self\'')
        : downgrade('d. cabeceras ' + name, probs.join('; '));
    }
  }

  /* ---- e: Mercado Pago ---- */
  if (MP) {
    let dataPath = path.join(ROOT, PAGOS_DATA);
    let tmp = null;
    if (LIVE) {
      if (dataFile.missing) { warn('e. Mercado Pago', 'omitido: pagos-data.js no esta desplegado'); dataPath = null; }
      else { tmp = path.join(os.tmpdir(), 'pagos-data.live.' + process.pid + '.js'); fs.writeFileSync(tmp, dataFile.buf); dataPath = tmp; }
    }
    if (dataPath) {
      console.log('   (consultando Mercado Pago; tarda ~20 s)');
      const r = spawnSync(process.execPath, [path.join(__dirname, 'verify-pay-links.js')], {
        env: Object.assign({}, process.env, { PAGOS_DATA: dataPath }), encoding: 'utf8', timeout: 300000
      });
      const out = (r.stdout || '') + (r.stderr || '');
      const tail = out.trim().split(/\r?\n/).slice(-3).join(' | ');
      if (process.env.CHECK_SITE_VERBOSE) console.log(out);
      r.status === 0 ? pass('e. Mercado Pago (monto y beneficiario)', tail) : fail('e. Mercado Pago (monto y beneficiario)', tail + ' (detalle: node tools/verify-pay-links.js)');
      if (r.status !== 0) out.split(/\r?\n/).filter((l) => /FALLA|ERROR/.test(l)).slice(0, 10).forEach((l) => console.log('           ' + l.slice(0, 160)));
    }
    if (tmp) try { fs.unlinkSync(tmp); } catch (e) { /* ignorar */ }
  }

  /* ---- resumen ---- */
  const count = (s) => results.filter((r) => r.status === s).length;
  console.log('\n' + '='.repeat(70));
  console.log('RESUMEN  modo ' + mode);
  console.log('  PASS: ' + count('PASS') + '   WARN: ' + count('WARN') + '   FAIL: ' + count('FAIL'));
  results.filter((r) => r.status !== 'PASS').forEach((r) => console.log('  ' + r.status.padEnd(5) + r.check + (r.detail ? ' - ' + r.detail.slice(0, 110) : '')));
  console.log('='.repeat(70));
  if (count('FAIL')) { console.log('RESULTADO: FAIL (codigo de salida 1). NO envies clientes a pagar hasta resolverlo.'); process.exit(1); }
  console.log('RESULTADO: OK' + (count('WARN') ? ' (con avisos)' : ''));
}

main().catch((e) => { console.error('Error fatal:', e && e.stack || e); process.exit(2); });
