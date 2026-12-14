<?php
/**
 * Naxlo theme admin — configuration.
 *
 * Copy this file to `config.php` (same folder) and put your own password
 * hash in it. Generate the hash without ever typing the password into a
 * URL: open `hash.php` in this folder once, submit the password there,
 * paste the printed hash below, then DELETE `hash.php` from the host.
 *
 *   or from any shell / cPanel terminal:
 *   php -r "echo password_hash('your-password', PASSWORD_DEFAULT), PHP_EOL;"
 *
 * The panel refuses to log anybody in while this sample is the only
 * config present, and it nags until `hash.php` is gone.
 */

/** password_hash() output for the panel password. Required. */
define('NAXLO_ADMIN_PASSWORD_HASH', '$2y$10$REPLACE_ME_WITH_A_REAL_PASSWORD_HASH');

/** Login name shown on the form. Cosmetic — the hash is what protects. */
define('NAXLO_ADMIN_USER', 'admin');

/**
 * Where the published catalogue lives, relative to this folder.
 * The default is the folder the clients read: ../file/theme
 */
define('NAXLO_THEME_DIR', __DIR__ . '/../file/theme');
