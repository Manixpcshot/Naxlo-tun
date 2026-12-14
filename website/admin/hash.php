<?php
/**
 * One-shot helper: print a password_hash() for the panel config.
 *
 * Open this page, submit a password, copy the hash into config.php —
 * then DELETE THIS FILE from the host. The panel nags while it exists.
 * The password travels only in this POST body; nothing is logged here.
 */
session_start();
$hash = '';
if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $password = isset($_POST['password']) ? $_POST['password'] : '';
    $again = isset($_POST['again']) ? $_POST['again'] : '';
    if ($password === '' || strlen($password) < 8) {
        $hash = 'ERROR: at least eight characters';
    } elseif ($password !== $again) {
        $hash = 'ERROR: the two passwords differ';
    } else {
        $hash = password_hash($password, PASSWORD_DEFAULT);
    }
}
?><!doctype html>
<html lang="fa" dir="rtl">
<head><meta charset="utf-8"><title>ساخت هش | Naxlo admin</title>
<style>body{font:16px/1.8 system-ui,sans-serif;background:#07090f;color:#e8ecf4;display:grid;place-items:center;min-height:100vh;margin:0}form{background:#10141d;border:1px solid #232a38;border-radius:14px;padding:22px;width:min(420px,92vw)}input{width:100%;margin:8px 0;background:#0b0e15;color:#e8ecf4;border:1px solid #232a38;border-radius:10px;padding:9px 12px;font:inherit}button{font:inherit;font-weight:700;border:0;border-radius:999px;padding:9px 22px;background:#22d3ee;color:#04121a;cursor:pointer}code{display:block;direction:ltr;text-align:left;word-break:break-all;background:#0b0e15;border:1px solid #232a38;border-radius:10px;padding:10px;margin-top:12px}</style>
</head>
<body>
<form method="post">
  <b>ساخت هش رمز پنل</b>
  <input type="password" name="password" placeholder="رمز تازه" autocomplete="new-password">
  <input type="password" name="again" placeholder="تکرار رمز" autocomplete="new-password">
  <button type="submit">ساخت هش</button>
  <?php if ($hash !== ''): ?><code><?= htmlspecialchars($hash, ENT_QUOTES, 'UTF-8') ?></code>
  <p style="font-size:.85rem;color:#98a2b3">این هش را در config.php بگذارید و سپس hash.php را از هاست حذف کنید.</p><?php endif; ?>
</form>
</body>
</html>
