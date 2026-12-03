<?php
/**
 * ESTADO: DESACTIVADO a nivel de servidor.
 * El formulario de contacto solo usa WhatsApp (assets/js/forms.js abre wa.me), asi que este
 * endpoint no se usa y .htaccess lo bloquea (<Files "contact-handler.php"> ... Deny from all).
 *
 * Para reactivarlo:
 *   1. Quitar el bloque <Files "contact-handler.php"> de .htaccess.
 *   2. En contacto.html volver a poner action="forms/contact-handler.php" method="POST" en el
 *      <form class="contact-form"> y adaptar forms.js (hoy hace preventDefault y abre WhatsApp).
 *   3. Anadir un CAPTCHA (requiere claves) y confirmar SPF/DKIM/DMARC de puraestetica.com.
 */

/**
 * Contact Handler — Pura Estética
 * Recibe el formulario de contacto, valida y envía email.
 *
 * Nota: el formulario del sitio abre WhatsApp desde JS; este endpoint queda
 * endurecido por si se vuelve a usar (Origin, topes, límite por IP, sin CRLF).
 */

declare(strict_types=1);

@ini_set('display_errors', '0');

header('Content-Type: application/json; charset=UTF-8');
header('X-Content-Type-Options: nosniff');

function respond(int $status, array $payload): void
{
    http_response_code($status);
    echo json_encode($payload, JSON_UNESCAPED_UNICODE);
    exit;
}

/** Quita saltos de línea y tabuladores (evita inyección de cabeceras) y recorta. */
function clean_line(mixed $value, int $max): string
{
    $value = is_string($value) ? $value : '';
    $value = trim((string) preg_replace('/[\r\n\t]+/', ' ', $value));
    $value = (string) preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/', '', $value);
    return mb_substr($value, 0, $max, 'UTF-8');
}

/** Texto multilínea: normaliza saltos, quita control y recorta. */
function clean_text(mixed $value, int $max): string
{
    $value = is_string($value) ? $value : '';
    $value = str_replace(["\r\n", "\r"], "\n", $value);
    $value = (string) preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/', '', $value);
    return mb_substr(trim($value), 0, $max, 'UTF-8');
}

// ── Sólo POST ────────────────────────────────────────────
if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    header('Allow: POST');
    respond(405, ['success' => false, 'message' => 'Método no permitido.']);
}

// ── Origin / Referer (lista blanca) ──────────────────────
$allowedHosts = ['puraestetica.com', 'www.puraestetica.com'];
$source = $_SERVER['HTTP_ORIGIN'] ?? ($_SERVER['HTTP_REFERER'] ?? '');
$sourceHost = is_string($source) && $source !== '' ? parse_url($source, PHP_URL_HOST) : null;
if (!is_string($sourceHost) || !in_array(strtolower($sourceHost), $allowedHosts, true)) {
    respond(403, ['success' => false, 'message' => 'Solicitud no permitida.']);
}

// ── Honeypot anti-spam (respuesta genérica) ──────────────
if (!empty($_POST['_honeypot'])) {
    respond(200, ['success' => true, 'message' => 'Mensaje enviado correctamente.']);
}

// ── Límite por IP: máx. 5 envíos por hora (fail-open) ────
function rate_limited(string $ip, int $max = 5, int $window = 3600): bool
{
    $dir = sys_get_temp_dir();
    if (!is_dir($dir) || !is_writable($dir)) {
        return false;
    }
    $file = $dir . DIRECTORY_SEPARATOR . 'pura_rl_' . hash('sha256', $ip) . '.json';
    $now = time();
    $hits = [];
    $raw = @file_get_contents($file);
    if (is_string($raw) && $raw !== '') {
        $decoded = json_decode($raw, true);
        if (is_array($decoded)) {
            foreach ($decoded as $t) {
                if (is_int($t) && $t > $now - $window) {
                    $hits[] = $t;
                }
            }
        }
    }
    if (count($hits) >= $max) {
        return true;
    }
    $hits[] = $now;
    @file_put_contents($file, json_encode($hits), LOCK_EX);
    return false;
}

$ip = (string) ($_SERVER['REMOTE_ADDR'] ?? '');
if (rate_limited($ip)) {
    header('Retry-After: 3600');
    respond(429, ['success' => false, 'message' => 'Demasiados intentos. Intenta más tarde.']);
}

// ── Sanitizar y validar (sin htmlspecialchars: el correo es texto plano) ──
$nombre      = clean_line($_POST['nombre']      ?? '', 100);
$telefono    = clean_line($_POST['telefono']    ?? '', 30);
$email       = clean_line($_POST['email']       ?? '', 254);
$tratamiento = clean_line($_POST['tratamiento'] ?? '', 100);
$mensaje     = clean_text($_POST['mensaje']     ?? '', 2000);

$errors = [];

if ($nombre === '')                                   $errors[] = 'Nombre requerido.';
if ($telefono === '' || mb_strlen($telefono) < 8)     $errors[] = 'Teléfono inválido.';
if (!filter_var($email, FILTER_VALIDATE_EMAIL))       $errors[] = 'Email inválido.';
if ($mensaje === '')                                  $errors[] = 'Mensaje requerido.';

if (!empty($errors)) {
    respond(422, ['success' => false, 'errors' => $errors]);
}

// ── Enviar email ─────────────────────────────────────────
$to      = 'puraestetica.cancun@gmail.com';
$subject = mb_encode_mimeheader('Nueva consulta desde puraestetica.com — ' . $nombre, 'UTF-8', 'B', "\r\n");

$body = "Nueva solicitud de contacto desde puraestetica.com\n\n"
      . "Nombre:       {$nombre}\n"
      . "Teléfono:     {$telefono}\n"
      . "Email:        {$email}\n"
      . "Tratamiento:  {$tratamiento}\n\n"
      . "Mensaje:\n{$mensaje}\n\n"
      . "---\n"
      . "Enviado desde: puraestetica.com\n";

$headers  = "From: noreply@puraestetica.com\r\n";
$headers .= "Reply-To: {$email}\r\n";
$headers .= "MIME-Version: 1.0\r\n";
$headers .= "Content-Type: text/plain; charset=UTF-8\r\n";
$headers .= "Content-Transfer-Encoding: 8bit";

if (mail($to, $subject, $body, $headers)) {
    respond(200, ['success' => true, 'message' => 'Mensaje enviado correctamente.']);
}

respond(500, ['success' => false, 'message' => 'Error al enviar. Intenta de nuevo.']);
