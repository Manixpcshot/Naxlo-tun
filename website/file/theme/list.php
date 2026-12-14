<?php
/**
 * Naxlo public themes — folder listing endpoint.
 *
 *   GET https://vpn.naxlo.ir/file/theme/list.php
 *
 * Reads the folder it lives in and answers with what is actually on
 * disk next to the published catalogue: every `.webp` with its size,
 * the catalogue entries, and the running total against the project's
 * standing budget (the whole theme system stays under five
 * megabytes). The admin panel uses it as its source of truth; the
 * clients keep reading the static `index.json` so a PHP failure can
 * never take the theme section down.
 *
 * Read-only and public on purpose: it exposes nothing but file names
 * and byte counts. Plain PHP, no framework, no composer — cPanel.
 */

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-cache, must-revalidate');
header('X-Content-Type-Options: nosniff');
header('Access-Control-Allow-Origin: *');

/** Same numbers the clients enforce (src/renderer/src/lib/publicThemes.ts). */
define('BUDGET_BYTES', 5000000);
define('WALLPAPER_MAX_BYTES', 800000);

$dir = __DIR__;

$files = array();
$imageBytes = 0;
foreach (scandir($dir) as $name) {
    if ($name === '.' || $name === '..') {
        continue;
    }
    $path = $dir . DIRECTORY_SEPARATOR . $name;
    if (!is_file($path)) {
        continue;
    }
    $size = filesize($path);
    $entry = array('name' => $name, 'size' => $size);
    if (substr($name, -5) === '.webp') {
        $entry['kind'] = (substr($name, -12) === '-preview.webp') ? 'preview' : 'wallpaper';
        $imageBytes += $size;
    } elseif ($name === 'index.json') {
        $entry['kind'] = 'catalogue';
    } else {
        $entry['kind'] = 'other';
    }
    $files[] = $entry;
}

$themes = array();
$catalogue = null;
$cataloguePath = $dir . DIRECTORY_SEPARATOR . 'index.json';
if (is_file($cataloguePath)) {
    $decoded = json_decode(file_get_contents($cataloguePath), true);
    if (is_array($decoded)) {
        $catalogue = array(
            'version' => isset($decoded['version']) ? (int) $decoded['version'] : null,
            'updated' => isset($decoded['updated']) ? $decoded['updated'] : null,
        );
        if (isset($decoded['themes']) && is_array($decoded['themes'])) {
            $themes = $decoded['themes'];
        }
    }
}

/* Flag entries whose files are missing or over the per-file ceiling, so a
   hand-edited catalogue cannot quietly ship a broken theme. */
$byName = array();
foreach ($files as $file) {
    $byName[$file['name']] = $file['size'];
}
foreach ($themes as $index => $theme) {
    $wallpaper = isset($theme['wallpaper']) ? $theme['wallpaper'] : '';
    $preview = isset($theme['preview']) ? $theme['preview'] : '';
    $themes[$index]['missing'] = array_values(array_filter(array(
        isset($byName[$wallpaper]) ? null : $wallpaper,
        isset($byName[$preview]) ? null : $preview,
    )));
    $themes[$index]['oversize'] = (isset($byName[$wallpaper]) && $byName[$wallpaper] > WALLPAPER_MAX_BYTES);
}

$total = $imageBytes + (is_file($cataloguePath) ? filesize($cataloguePath) : 0);

echo json_encode(array(
    'ok' => true,
    'budget' => array(
        'bytes' => BUDGET_BYTES,
        'used' => $total,
        'wallpaperMax' => WALLPAPER_MAX_BYTES,
        'within' => $total <= BUDGET_BYTES,
    ),
    'catalogue' => $catalogue,
    'themes' => $themes,
    'files' => $files,
), JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
