#!/usr/bin/env node
/*
 * verify-pay-links.js — verificacion periodica de los links de pago (anti-manipulacion).
 *
 * Uso (desde la raiz del sitio, sin dependencias, Node 18+):
 *     node tools/verify-pay-links.js
 *
 * Que hace:
 *  1. Carga assets/js/pagos-data.js en un sandbox (vm) y toma cada option.url / option.precio.
 *  2. Comprueba que cada URL cumpla la lista blanca https://mpago.la/<5-12 alfanumericos>.
 *  3. Hace GET a cada link (User-Agent Mozilla/5.0, 0.4 s entre peticiones), lee og:title
 *     ("Paga $ X a Pura Estetica") y og:description (concepto).
 *  4. Exige: monto == option.precio y beneficiario == "Pura Estetica".
 *  5. Imprime una tabla y termina con codigo != 0 si hay discrepancias o links inaccesibles.
 *
 * Ejecutalo despues de cada despliegue y de forma periodica (p. ej. semanal). Solo lectura.
 * La descripcion (concepto) se muestra como informacion; si no coincide con el nombre/etiqueta
 * se marca "?" pero no falla (el concepto puede redactarse distinto).
 * Opcional: PAGOS_DATA=ruta/a/pagos-data.js para apuntar a otro archivo.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const https = require('https');

const DATA_FILE = process.env.PAGOS_DATA ||
  path.join(__dirname, '..', 'assets', 'js', 'pagos-data.js');
const MERCHANT = 'Pura Estetica';
const URL_RE = /^https:\/\/mpago\.la\/[A-Za-z0-9]{5,12}$/;
const DELAY_MS = 400;
const UA = 'Mozilla/5.0 (compatible; PuraEsteticaLinkCheck/1.0)';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function loadData() {
  const sandbox = { window: {} };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(DATA_FILE, 'utf8'), sandbox, { timeout: 2000 });
  const data = sandbox.window.PURA_PAGOS;
  if (!data || !data.servicios) throw new Error('PURA_PAGOS no encontrado en ' + DATA_FILE);
  return data;
}

function get(url, hops = 0) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'es-MX' }, timeout: 15000 }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && hops < 5) {
        res.resume();
        const next = new URL(res.headers.location, url).toString();
        return resolve(get(next, hops + 1));
      }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { if (body.length < 400000) body += c; });
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

function decode(s) {
  return s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)));
}

function meta(html, prop) {
  const tags = html.match(/<meta[^>]+>/gi) || [];
  for (const t of tags) {
    if (new RegExp('property=["\']' + prop + '["\']', 'i').test(t)) {
      const m = /content=(["'])(.*?)\1/is.exec(t);
      if (m) return decode(m[2]).trim();
    }
  }
  return '';
}

const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

async function main() {
  const data = loadData();
  const rows = [];
  Object.keys(data.servicios).forEach((slug) => {
    data.servicios[slug].opciones.forEach((o) => rows.push({ slug, service: data.servicios[slug].nombre, option: o }));
  });

  let failures = 0;
  const out = [];
  for (let i = 0; i < rows.length; i++) {
    const { slug, service, option } = rows[i];
    const rec = { id: slug + '/' + option.id, url: option.url, expected: option.precio, got: '-', merchant: '-', concept: '-', status: 'OK' };
    try {
      if (!URL_RE.test(String(option.url))) throw new Error('URL fuera de la lista blanca');
      const res = await get(option.url);
      if (res.status !== 200) throw new Error('HTTP ' + res.status);
      const title = meta(res.body, 'og:title');
      const desc = meta(res.body, 'og:description');
      const m = /^Paga\s*\$\s*([\d.,]+)\s+a\s+(.+)$/i.exec(title);
      if (!m) throw new Error('og:title inesperado: "' + title + '"');
      const amount = Number(m[1].replace(/,/g, ''));
      rec.got = amount;
      rec.merchant = m[2].trim();
      rec.concept = desc || '-';
      const problems = [];
      if (amount !== option.precio) problems.push('MONTO');
      if (rec.merchant !== MERCHANT) problems.push('BENEFICIARIO');
      if (problems.length) rec.status = 'FALLA ' + problems.join('+');
      else if (desc && ![service, option.label].some((t) => norm(desc).includes(norm(t)) || norm(t).includes(norm(desc)))) rec.status = 'OK?';
    } catch (e) {
      rec.status = 'ERROR ' + e.message;
    }
    if (rec.status.startsWith('FALLA') || rec.status.startsWith('ERROR')) failures++;
    out.push(rec);
    if (i < rows.length - 1) await sleep(DELAY_MS);
  }

  const pad = (v, n) => String(v).padEnd(n).slice(0, n);
  console.log(pad('opcion', 38) + pad('url', 26) + pad('esperado', 9) + pad('MP', 7) + pad('beneficiario', 14) + pad('concepto', 34) + 'estado');
  out.forEach((r) => console.log(pad(r.id, 38) + pad(r.url, 26) + pad(r.expected, 9) + pad(r.got, 7) + pad(r.merchant, 14) + pad(r.concept, 34) + r.status));
  console.log('\nTotal: ' + out.length + ' | Fallas/errores: ' + failures + ' | Marcados "?" (concepto distinto): ' + out.filter((r) => r.status === 'OK?').length);
  if (failures) {
    console.error('VERIFICACION FALLIDA: revisa los links marcados.');
    process.exit(1);
  }
  console.log('TODOS LOS LINKS VERIFICADOS.');
}

main().catch((e) => { console.error('Error fatal:', e.message); process.exit(2); });
