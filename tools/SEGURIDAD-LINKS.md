# Seguridad de los links de pago (guía para la dueña del sitio)

Objetivo: que nadie pueda cambiar un link de Mercado Pago ni el WhatsApp que recibe los comprobantes, y que si alguien lo intenta, **los pagos se desactiven solos** y nos enteremos rápido. Si algo falla, el botón "Agendar consulta" (WhatsApp) sigue funcionando.

Cómo funciona, en corto:
- Los links viven solo en `assets/js/pagos-data.js`. `servicios.html` carga los scripts con **SRI** (`integrity="sha384-..."`): si un solo byte cambia, el navegador no los ejecuta, los botones "Pagar y reservar" desaparecen y se muestra "El pago en línea no está disponible por el momento" (a los 3 s).
- Una **CSP** (`script-src 'self'`) bloquea scripts inyectados o de terceros.
- `tools/check-site.js` compara todo contra `tools/baseline.json` (hashes, links, número de WhatsApp, hosts permitidos).

## a) Despliegue real (Git + cPanel) después de CUALQUIER cambio

El repositorio **es** `public_html` (cPanel › Git Version Control). Todo archivo versionado y no ignorado queda público en el servidor tras el pull.

**Cómo se trabaja en la práctica:** la dueña NO usa terminal ni comandos de git. Todo el trabajo técnico se hace desde Claude Code en la PC (editar, verificar, commit y push). En cPanel solo se pulsan botones. Los comandos de abajo los ejecuta Claude (o quien mantenga el sitio); se dejan como referencia técnica.

Pasos:

1. *(Claude, en la PC)* `node tools/update-sri.js` (recalcula los hashes SRI en `servicios.html` y sube el `?v=N` de los scripts de pago si cambiaron).
2. *(Claude)* `node tools/check-site.js --local`. Si se cambió un link, precio o número **a propósito**, antes `node tools/check-site.js --update-baseline` y revisar el cambio (`git diff tools/baseline.json`). Nunca correrlo "para que pase".
3. *(Claude)* `git add` / `git commit` / `git push`. El hook `tools/githooks/pre-push` corre `update-sri --check` y `check-site --local` y **bloquea el push** si algo falla.
4. *(Dueña, en cPanel)* **Git Version Control** › tu repositorio › **Manage** › pestaña **Pull or Deploy** › **Update from Remote**. Después, si el botón está habilitado, **Deploy HEAD Commit** (el `.cpanel.yml` del repo no copia nada: el repositorio ya es `public_html`, así que el deploy solo confirma el estado).
5. *(Dueña)* Si ves que algo sigue viejo, mira si cPanel tiene un icono **Cloudflare** para purgar la caché; si no, pide a **soporte de PHSPERU** que purgue la caché de Cloudflare (no hay acceso a Cloudflare). Para cambios normales no hace falta: ver la regla de versiones en la sección b.
6. *(Dueña avisa a Claude)* "Ya actualicé": Claude corre `node tools/check-site.js --live --mp` y reporta. Debe dar **0 FAIL** y sin avisos "NOT DEPLOYED".

