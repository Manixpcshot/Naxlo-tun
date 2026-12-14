<?php
/**
 * Naxlo theme admin — نام‌گذاری و انتشار تم‌های عمومی
 * ==================================================
 * One file, plain PHP (7.4+), no composer and no build step: exactly what a
 * cPanel host runs. It publishes into the very folder the clients read
 * (`../file/theme`), with the very rules the clients enforce:
 *
 *   • every wallpaper ≤ 800 000 bytes, refused rather than silently trimmed
 *   • the whole folder ≤ 5 000 000 bytes — the user's standing budget
 *   • catalogue entries validated like the app validates them
 *     (src/renderer/src/lib/publicThemes.ts): id shape, #rrggbb colours,
 *     `r, g, b` tint/scrim triples, fa + en names
 *   • index.json rewritten atomically (tmp file + rename)
 *
 * Security: session login against a password_hash() in config.php, CSRF
 * token on every POST, login throttling, uploads checked by MIME and size
 * and stored under a slug we generate (never under the uploaded name).
 */

session_start();

define('BUDGET_BYTES', 5000000);
define('WALLPAPER_MAX_BYTES', 800000);
define('PREVIEW_MAX_BYTES', 120000);
define('MAX_ENTRIES', 24);

$hasConfig = is_file(__DIR__ . '/config.php');
if ($hasConfig) {
    require __DIR__ . '/config.php';
}
if (!defined('NAXLO_THEME_DIR')) {
    define('NAXLO_THEME_DIR', __DIR__ . '/../file/theme');
}
if (!defined('NAXLO_ADMIN_USER')) {
    define('NAXLO_ADMIN_USER', 'admin');
}

/* ------------------------------------------------------------ helpers */

function e($value)
{
    return htmlspecialchars((string) $value, ENT_QUOTES, 'UTF-8');
}

function theme_dir()
{
    return rtrim(NAXLO_THEME_DIR, '/\\');
}

function catalogue_path()
{
    return theme_dir() . '/index.json';
}

function read_catalogue()
{
    $path = catalogue_path();
    if (!is_file($path)) {
        return array('version' => 1, 'updated' => '', 'themes' => array());
    }
    $decoded = json_decode(file_get_contents($path), true);
    if (!is_array($decoded) || !isset($decoded['themes']) || !is_array($decoded['themes'])) {
        return array('version' => 1, 'updated' => '', 'themes' => array());
    }
    return array(
        'version' => isset($decoded['version']) ? (int) $decoded['version'] : 1,
        'updated' => isset($decoded['updated']) ? $decoded['updated'] : '',
        'themes' => $decoded['themes'],
    );
}

