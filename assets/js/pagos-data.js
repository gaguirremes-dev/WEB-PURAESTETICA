/* ============================================================
   PAGOS DATA — Pura Estética
   Fuente única de verdad de los enlaces de pago de Mercado Pago.
   Script clásico (no módulo): funciona también desde file://.
   Cada URL, precio y concepto fue verificado contra lo que
   Mercado Pago publica en cada enlace.
   ============================================================ */
(function () {
  'use strict';

  var EVAL_ESPECIALISTA = 'Sujeto a evaluación previa de la especialista.';
  var EVAL_MEDICA = 'Sujeto a evaluación médica previa.';

  window.PURA_PAGOS = {
    whatsapp: '529842660085',
    currency: 'MXN',
    servicios: {

      /* ── Tratamientos faciales ─────────────────────────── */
      'hidraface-premium': {
        nombre: 'Hidraface Premium',
        nota: EVAL_ESPECIALISTA,
        opciones: [
          { id: 'unico', label: 'Hidraface Premium', detalle: 'Facial de hidrodermoabrasión', precio: 850, url: 'https://mpago.la/2eRCeA6' }
        ]
      },
      'hidraface-luxury': {
        nombre: 'Hidraface Luxury',
        nota: EVAL_ESPECIALISTA,
        opciones: [
          { id: 'unico', label: 'Hidraface Luxury', detalle: 'Facial con hidrodermoabrasión y peeling químico', precio: 1400, url: 'https://mpago.la/1Evp3bo' }
        ]
      },
      'cutis-porcelana': {
        nombre: 'Cutis de Porcelana',
        nota: EVAL_ESPECIALISTA,
        opciones: [
          { id: 'unico', label: 'Cutis de Porcelana', detalle: 'Tratamiento facial de renovación celular', precio: 1500, url: 'https://mpago.la/217u3mz' }
        ]
      },
      'pdrn-facial': {
        nombre: 'PDRN de Salmón (facial)',
        nota: EVAL_ESPECIALISTA,
        opciones: [
          { id: 'unico', label: 'PDRN de salmón facial', detalle: 'Dermapen con PDRN de salmón, mascarilla hidratante y terapia LED', precio: 1200, url: 'https://mpago.la/1Y1qTqz' }
        ]
      },
      'diamond-glow': {
        nombre: 'Diamond Glow',
        nota: EVAL_ESPECIALISTA,
        opciones: [
          { id: 'unico', label: 'Diamond Glow', detalle: 'Tratamiento facial', precio: 1400, url: 'https://mpago.la/1SGvS84' }
        ]
      },
      'pura-glow': {
        nombre: 'Pura Glow',
        nota: EVAL_ESPECIALISTA,
        opciones: [
          { id: 'unico', label: 'Pura Glow', detalle: 'Tratamiento facial', precio: 1400, url: 'https://mpago.la/28HSMBy' }
        ]
      },

      /* ── Ácido hialurónico ─────────────────────────────── */
      'aumento-labios': {
        nombre: 'Aumento de Labios',
        nota: EVAL_MEDICA,
        opciones: [
          { id: 'yvoire', label: 'Yvoire', detalle: 'Aumento de labios con ácido hialurónico Yvoire', precio: 4000, url: 'https://mpago.la/2Auvggj' },
          { id: 'restylane-aliaxin-belotero', label: 'Restylane, Aliaxin o Belotero', detalle: 'Aumento de labios con ácido hialurónico de una de estas marcas', precio: 8000, url: 'https://mpago.la/1nBeLoG' }
        ]
      },
      'rinomodelacion': {
        nombre: 'Rinomodelación',
        nota: EVAL_MEDICA,
        opciones: [
          { id: 'yvoire', label: 'Yvoire', detalle: 'Rinomodelación con ácido hialurónico Yvoire', precio: 4000, url: 'https://mpago.la/2ebm3H1' },
          { id: 'restylane-aliaxin-belotero', label: 'Restylane, Aliaxin o Belotero', detalle: 'Rinomodelación con ácido hialurónico de una de estas marcas', precio: 8000, url: 'https://mpago.la/2JP4RQg' }
        ]
      },
      'armonizacion-facial': {
        nombre: 'Armonización Facial',
        nota: EVAL_MEDICA,
        opciones: [
          { id: 'unico', label: '3 jeringas de ácido hialurónico', detalle: 'Armonización facial', precio: 12000, url: 'https://mpago.la/2mYercH' }
        ]
      },
      'rinolips': {
        nombre: 'Rinolips',
        nota: EVAL_MEDICA,
        opciones: [
          { id: 'unico', label: 'Rinolips', detalle: 'Rinomodelación y aumento de labios', precio: 8000, url: 'https://mpago.la/1PaNWoK' }
        ]
      },
      'aumento-gluteos': {
        nombre: 'Aumento de Glúteos',
        nota: EVAL_MEDICA,
        opciones: [
          { id: '4-frascos', label: '4 frascos', detalle: 'Ácido hialurónico en glúteos', precio: 35000, url: 'https://mpago.la/2Qunhvk' },
          { id: '8-frascos', label: '8 frascos', detalle: 'Ácido hialurónico en glúteos', precio: 60000, url: 'https://mpago.la/1a7BxGB' }
        ]
      },

      /* ── Anti-Age ──────────────────────────────────────── */
      'bioestimuladores': {
        nombre: 'Bioestimuladores de Colágeno',
        nota: EVAL_MEDICA,
        opciones: [
          { id: 'radiesse', label: 'Radiesse', detalle: 'Bioestimulador de colágeno', precio: 8500, url: 'https://mpago.la/1ZYV6Xv' },
          { id: 'juvelook', label: 'Juvelook', detalle: 'Bioestimulador de colágeno', precio: 9500, url: 'https://mpago.la/33NGCVH' },
          { id: 'profhilo', label: 'Profhilo', detalle: 'Bioestimulador', precio: 9500, url: 'https://mpago.la/2tgbZtz' },
          { id: 'profhilo-structura', label: 'Profhilo Structura', detalle: 'Bioestimulador', precio: 11000, url: 'https://mpago.la/1mSzGMy' }
        ]
      },
      'botox': {
        nombre: 'Botox',
        nota: EVAL_MEDICA,
        precioTexto: '$100 MXN por unidad (Dysport)',
        aviso: 'El número de unidades lo define la especialista en tu valoración. Si necesitas pagar más de una, escríbenos por WhatsApp.',
        opciones: [
          { id: 'unidad', label: 'Pagar 1 unidad ($100)', detalle: 'Botox marca Dysport · $100 por unidad', precio: 100, url: 'https://mpago.la/289wL4r' }
        ]
      },
      'nctf-ha-135': {
        nombre: 'NCTF HA 135',
        nota: EVAL_MEDICA,
        opciones: [
          { id: 'por-zona', label: 'Por zona', detalle: 'Ojeras o labios', precio: 3000, url: 'https://mpago.la/2JHUYbp' },
          { id: 'rostro-completo', label: 'Rostro completo', detalle: 'NCTF HA 135', precio: 4500, url: 'https://mpago.la/2stk5Ds' }
        ]
      },
      'pdrn-antiage': {
        nombre: 'PDRN de Salmón (Anti-Age)',
        nota: EVAL_MEDICA,
        opciones: [
          { id: 'unico', label: 'PDRN de salmón Mesoestetic', detalle: 'Tratamiento anti-age', precio: 3000, url: 'https://mpago.la/1GTY1WW' }
        ]
      },
      'exosomas': {
        nombre: 'Exosomas',
        nota: EVAL_MEDICA,
        opciones: [
          { id: 'capillary', label: 'Capillary', detalle: 'Exosomas AGF Capillary', precio: 4200, url: 'https://mpago.la/1zgcvp9' },
          { id: 'regenerativo', label: 'Regenerativo', detalle: 'Exosomas AGF Regenerativo', precio: 4200, url: 'https://mpago.la/1GBAXyh' },
          { id: 'pink-despigmentante', label: 'Pink despigmentante', detalle: 'Exosomas AGF Pink despigmentante', precio: 4200, url: 'https://mpago.la/1EbVpmk' },
          { id: 'biomask', label: 'Biomask', detalle: 'Exosomas AGF Biomask para cicatrices y heridas', precio: 4200, url: 'https://mpago.la/2uMJUrY' }
        ]
      },
      'laser-co2': {
        nombre: 'Láser CO2',
        nota: EVAL_MEDICA,
        opciones: [
          { id: 'por-zona', label: 'Por zona', detalle: 'Láser CO2 fraccionado', precio: 2500, url: 'https://mpago.la/26CSiv7' },
          { id: 'rostro-completo', label: 'Rostro completo', detalle: 'Láser CO2 fraccionado', precio: 3500, url: 'https://mpago.la/1x93SYa' }
        ]
      },

      /* ── Tratamientos corporales ───────────────────────── */
      'hidrolipoescultura': {
        nombre: 'Hidrolipoescultura',
        nota: EVAL_MEDICA,
        opciones: [
          { id: 'unico', label: '6 sesiones (reductor)', detalle: 'Hidrolipoescultura', precio: 5500, url: 'https://mpago.la/2RqB7Ki' }
        ]
      },
      'enzimas': {
        nombre: 'Enzimas',
        nota: EVAL_MEDICA,
        opciones: [
          { id: 'unico', label: '3 sesiones + radiofrecuencia', detalle: 'Enzimas recombinadas', precio: 5200, url: 'https://mpago.la/1UdEJou' }
        ]
      },
      'maderoterapia-drenaje': {
        nombre: 'Maderoterapia y Drenaje Linfático',
        nota: EVAL_MEDICA,
        opciones: [
          { id: 'unico', label: 'Por zona y sesión', detalle: 'Maderoterapia + drenaje linfático', precio: 900, url: 'https://mpago.la/1riqfuD' }
        ]
      },

      /* ── Depilación láser ──────────────────────────────── */
      'depilacion-cuerpo-completo': {
        nombre: 'Depilación Láser Cuerpo Completo',
        nota: EVAL_ESPECIALISTA,
        opciones: [
          { id: 'cuerpo-6', label: '6 sesiones', detalle: 'Cuerpo completo', precio: 23300, url: 'https://mpago.la/1G2v4aR' },
          { id: 'cuerpo-12', label: '12 sesiones', detalle: 'Cuerpo completo', precio: 38900, url: 'https://mpago.la/2tS8EeF' }
        ]
      },
      'depilacion-corporal': {
        nombre: 'Depilación Láser Corporal',
        nota: EVAL_ESPECIALISTA,
        opciones: [
          { id: 'axilas', grupo: 'Por zona (1 sesión)', label: 'Axilas', detalle: '1 sesión', precio: 400, url: 'https://mpago.la/1vUPWnM' },
          { id: 'bikini', grupo: 'Por zona (1 sesión)', label: 'Bikini', detalle: '1 sesión', precio: 400, url: 'https://mpago.la/2VoQo8o' },
          { id: 'brasilera', grupo: 'Por zona (1 sesión)', label: 'Brasilera', detalle: 'Pelvis y ano · 1 sesión', precio: 800, url: 'https://mpago.la/2SzqMH7' },
          { id: 'gluteos', grupo: 'Por zona (1 sesión)', label: 'Glúteos', detalle: '1 sesión', precio: 800, url: 'https://mpago.la/2ZAKwML' },
          { id: 'abdomen', grupo: 'Por zona (1 sesión)', label: 'Abdomen completo', detalle: '1 sesión', precio: 1000, url: 'https://mpago.la/1siLbvz' },
          { id: 'antebrazo', grupo: 'Por zona (1 sesión)', label: 'Antebrazo', detalle: '1 sesión', precio: 600, url: 'https://mpago.la/2UbU6uY' },
          { id: 'brazos-completos', grupo: 'Por zona (1 sesión)', label: 'Brazos completos', detalle: '1 sesión', precio: 1000, url: 'https://mpago.la/2EHh6QF' },
          { id: 'muslo', grupo: 'Por zona (1 sesión)', label: 'Muslo', detalle: '1 sesión', precio: 900, url: 'https://mpago.la/1Zf8a33' },
          { id: 'pantorrillas', grupo: 'Por zona (1 sesión)', label: 'Pantorrillas', detalle: '1 sesión', precio: 600, url: 'https://mpago.la/1sJyvLP' },
          { id: 'piernas-completas', grupo: 'Por zona (1 sesión)', label: 'Piernas completas', detalle: '1 sesión', precio: 1000, url: 'https://mpago.la/17usWyA' }
        ]
      },
      'depilacion-facial': {
        nombre: 'Depilación Láser Facial',
        nota: EVAL_ESPECIALISTA,
        opciones: [
          { id: 'bozo', label: 'Bozo', detalle: '1 sesión', precio: 300, url: 'https://mpago.la/2NYFJo6' },
          { id: 'patilla', label: 'Patilla', detalle: '1 sesión', precio: 300, url: 'https://mpago.la/1wr4qaK' },
          { id: 'nuca', label: 'Nuca', detalle: '1 sesión', precio: 300, url: 'https://mpago.la/1Eixcty' },
          { id: 'rostro-completo', label: 'Rostro completo', detalle: '1 sesión', precio: 1000, url: 'https://mpago.la/2eXN2Jv' }
        ]
      }
    }
  };
})();