Notas:
- **Hook del push** (local a la copia de la PC, no viaja con el repo): `git config core.hooksPath tools/githooks`. Desactivar: `git config --unset core.hooksPath`.
- **Si "Update from Remote" muestra un error** (por ejemplo "local changes would be overwritten"), significa que en el servidor hay un archivo modificado o sin versionar que choca con los entrantes. **No hace falta terminal**: haz una captura o copia el texto rojo del error y pásaselo a Claude; se decide qué hacer (normalmente basta ajustar o borrar ese archivo desde cPanel › **Administrador de archivos** o preparar los archivos para subirlos a mano). No borres nada a ciegas: un cambio inexplicable en el servidor puede ser una intrusión (ver sección e).
- **Rollback**: en tu PC `git revert <commit>` + `git push`, luego Update from Remote (y, si hace falta verlo ya, purga de caché vía cPanel/soporte PHSPERU, ver sección b).
- `.gitattributes` marca `assets/js/*.js` y `assets/vendor/*` como `-text`: Git no convierte saltos de línea, así los bytes del servidor son idénticos a los hasheados (SRI y baseline). No lo quites.
- **Exposición pública**: `tools/`, `.gitattributes` y `.gitignore` llegan al servidor, pero `tools/.htaccess` y `.htaccess` los bloquean (403/404). `.well-known/security.txt` debe seguir público. Si el repo de GitHub es público, `tools/baseline.json` y estos documentos también lo son: mantén el repo **privado** o acéptalo.
- **`.git` dentro de `public_html` debe seguir bloqueado**: `/.git/HEAD` responde 403/404 (verificado en vivo: 403). Claude lo comprueba tras cada despliegue con una petición a `https://puraestetica.com/.git/HEAD`.
- Subida manual (solo si Update from Remote falla y hay que usar el Administrador de archivos de cPanel): subir en modo **BINARIO** (el modo ASCII cambia los saltos de línea, rompe el SRI y desactiva los pagos; es por diseño). `tools/build-deploy.ps1` (opcional/legado) genera una carpeta `dist\` con solo los archivos del sitio para ese caso.

## b) Hosting PHSPERU, Cloudflare y caché

El dominio y el hosting están en **PHSPERU**. Delante del sitio hay una capa de **Cloudflare** (las respuestas dicen `Server: cloudflare`), pero **la dueña no tiene acceso a Cloudflare**: no podemos purgar su caché, desactivar Rocket Loader, cambiar el modo SSL ni crear Transform Rules. Solo controlamos los archivos del origen (HTML, `.htaccess`, assets).

- **Regla de versiones (cache busting)**: `.htaccess` sirve los assets con `Cache-Control: max-age=31536000` (1 año) y el HTML con `no-store`. Por eso, **todo asset que cambie y mantenga su misma URL** (CSS, JS, imágenes, videos) puede verse viejo hasta un año en navegadores **y** en el borde de Cloudflare. Solución: subir su `?v=N` en el HTML (`styles.css?v=4` → `?v=5`) o, si se carga por `@import`/`import`, en esa ruta (p. ej. `@import 'components.css?v=4'` en `main.css`, y `main.css?v=N` en las 7 páginas). Si el archivo es nuevo o cambia de nombre no hace falta. El HTML siempre llega fresco, así que cambiar el número ahí basta.
- **Scripts de pago**: `node tools/update-sri.js` lo hace solo: si cambia el hash de `pagos-data.js` o `pagos.js`, reescribe el `integrity` **y** sube en 1 el `?v=N` de esa etiqueta. Si nada cambió, no toca nada (`--check` nunca escribe).
- **Rocket Loader**: los dos scripts de pago llevan `data-cfasync="false"`, que le indica a Cloudflare que no los reescriba ni difiera (si lo hiciera, el SRI fallaría y los pagos se desactivarían). No hace falta configurar nada en Cloudflare.
- **CSP enforzada**: bloquea lo que Cloudflare inyecta en el borde (el *beacon* de Web Analytics y el script de detección de bots/JavaScript Detections). Solo se ven avisos inofensivos en la consola; no afecta al sitio. La ofuscación de correos (`/cdn-cgi/...`) sigue funcionando. `check-site --live` los tolera.
- **Purgar caché tras un despliegue** (solo si hay un cambio grande que debe verse ya): revisa si cPanel tiene un icono **Cloudflare** y purga desde ahí; si no, escribe a soporte de PHSPERU pidiendo "purgar la caché de Cloudflare de puraestetica.com". Con la regla de versiones rara vez es necesario.
- Pide a PHSPERU que mantengan HTTPS activo (el `.htaccess` ya envía HSTS).

## c) Hosting

- Activar **2FA** en el panel del hosting y usar contraseñas únicas y largas.
- Eliminar las cuentas FTP que no uses (el despliegue es por Git; si subes a mano, solo SFTP).
- Opcional: poner permisos de solo lectura a los archivos de pagos desde cPanel › Administrador de archivos › clic derecho › **Change Permissions** (`444` en `assets/js/pagos-data.js` y `assets/js/pagos.js`). Si lo haces y "Update from Remote" da error al actualizarlos, vuelve a `644`, actualiza y regresa a `444`.
- Revisar de vez en cuando los archivos nuevos o modificados en el servidor.

## d) Mercado Pago

- **2FA** activo en la cuenta.
- Activar las **notificaciones de pago** (correo/app) para ver cada cobro.
- Revisar la actividad **cada semana**: montos y cobros que no reconozcas.
- Nunca compartir el access token ni las credenciales; si se filtran, regenerarlas.

## e) Si `check-site` falla o los botones desaparecen sin razón

1. **No mandes a clientes a pagar** y no despaches pedidos nuevos hasta aclararlo.
2. Pide a Claude que restaure el último commit bueno conocido (`git revert` + push), luego **Update from Remote** en cPanel, y pide purgar la caché (icono Cloudflare en cPanel o soporte PHSPERU). En cPanel › **Administrador de archivos** revisa si hay archivos modificados o desconocidos (fechas recientes) en `public_html` y pásale la lista a Claude.
3. **Cambia todas las credenciales**: hosting/SFTP/cPanel (PHSPERU), Mercado Pago, correo.
4. Revisa en Mercado Pago la actividad reciente y los cobros que no correspondan.
5. Avisa a tus clientes **solo desde el WhatsApp oficial** (984 266 0085) y pídeles que ignoren cualquier otro enlace.
6. Vuelve a correr `check-site --live --mp` para confirmar que quedó limpio.

(Si el fallo ocurre justo después de desplegar: los pagos fallan **cerrados** por diseño, o sea que desaparecen en vez de arriesgarse. Corre `node tools/check-site.js --live` y compara los hashes: las causas habituales son una caché vieja de `pagos*.js` (¿se subió el `?v=N`? `update-sri.js` lo hace solo), una transformación del borde de Cloudflare que altere los bytes (pide a PHSPERU que purgue o revise), o, si subiste a mano, modo ASCII de FTP: vuelve a subir en binario.)

## f) Revisión programada (semanal)

Programa `node tools/check-site.js --live --mp` una vez por semana. En Windows (Programador de tareas), lunes 08:00:

```
schtasks /Create /SC WEEKLY /D MON /ST 08:00 /TN "PuraEstetica check-site" /TR "cmd /c cd /d D:\TRABAJO\PAGINAS WEB\WEB-PURAESTETICA && node tools\check-site.js --live --mp >> check-site.log 2>&1"
```

Revisa `check-site.log`: debe terminar con `RESULTADO: OK`. Hay un ejemplo de GitHub Actions (en comentarios) al inicio de `tools/check-site.js`.

## g) Pasar la CSP completa de "solo reportar" a "enforzada"

Hoy `.htaccess` tiene dos políticas: la parcial **enforzada** (`script-src 'self'`...) y la completa en **Report-Only** (no bloquea, solo avisa en la consola del navegador).

1. Navega todo el sitio unos días (incluido el modal de pagos y el mapa de contacto) con la consola abierta y confirma que **no aparecen avisos** de "Content Security Policy".
2. En `.htaccess`, cambia `Content-Security-Policy-Report-Only` por `Content-Security-Policy` en la línea larga (la que empieza con `default-src 'self'`). Como ya existe otra cabecera `Content-Security-Policy`, puedes fusionar ambas en una sola, conservando `frame-ancestors 'self'`.
3. Despliega (push + Update from Remote; el HTML es `no-store`, así que el cambio de `.htaccess` aplica de inmediato) y vuelve a navegar. Si algo se rompe, regresa a Report-Only.