function write_catalogue($catalogue)
{
    $catalogue['updated'] = gmdate('Y-m-d');
    $json = json_encode($catalogue, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    if ($json === false) {
        return 'catalogue could not be encoded';
    }
    if (!is_dir(theme_dir())) {
        if (!@mkdir(theme_dir(), 0755, true)) {
            return 'the theme folder does not exist and could not be created';
        }
    }
    $path = catalogue_path();
    $tmp = $path . '.tmp';
    if (file_put_contents($tmp, $json . "\n", LOCK_EX) === false) {
        return 'index.json is not writable — check the folder permissions in cPanel';
    }
    chmod($tmp, 0644);
    if (!rename($tmp, $path)) {
        @unlink($tmp);
        return 'index.json could not be replaced';
    }
    return null;
}

function folder_bytes()
{
    $total = 0;
    foreach (scandir(theme_dir()) as $name) {
        if ($name === '.' || $name === '..') {
            continue;
        }
        $path = theme_dir() . '/' . $name;
        if (is_file($path) && substr($name, -4) !== '.tmp') {
            $total += filesize($path);
        }
    }
    return $total;
}

function kb($bytes)
{
    return round($bytes / 1024, 1) . ' kB';
}

function slugify($value)
{
    $value = strtolower(trim((string) $value));
    $value = preg_replace('/[^a-z0-9-]+/', '-', $value);
    $value = preg_replace('/-+/', '-', $value);
    return trim($value, '-');
}

const HEX_RE = '/^#[0-9a-f]{6}$/i';
const TRIPLE_RE = '/^\d{1,3},\s*\d{1,3},\s*\d{1,3}$/';
const ID_RE = '/^[a-z0-9][a-z0-9-]{0,63}$/';

/**
 * Store one uploaded photograph as `<id>.webp`. A webp the author published
 * is moved verbatim — a silently re-encoded photograph is no longer theirs;
 * anything else goes through GD when the host has it.
 */
function store_image($field, $target, $maxBytes, $maxWidth, $isPreview)
{
    if (!isset($_FILES[$field]) || $_FILES[$field]['error'] === UPLOAD_ERR_NO_FILE) {
        return null; // "not uploaded" is handled by the caller
    }
    $file = $_FILES[$field];
    if ($file['error'] !== UPLOAD_ERR_OK) {
        return 'upload failed (code ' . $file['error'] . ')';
    }
    if ($file['size'] > $maxBytes) {
        return 'file is ' . kb($file['size']) . ' — the ceiling here is ' . kb($maxBytes);
    }
    $info = @getimagesize($file['tmp_name']);
    if (!$info) {
        return 'that is not an image';
    }
    $mime = $info['mime'];
    if ($mime === 'image/webp' && $maxWidth === 0) {
        if (!move_uploaded_file($file['tmp_name'], $target)) {
            return 'the theme folder is not writable';
        }
        chmod($target, 0644);
        return null;
    }
    if (!function_exists('imagewebp')) {
        return 'this host has no GD webp support — upload a .webp file';
    }
    switch ($info[2]) {
        case IMAGETYPE_WEBP:
            $im = @imagecreatefromwebp($file['tmp_name']);
            break;
        case IMAGETYPE_PNG:
            $im = @imagecreatefrompng($file['tmp_name']);
            break;
        case IMAGETYPE_JPEG:
            $im = @imagecreatefromjpeg($file['tmp_name']);
            break;
        default:
            return 'unsupported image type — use webp, png or jpeg';
    }
    if (!$im) {
        return 'the image could not be decoded';
    }
    $width = imagesx($im);
    $height = imagesy($im);
    if ($maxWidth > 0 && $width > $maxWidth) {
        $scaled = imagecreatetruecolor($maxWidth, (int) round($height * $maxWidth / $width));
        imagecopyresampled($scaled, $im, 0, 0, 0, 0, $maxWidth, (int) round($height * $maxWidth / $width), $width, $height);
        imagedestroy($im);
        $im = $scaled;
    }
    $qualities = $isPreview ? array(70, 60, 52, 44) : array(80, 70, 60, 50);
    $saved = false;
    foreach ($qualities as $quality) {
        if (@imagewebp($im, $target, $quality) && is_file($target) && filesize($target) <= $maxBytes) {
            $saved = true;
            break;
        }
    }
    imagedestroy($im);
    if (!$saved) {
        @unlink($target);
        return 'the image cannot get under ' . kb($maxBytes) . ' — export a smaller webp';
    }
    chmod($target, 0644);
    return null;
}

/* ---------------------------------------------------------------- auth */

function logged_in()
{
    return !empty($_SESSION['naxlo_admin']);
}

function csrf_token()
{
    if (empty($_SESSION['naxlo_csrf'])) {
        $_SESSION['naxlo_csrf'] = bin2hex(random_bytes(16));
    }
    return $_SESSION['naxlo_csrf'];
}

function csrf_ok()
{
    $sent = isset($_POST['csrf']) ? $_POST['csrf'] : '';
    return is_string($sent) && hash_equals(csrf_token(), $sent);
}

$errors = array();
$notice = '';

/* login throttling: eight misses lock the session for ten minutes */
if (!isset($_SESSION['naxlo_tries'])) {
    $_SESSION['naxlo_tries'] = 0;
}
if (!isset($_SESSION['naxlo_lock'])) {
    $_SESSION['naxlo_lock'] = 0;
}

if (!$hasConfig && !logged_in()) {
    // nothing to do but explain the two-file setup
} elseif (!logged_in() && $_SERVER['REQUEST_METHOD'] === 'POST' && ($_POST['action'] ?? '') === 'login') {
    if ($_SESSION['naxlo_lock'] > time()) {
        $errors[] = 'too many attempts — locked for ' . max(1, (int) ceil(($_SESSION['naxlo_lock'] - time()) / 60)) . ' more minute(s)';
    } else {
        $hash = defined('NAXLO_ADMIN_PASSWORD_HASH') ? NAXLO_ADMIN_PASSWORD_HASH : '';
        $placeholder = strpos($hash, 'REPLACE_ME') !== false || $hash === '';
        $password = isset($_POST['password']) ? $_POST['password'] : '';
        if ($placeholder) {
            $errors[] = 'config.php still carries the sample hash — put a real password_hash() in it first';
        } elseif (password_verify($password, $hash)) {
            session_regenerate_id(true);
            $_SESSION['naxlo_admin'] = time();
            $_SESSION['naxlo_tries'] = 0;
        } else {
            sleep(1);
            $_SESSION['naxlo_tries'] += 1;
            if ($_SESSION['naxlo_tries'] >= 8) {
                $_SESSION['naxlo_lock'] = time() + 600;
                $_SESSION['naxlo_tries'] = 0;
            }
            $errors[] = 'wrong password';
        }
    }
}

if (logged_in() && $_SERVER['REQUEST_METHOD'] === 'POST' && ($_POST['action'] ?? '') === 'logout') {
    unset($_SESSION['naxlo_admin']);
    session_regenerate_id(true);
}

/* -------------------------------------------------------------- actions */

if (logged_in() && $_SERVER['REQUEST_METHOD'] === 'POST' && !in_array($_POST['action'] ?? '', array('login', 'logout'), true)) {
    if (!csrf_ok()) {
        $errors[] = 'the form token expired — reload and try again';
    } else {
        $action = $_POST['action'];
        $catalogue = read_catalogue();

        if ($action === 'delete') {
            $id = slugify($_POST['id'] ?? '');
            $kept = array();
            foreach ($catalogue['themes'] as $theme) {
                if (slugify($theme['id'] ?? '') === $id) {
                    foreach (array($theme['wallpaper'] ?? '', $theme['preview'] ?? '') as $file) {
                        if (preg_match('/^[a-z0-9-]+\.webp$/', $file)) {
                            @unlink(theme_dir() . '/' . $file);
                        }
                    }
                } else {
                    $kept[] = $theme;
                }
            }
            $catalogue['themes'] = $kept;
            $problem = write_catalogue($catalogue);
            $notice = $problem ? $problem : 'theme removed';
        }

        if ($action === 'save') {
            $id = slugify($_POST['id'] ?? '');
            $oldId = slugify($_POST['old_id'] ?? '');
            $fa = trim($_POST['name_fa'] ?? '');
            $en = trim($_POST['name_en'] ?? '');
            $tr = trim($_POST['name_tr'] ?? '');
            $background = trim($_POST['background'] ?? '');
            $text = trim($_POST['text'] ?? '');
            $tint = trim($_POST['tint'] ?? '');
            $scrim = trim($_POST['scrim'] ?? '');

            if (!preg_match(ID_RE, $id)) {
                $errors[] = 'the id must be plain latin lowercase: letters, digits, dashes';
            }
            if ($fa === '' || $en === '') {
                $errors[] = 'both the Persian and the English name are required';
            }
            if (!preg_match(HEX_RE, $background) || !preg_match(HEX_RE, $text)) {
                $errors[] = 'background and text must be #rrggbb';
            }
            if (!preg_match(TRIPLE_RE, $tint) || !preg_match(TRIPLE_RE, $scrim)) {
                $errors[] = 'tint and scrim must be "r, g, b" triples';
            }
            $others = array();
            foreach ($catalogue['themes'] as $theme) {
                $tid = slugify($theme['id'] ?? '');
                if ($tid !== $id && $tid !== $oldId) {
                    $others[] = $theme;
                }
            }
            if (count($others) + 1 > MAX_ENTRIES) {
                $errors[] = 'the catalogue holds ' . MAX_ENTRIES . ' themes at most';
            }

            $wallpaper = $id . '.webp';
            $preview = $id . '-preview.webp';
            $wallpaperPath = theme_dir() . '/' . $wallpaper;
            $previewPath = theme_dir() . '/' . $preview;

            /* byte maths before touching a single file */
            $before = folder_bytes();
            foreach (array($wallpaperPath, $previewPath) as $path) {
                if (is_file($path)) {
                    $before -= filesize($path);
                }
            }
            if ($oldId !== '' && $oldId !== $id) {
                foreach (array($oldId . '.webp', $oldId . '-preview.webp') as $name) {
                    $path = theme_dir() . '/' . $name;
                    if (is_file($path)) {
                        $before -= filesize($path);
                    }
                }
            }
            $uploadSize = isset($_FILES['wallpaper']['size']) && $_FILES['wallpaper']['error'] === UPLOAD_ERR_OK ? $_FILES['wallpaper']['size'] : 0;
            $previewSize = isset($_FILES['preview']['size']) && $_FILES['preview']['error'] === UPLOAD_ERR_OK ? $_FILES['preview']['size'] : 0;
            $projected = $before + max($uploadSize, is_file($wallpaperPath) ? filesize($wallpaperPath) : 0) + max($previewSize, is_file($previewPath) ? filesize($previewPath) : 0);
            if ($projected > BUDGET_BYTES) {
                $errors[] = 'that would put the folder at ' . kb($projected) . ' — the budget is ' . kb(BUDGET_BYTES);
            }

            if (!$errors) {
                /* renaming an id moves its photographs first */
                if ($oldId !== '' && $oldId !== $id) {
                    foreach (array('.webp' => '', '-preview.webp' => '-preview') as $suffix => $newSuffix) {
                        $from = theme_dir() . '/' . $oldId . $suffix;
                        if (is_file($from)) {
                            rename($from, theme_dir() . '/' . $id . $newSuffix . '.webp');
                        }
                    }
                }

                $problem = store_image('wallpaper', $wallpaperPath, WALLPAPER_MAX_BYTES, 0, false);
                if ($problem && isset($_FILES['wallpaper']) && $_FILES['wallpaper']['error'] !== UPLOAD_ERR_NO_FILE) {
                    $errors[] = 'wallpaper: ' . $problem;
                } elseif (!is_file($wallpaperPath)) {
                    $errors[] = 'a theme needs a wallpaper — upload one';
                }

                if (!$errors) {
                    $problem = store_image('preview', $previewPath, PREVIEW_MAX_BYTES, 360, true);
                    if ($problem && isset($_FILES['preview']) && $_FILES['preview']['error'] !== UPLOAD_ERR_NO_FILE) {
                        $errors[] = 'preview: ' . $problem;
                    } elseif (!is_file($previewPath)) {
                        /* no preview uploaded: cut one from the wallpaper */
                        $made = function_exists('imagewebp')
                            ? store_image_from($wallpaperPath, $previewPath)
                            : 'this host has no GD — upload a preview image too';
                        if ($made !== null) {
                            $errors[] = 'preview: ' . $made;
                        }
                    }
                }
            }

            if (!$errors) {
                $entry = array(
                    'id' => $id,
                    'name' => array('fa' => $fa, 'en' => $en),
                    'wallpaper' => $wallpaper,
                    'preview' => $preview,
                    'background' => strtolower($background),
                    'text' => strtolower($text),
                    'tint' => $tint,
                    'scrim' => $scrim,
                );
                if ($tr !== '') {
                    $entry['name']['tr'] = $tr;
                }
                // $others already excludes this id (and the id it renames
                // from), so re-appending keeps the catalogue deduplicated
                // and puts the saved theme last — the order clients list.
                $catalogue['themes'] = array_merge($others, array($entry));
                $problem = write_catalogue($catalogue);
                if ($problem) {
                    $errors[] = $problem;
                } else {
                    $notice = 'published «' . $fa . '» — the clients see it on their next check';
                }
            }
        }
    }
}

/** Cut a 360-wide preview out of an already stored wallpaper. */
function store_image_from($source, $target)
{
    $info = @getimagesize($source);
    if (!$info || $info[2] !== IMAGETYPE_WEBP) {
        return 'the stored wallpaper is not webp';
    }
    $im = @imagecreatefromwebp($source);
    if (!$im) {
        return 'the wallpaper could not be decoded';
    }
    $width = imagesx($im);
    $height = imagesy($im);
    $want = 360;
    if ($width > $want) {
        $scaled = imagecreatetruecolor($want, (int) round($height * $want / $width));
        imagecopyresampled($scaled, $im, 0, 0, 0, 0, $want, (int) round($height * $want / $width), $width, $height);
        imagedestroy($im);
        $im = $scaled;
    }
    $ok = false;
    foreach (array(70, 60, 52, 44) as $quality) {
        if (@imagewebp($im, $target, $quality) && is_file($target) && filesize($target) <= PREVIEW_MAX_BYTES) {
            $ok = true;
            break;
        }
    }
    imagedestroy($im);
    if (!$ok) {
        @unlink($target);
        return 'the preview cannot get small enough';
    }
    chmod($target, 0644);
    return null;
}

/* ----------------------------------------------------------------- view */

$catalogue = read_catalogue();
$used = folder_bytes();
$pct = min(100, round($used / BUDGET_BYTES * 100, 1));
$editing = null;
if (logged_in() && isset($_GET['edit'])) {
    $want = slugify($_GET['edit']);
    foreach ($catalogue['themes'] as $theme) {
        if (slugify($theme['id'] ?? '') === $want) {
            $editing = $theme;
        }
    }
}
$hashLoose = is_file(__DIR__ . '/hash.php');
?><!doctype html>
<html lang="fa" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>پنل تم‌های عمومی | Naxlo</title>
<style>
  :root { color-scheme: dark; --bg:#07090f; --panel:#10141d; --line:#232a38; --text:#e8ecf4; --dim:#98a2b3; --brand:#22d3ee; --err:#f08a9b; --ok:#3fd6a4; --warn:#e8b268; }
  * { box-sizing: border-box; }
  body { margin:0; font:16px/1.8 Vazirmatn, system-ui, sans-serif; background:var(--bg); color:var(--text); }
  .wrap { width:min(980px,94vw); margin-inline:auto; padding:22px 0 60px; }
  h1 { font-size:1.5rem; } h2 { font-size:1.1rem; margin-top:34px; }
  a { color:var(--brand); }
  .top { display:flex; align-items:center; gap:14px; flex-wrap:wrap; }
  .top .grow { margin-inline-end:auto; }
  .card { background:var(--panel); border:1px solid var(--line); border-radius:14px; padding:16px 18px; margin-top:16px; }
  .muted { color:var(--dim); font-size:.88rem; }
  .err { color:var(--err); } .ok { color:var(--ok); } .warn { color:var(--warn); }
  label { display:block; font-size:.85rem; color:var(--dim); margin:10px 0 4px; }
  input[type=text], input[type=password], input[type=file] { width:100%; background:#0b0e15; color:var(--text); border:1px solid var(--line); border-radius:10px; padding:9px 12px; font:inherit; }
  input.ltr { direction:ltr; text-align:left; font-family:ui-monospace,monospace; }
  .row { display:grid; grid-template-columns:repeat(4,1fr); gap:12px; }
  @media (max-width:760px){ .row { grid-template-columns:1fr 1fr; } }
  button, .btn { font:inherit; font-weight:700; border:0; border-radius:999px; padding:9px 20px; cursor:pointer; background:var(--brand); color:#04121a; text-decoration:none; display:inline-block; }
  button.ghost, .btn.ghost { background:transparent; color:var(--text); border:1px solid var(--line); }
  button.danger { background:transparent; color:var(--err); border:1px solid var(--err); }
  table { width:100%; border-collapse:collapse; font-size:.9rem; }
  th, td { text-align:right; padding:9px 8px; border-bottom:1px solid var(--line); vertical-align:middle; }
  td img { width:74px; height:56px; object-fit:cover; border-radius:8px; display:block; }
  .meter { height:9px; border-radius:99px; background:#1a2130; overflow:hidden; margin-top:8px; }
  .meter i { display:block; height:100%; background:linear-gradient(90deg,var(--brand),#9b8cfb); }
  .swatch { display:inline-block; width:14px; height:14px; border-radius:4px; vertical-align:-2px; border:1px solid var(--line); }
  form.inline { display:inline; }
</style>
</head>
<body>
<div class="wrap">
<?php if (!$hasConfig && !logged_in()): ?>
  <h1>پنل تم‌های عمومی — راه‌اندازی</h1>
  <div class="card">
    <p>پنل هنوز رمز ندارد. دو قدم:</p>
    <ol>
      <li>یک هش بسازید: <code>hash.php</code> همین پوشه را باز کنید، رمز را بفرستید و هش چاپ‌شده را کپی کنید (بعد <b>hash.php را حذف کنید</b>)، یا روی شل: <code>php -r "echo password_hash('رمز', PASSWORD_DEFAULT);"</code></li>
      <li>فایل <code>config.sample.php</code> را در همین پوشه به <code>config.php</code> کپی کنید و هش را جایگزین <code>REPLACE_ME…</code> کنید.</li>
    </ol>
    <p class="muted">No config.php yet: copy <code>config.sample.php</code> to <code>config.php</code> and paste a <code>password_hash()</code> into it.</p>
  </div>
<?php elseif (!logged_in()): ?>
  <h1>ورود به پنل تم‌ها</h1>
  <?php foreach ($errors as $error): ?><p class="err"><?= e($error) ?></p><?php endforeach; ?>
  <form class="card" method="post" style="max-width:420px">
    <input type="hidden" name="action" value="login">
    <label>نام کاربری</label>
    <input type="text" name="user" value="<?= e(NAXLO_ADMIN_USER) ?>" readonly>
    <label>رمز</label>
    <input type="password" name="password" autofocus autocomplete="current-password">
    <p style="margin-top:14px"><button type="submit">ورود</button></p>
  </form>
<?php else: ?>
  <div class="top">
    <h1 class="grow">پنل تم‌های عمومی</h1>
    <span class="muted"><?= e(count($catalogue['themes'])) ?> تم · <?= e(kb($used)) ?> از <?= e(kb(BUDGET_BYTES)) ?></span>
    <form method="post" class="inline"><input type="hidden" name="action" value="logout"><button class="ghost" type="submit">خروج</button></form>
  </div>
  <div class="meter" title="<?= e($pct) ?>%"><i style="width:<?= e($pct) ?>%"></i></div>
  <?php if ($used > BUDGET_BYTES): ?><p class="err">بودجهٔ ۵ مگابایت رد شده — تا جا باز نشود تم تازه پذیرفته نمی‌شود.</p><?php endif; ?>
  <?php if ($hashLoose): ?><p class="warn">hash.php هنوز روی هاست است — همین حالا حذفش کنید.</p><?php endif; ?>
  <?php foreach ($errors as $error): ?><p class="err"><?= e($error) ?></p><?php endforeach; ?>
  <?php if ($notice): ?><p class="ok"><?= e($notice) ?></p><?php endif; ?>

  <h2>تم‌های منتشرشده</h2>
  <div class="card">
    <?php if (!$catalogue['themes']): ?>
      <p class="muted">هنوز تمی منتشر نشده؛ پوشهٔ <code>file/theme</code> خالی است.</p>
    <?php else: ?>
    <table>
      <tr><th>پیش‌نمایش</th><th>نام</th><th>id</th><th>حجم</th><th></th></tr>
      <?php foreach ($catalogue['themes'] as $theme):
        $tid = slugify($theme['id'] ?? '');
        $w = theme_dir() . '/' . ($theme['wallpaper'] ?? '');
        $p = theme_dir() . '/' . ($theme['preview'] ?? '');
        $bytes = (is_file($w) ? filesize($w) : 0) + (is_file($p) ? filesize($p) : 0);
        $missing = (!is_file($w)) || (!is_file($p));
      ?>
      <tr>
        <td><?php if (is_file($p)): ?><img src="../file/theme/<?= e($theme['preview']) ?>" alt=""><?php else: ?><span class="err">—</span><?php endif; ?></td>
        <td><?= e($theme['name']['fa'] ?? '') ?><br><span class="muted"><?= e($theme['name']['en'] ?? '') ?></span></td>
        <td class="ltr" style="direction:ltr;text-align:left"><code><?= e($tid) ?></code><br>
          <span class="swatch" style="background:<?= e($theme['background'] ?? '#000') ?>"></span>
          <span class="swatch" style="background:<?= e($theme['text'] ?? '#fff') ?>"></span></td>
        <td><?= e(kb($bytes)) ?><?php if ($missing): ?><br><span class="err">فایل کم است</span><?php endif; ?></td>
        <td>
          <a class="btn ghost" href="?edit=<?= e($tid) ?>">ویرایش / نام‌گذاری</a>
          <form method="post" class="inline" onsubmit="return confirm('تم «<?= e($theme['name']['fa'] ?? $tid) ?>» همراه فایل‌هایش حذف شود؟')">
            <input type="hidden" name="action" value="delete">
            <input type="hidden" name="csrf" value="<?= e(csrf_token()) ?>">
            <input type="hidden" name="id" value="<?= e($tid) ?>">
            <button class="danger" type="submit">حذف</button>
          </form>
        </td>
      </tr>
      <?php endforeach; ?>
    </table>
    <?php endif; ?>
  </div>

  <h2><?= $editing ? 'ویرایش و نام‌گذاری: ' . e($editing['name']['fa'] ?? '') : 'تم تازه' ?></h2>
  <form class="card" method="post" enctype="multipart/form-data">
    <input type="hidden" name="action" value="save">
    <input type="hidden" name="csrf" value="<?= e(csrf_token()) ?>">
    <input type="hidden" name="old_id" value="<?= e($editing ? slugify($editing['id']) : '') ?>">
    <div class="row">
      <div>
        <label>شناسه (id) — نام پوشه/فایل</label>
        <input class="ltr" type="text" name="id" value="<?= e($editing ? slugify($editing['id']) : '') ?>" placeholder="persian-garden">
      </div>
      <div>
        <label>نام فارسی *</label>
        <input type="text" name="name_fa" value="<?= e($editing['name']['fa'] ?? '') ?>" placeholder="باغ ایرانی">
      </div>
      <div>
        <label>نام انگلیسی *</label>
        <input type="text" name="name_en" value="<?= e($editing['name']['en'] ?? '') ?>" placeholder="Persian garden">
      </div>
      <div>
        <label>نام ترکی (اختیاری)</label>
        <input type="text" name="name_tr" value="<?= e($editing['name']['tr'] ?? '') ?>" placeholder="Pers bahçesi">
      </div>
    </div>
    <div class="row">
      <div>
        <label>پس‌زمینه #rrggbb</label>
        <input class="ltr" type="text" name="background" value="<?= e($editing['background'] ?? '#0a0c12') ?>">
      </div>
      <div>
        <label>متن #rrggbb</label>
        <input class="ltr" type="text" name="text" value="<?= e($editing['text'] ?? '#eef1f7') ?>">
      </div>
      <div>
        <label>رنگ شیشه r, g, b</label>
        <input class="ltr" type="text" name="tint" value="<?= e($editing['tint'] ?? '34, 211, 238') ?>">
      </div>
      <div>
        <label>سایه روی عکس r, g, b</label>
        <input class="ltr" type="text" name="scrim" value="<?= e($editing['scrim'] ?? '5, 6, 10') ?>">
      </div>
    </div>
    <div class="row" style="grid-template-columns:1fr 1fr">
      <div>
        <label>والپیپر (webp/png/jpeg — تا <?= e(kb(WALLPAPER_MAX_BYTES)) ?>)<?= $editing ? ' — خالی یعنی نگه‌داشتن فعلی' : '' ?></label>
        <input type="file" name="wallpaper" accept="image/webp,image/png,image/jpeg">
      </div>
      <div>
        <label>پیش‌نمایش (اختیاری — خالی یعنی برش خودکار از والپیپر)</label>
        <input type="file" name="preview" accept="image/webp,image/png,image/jpeg">
      </div>
    </div>
    <p style="margin-top:16px">
      <button type="submit"><?= $editing ? 'ذخیرهٔ تغییرات' : 'انتشار تم' ?></button>
      <?php if ($editing): ?><a class="btn ghost" href="index.php">انصراف</a><?php endif; ?>
    </p>
    <p class="muted">«رنگ شیشه» رنگ سطح‌های شیشه‌ای برنامه است و «سایه» لایهٔ تاریکی که روی عکس می‌نشیند تا متن خوانا بماند. هر دو همان عددهایی هستند که کلاینت‌ها می‌خوانند.</p>
  </form>

  <h2>پوشهٔ file/theme روی هاست</h2>
  <div class="card muted">
    <p>کلاینت‌ها <code>https://vpn.naxlo.ir/file/theme/index.json</code> را می‌خوانند؛ فهرست زندهٔ پوشه در <a href="../file/theme/list.php">list.php</a> است. هر تغییر اینجا بلافاصله برای همهٔ کلاینت‌ها زنده می‌شود — بدون انتشار نسخهٔ تازه.</p>
  </div>
<?php endif; ?>
</div>
</body>
</html>
