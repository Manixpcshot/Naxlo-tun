# Naxlo 1.20.5 — an update you can argue with / به‌روزرسانی‌ای که می‌شود با آن بحث کرد

Until now "automatic update" meant one thing: on launch Naxlo asked GitHub for
`releases/latest`, started downloading whatever came back, and restarted itself
six seconds later. There was no way to read what changed, no way to say "not
this one", no way to keep a beta out — or to let one in. This release splits the
updater in two: a **policy** that decides what may be offered, and the
**mechanics** that fetch, verify and install it.

تا الآن «به‌روزرسانی خودکار» فقط یک معنا داشت: هنگام شروع، ناکسلو از گیت‌هاب
`releases/latest` را می‌پرسید، هرچه برمی‌گشت را دانلود می‌کرد و شش ثانیه بعد
خودش را دوباره راه‌اندازی می‌کرد. راهی نبود برای خواندنِ اینکه چه عوض شده، راهی
نبود برای گفتنِ «این یکی نه»، و راهی نبود برای بیرون نگه‌داشتنِ یک نسخهٔ آزمایشی —
یا راه دادنِ آن. این انتشار به‌روزرسان را دو تکه می‌کند: یک **سیاست** که تصمیم
می‌گیرد چه چیزی پیشنهاد شود، و یک **مکانیزم** که آن را می‌گیرد، اعتبارسنجی و نصب
می‌کند.

---

## English

### 1. Two channels, and the choice is yours

`Settings → Automatic updates → Update channel`:

- **Stable** (the default) offers final releases only. A pre-release in the
  repository is invisible to it.
- **Beta** also offers pre-releases, so a build tagged `v1.21.0-beta.1` reaches
  the people who asked for it and nobody else.

The channel is not a label on a button: it decides which manifest electron-updater
reads (`latest.yml` or `beta.yml`), and the release workflow now marks a suffixed
tag as a GitHub pre-release and uploads **every** manifest it built rather than
only `latest.yml`. A beta-channel user with no beta published still resolves the
stable manifest instead of failing on a file that does not exist.

### 2. «Skip this version»

An offer you do not want now gets a second button. Skipping stores exactly that
version (`updateSkippedVersion`) and the check stops offering it — but it is a
skip, not a mute: the moment something **newer** than the skipped release
appears, that one is offered, because turning down 1.21.0 is not a promise to
stay on 1.20.4 forever. The skipped release stays visible in the panel with an
**«Offer it again»** button, so the choice can always be taken back, and only a
real version can be stored there: a hand-edited `settings.json` saying
`"latest"` or `"1.20"` is dropped rather than silencing every future check.

### 3. The offer says what it is

The panel now carries the release itself, not just a number:

| Field | Where it comes from |
| --- | --- |
| Version, and a **Pre-release** badge | the feed, through the channel policy |
| **What's new** — the notes for *your* language, as readable text | the release body: `## فارسی` for Persian, `## English` otherwise (Turkish reads English); markdown reduced to plain text, fenced commands dropped |
| Installer **size** | this platform's own asset — `Naxlo-Setup-*.exe` on Windows, the AppImage/deb on Linux, the dmg on macOS; never a portable build, a checksum, a blockmap or an APK |
| **Published** date | the release timestamp |
| **Last checked** | «5 minutes ago», on every check however it started |
| Bytes and **speed** while downloading | electron-updater's progress |

### 4. Downloading and installing are separate switches

- **Check automatically** — the master switch. On launch (as before) *and every
  six hours* while the app runs, so a long-lived session still hears about a
  release.
- **Download automatically** — with it on, an offer starts fetching in the
  background as before. With it off, nothing is fetched until you press
  **Download**.
- **Install automatically** — with it on, a verified download restarts the app
  once, exactly as before. With it off, the build waits and you press **Install
  now** when it suits you (it still installs on quit, because you did download
  it).

`autoDownload` is now off inside electron-updater itself: a check decides, and
only then is a download started. That is what makes "skip", "beta" and "download
but don't install" mean anything at all. The browser is still never opened, the
sha512 from the manifest is still verified, and the blockmap is still used to
fetch only the blocks that changed.

### 5. The tray got the same three answers

No window needed: the tray menu shows **Install 1.20.5** when a build is staged,
**Download 1.20.5** when one is offered, «Downloading update…» (disabled) while
it works, and **Check for updates** otherwise. Exactly one actionable line, so
the menu cannot start a second download behind the first.

### 6. The Rust/Tauri edition checks for real

`app_check_update` used to be a stub that always answered "nothing newer". The
whole policy — version comparison where a release outranks its own pre-release,
channel, skip, per-platform asset, language section of the notes, markdown to
text — is now ported to `tauri/src/update.rs` with its own unit tests, the
settings are normalised the same way (`updateChannel` clamps to stable/beta,
only a real version can be skipped), the About page's check button works there
too, and a launch check runs when automatic updates are on. What the Rust
edition still does **not** do is install itself: its packages come from GitHub
Releases, so `app_download_update` answers honestly with "no" and the UI points
at the release page instead of pretending to fetch anything.

### 7. Tests

**101 local** (was 90) plus **41 Rust** (was 29). The new pins cover version
comparison and the pre-release ordering, the channel and skip policy (including
"something newer than the skip is offered"), drafts never being offered, the
per-platform asset choice against the real asset list of a published release,
the language section of the notes, markdown → text, a malformed feed, settings
normalisation of the four new fields, the fact that nothing in `updater.ts`
turns `autoDownload` back on, the tray's update block, the shim/preload wiring,
the Rust parity of every one of those rules, the fact that a download's bytes cannot repaint the tray menu, and that a suffixed tag publishes as a pre-release carrying the manifest its channel reads.

### 8. Still pending from 1.20.2 — the history purge (owner only)

`website/` is out of the tree but still in Git history. The purge is a
force-push to `main` plus recreated tags, so it is deliberately not part of any
branch/PR workflow; the owner runs it on a full clone:

```bash
git clone --mirror https://github.com/Manixpcshot/Naxlo-tun.git naxlo.git
cd naxlo.git && pip install git-filter-repo
git filter-repo --path website/ --invert-paths --force
# recreate the release tags on the rewritten commits, then:
git push --force origin main && git push --force origin --tags
```

### Downloads

| Platform | Assets |
| --- | --- |
| Windows | `Naxlo-Setup-1.20.5.exe`, `Naxlo-Portable-1.20.5.exe`, `Naxlo-Rust-Setup-1.20.5.exe` (+ `.sha256`) |
| Linux | `Naxlo-Rust-v1.20.5-linux-amd64.AppImage`, `…-amd64.deb` (+ `.sha256` each) |
| macOS | `Naxlo-Rust-v1.20.5-macos-arm64.dmg` (+ `.sha256`) — Apple Silicon; the Tauri workflow builds on an arm64 runner, so there is no x64 bundle |
| Android | `Naxlo-android-v1.20.5-debug.apk`, `Naxlo-android-v1.20.5-unsigned.apk` |

`SHA256SUMS.txt` covers the three Windows executables; every Rust bundle carries
its own `.sha256`.

---

## فارسی

### ۱. دو کانال، و انتخاب با شماست

`تنظیمات ← به‌روزرسانی خودکار ← کانال به‌روزرسانی`:

- **پایدار** (پیش‌فرض) فقط نسخه‌های نهایی را پیشنهاد می‌دهد؛ یک نسخهٔ آزمایشی در
  مخزن برای آن اساساً دیده نمی‌شود.
- **آزمایشی** نسخه‌های پیش‌ازانتشار را هم پیشنهاد می‌دهد، پس بیلدی با تگ
  `v1.21.0-beta.1` فقط به کسانی می‌رسد که خودش را خواسته‌اند.

کانال یک برچسب روی دکمه نیست: تصمیم می‌گیرد electron-updater کدام مانیفست را
بخواند (`latest.yml` یا `beta.yml`)، و ورک‌فلوی انتشار حالا یک تگِ پسونددار را در
گیت‌هاب **پیش‌ازانتشار** علامت می‌زند و **همهٔ** مانیفست‌های ساخته‌شده را بالا
می‌گذارد نه فقط `latest.yml` را. کاربرِ کانال آزمایشی که هیچ بتایی منتشر نشده،
همان مانیفست پایدار را می‌خواند، نه اینکه روی فایلی که وجود ندارد شکست بخورد.

### ۲. «رد کردن این نسخه»

پیشنهادی که فعلاً نمی‌خواهید، یک دکمهٔ دوم دارد. رد کردن، دقیقاً همان نسخه را
ذخیره می‌کند (`updateSkippedVersion`) و بررسی دیگر پیشنهادش نمی‌دهد — اما این یک
**رد** است نه خاموش‌کردن: به محض اینکه چیزی **جدیدتر** از نسخهٔ ردشده منتشر شود،
همان پیشنهاد می‌شود، چون نه‌گفتن به ۱٫۲۱٫۰ تعهد نیست که تا ابد روی ۱٫۲۰٫۴
بمانید. نسخهٔ ردشده در همان تابلو با دکمهٔ **«پشیمان شدم؛ پیشنهاد بده»** دیده
می‌ماند تا بشود انتخاب را پس گرفت، و فقط یک نسخهٔ واقعی آنجا ذخیره می‌شود:
`settings.json`ی که دستی `"latest"` یا `"1.20"` نوشته باشد، دور ریخته می‌شود نه
اینکه همهٔ بررسی‌های آینده را ساکت کند.

### ۳. پیشنهاد، خودش را معرفی می‌کند

تابلو حالا خودِ ریلیز را دارد، نه فقط یک عدد:

| اطلاعات | از کجا |
| --- | --- |
| نسخه و برچسب **آزمایشی** | از فید، از راه سیاستِ کانال |
| **تغییرات این نسخه** — یادداشت‌ها به *زبان خودتان*، به‌شکل متن خوانا | بدنهٔ ریلیز: `## فارسی` برای فارسی و در غیر این صورت `## English` (ترکی، انگلیسی می‌خواند)؛ مارک‌داون به متن ساده تبدیل می‌شود و بلوک‌های کد حذف می‌شوند |
| **حجم** نصب | فایلِ خودِ همان سیستم‌عامل — `Naxlo-Setup-*.exe` در ویندوز، AppImage/deb در لینوکس، dmg در مک؛ هرگز نسخهٔ پرتابل، چک‌سام، بلاک‌مپ یا APK |
| تاریخ **انتشار** | زمانِ انتشار ریلیز |
| **آخرین بررسی** | «۵ دقیقه پیش»، برای هر بررسی — هرطور که شروع شده باشد |
| بایت‌ها و **سرعت** هنگام دانلود | پیشرفتِ خودِ electron-updater |

### ۴. دانلود و نصب، دو کلید جدا

- **بررسی خودکار** — کلید اصلی. هنگام شروع برنامه (مثل قبل) *و هر شش ساعت* تا وقتی
  برنامه باز است، پس یک نشستِ طولانی هم خبرِ نسخهٔ تازه را می‌شنود.
- **دانلود خودکار** — روشن باشد، پیشنهاد مثل قبل در پس‌زمینه شروع به گرفتن
  می‌کند. خاموش باشد، تا وقتی خودتان **دانلود** را نزنید چیزی گرفته نمی‌شود.
- **نصب خودکار** — روشن باشد، دانلودِ اعتبارسنجی‌شده یک‌بار برنامه را دوباره
  راه‌اندازی می‌کند، دقیقاً مثل قبل. خاموش باشد، نسخه می‌ماند و هر وقت خواستید
  **هم‌اکنون نصب کن** را می‌زنید (هنگام خروج هم نصب می‌شود، چون خودتان
  دانلودش کرده‌اید).

`autoDownload` حالا در خودِ electron-updater خاموش است: بررسی تصمیم می‌گیرد و
فقط بعد از آن، دانلود شروع می‌شود. همین است که به «رد کردن»، «بتا» و «دانلود کن
اما نصب نکن» معنا می‌دهد. مرورگر همچنان هرگز باز نمی‌شود، sha512 مانیفست همچنان
اعتبارسنجی می‌شود، و بلاک‌مپ همچنان فقط بلوک‌های تغییریافته را می‌گیرد.

### ۵. tray هم همان سه جواب را دارد

بدون نیاز به پنجره: منوی tray وقتی نسخه‌ای آماده باشد **«نصب نسخهٔ ۱٫۲۰٫۵»** را
نشان می‌دهد، وقتی پیشنهادی باشد **«دانلود نسخهٔ ۱٫۲۰٫۵»** را، هنگام کار
«در حال دانلود به‌روزرسانی…» (غیرفعال) و در غیر این صورت **«بررسی نسخهٔ جدید»** را.
دقیقاً یک سطرِ قابل‌کلیک، تا منو نتواند پشتِ دانلودِ اول، دانلود دومی راه
بیندازد.

### ۶. نسخهٔ Rust/Tauri هم واقعاً بررسی می‌کند

`app_check_update` پیش‌تر یک stub بود که همیشه «چیزی جدیدتر نیست» جواب می‌داد.
حالا کلِ سیاست — مقایسهٔ نسخه‌ها (که در آن یک نسخهٔ نهایی از پیش‌ازانتشارِ خودش
بالاتر است)، کانال، رد کردن، فایلِ هر سیستم‌عامل، بخشِ زبانیِ یادداشت‌ها و
تبدیلِ مارک‌داون به متن — در `tauri/src/update.rs` با تست‌های واحدِ خودش پیاده
شده، تنظیمات هم همان‌طور نرمال می‌شوند (`updateChannel` به stable/beta محدود
می‌شود و فقط یک نسخهٔ واقعی می‌تواند رد شود)، دکمهٔ بررسی در صفحهٔ «درباره» آنجا
هم کار می‌کند، و وقتی به‌روزرسانی خودکار روشن باشد یک بررسیِ اولِ اجرا انجام
می‌شود. کاری که نسخهٔ Rust همچنان **نمی‌کند** نصبِ خودش است: بسته‌هایش از
GitHub Releases می‌آیند، برای همین `app_download_update` صادقانه «نه» جواب
می‌دهد و رابط به‌جای وانمود کردن به گرفتنِ فایل، به صفحهٔ انتشارها می‌فرستد.

### ۷. تست‌ها

**۱۰۱ تست محلی** (پیش‌تر ۹۰) به‌علاوهٔ **۴۱ تست Rust** (پیش‌تر ۲۹). پین‌های تازه
مقایسهٔ نسخه‌ها و ترتیبِ پیش‌ازانتشار، سیاستِ کانال و رد کردن (شاملِ «چیزِ
جدیدتر از نسخهٔ ردشده پیشنهاد می‌شود»), هرگز پیشنهاد نشدنِ draftها، انتخابِ فایلِ
هر سیستم‌عامل در برابر فهرستِ واقعیِ فایل‌های یک ریلیز منتشرشده، بخشِ زبانیِ
یادداشت‌ها، تبدیل مارک‌داون به متن، فیدِ خراب، نرمال‌سازیِ تنظیمات برای چهار فیلد
تازه، این واقعیت که هیچ چیز در `updater.ts` نمی‌تواند `autoDownload` را دوباره
روشن کند، بلوکِ به‌روزرسانیِ tray، سیم‌کشیِ shim و preload، برابریِ Rust با همهٔ همین قانون‌ها، این واقعیت که بایت‌های یک
دانلود نمی‌توانند منوی tray را دوباره بسازند، و اینکه یک تگِ پسونددار
به‌شکل پیش‌ازانتشار و با همان مانیفستی که کانالش می‌خواند منتشر می‌شود را
پوشش می‌دهند.

### ۸. از ۱٫۲۰٫۲ باقی مانده — پاک‌سازی تاریخچه (فقط به دست مالک)

`website/` از درخت بیرون رفته اما هنوز در تاریخچهٔ گیت هست. پاک‌سازی یک
force-push به `main` به‌همراه ساخت مجدد تگ‌هاست، برای همین عمداً بخشی از هیچ
شاخه/PR نیست؛ مالک آن را روی یک کلون کامل اجرا می‌کند:

```bash
git clone --mirror https://github.com/Manixpcshot/Naxlo-tun.git naxlo.git
cd naxlo.git && pip install git-filter-repo
git filter-repo --path website/ --invert-paths --force
# تگ‌های ریلیز را روی کامیت‌های بازنویسی‌شده بسازید، سپس:
git push --force origin main && git push --force origin --tags
```

### دانلود

| پلتفرم | فایل‌ها |
| --- | --- |
| ویندوز | `Naxlo-Setup-1.20.5.exe`، `Naxlo-Portable-1.20.5.exe`، `Naxlo-Rust-Setup-1.20.5.exe` (+ `.sha256`) |
| لینوکس | `Naxlo-Rust-v1.20.5-linux-amd64.AppImage`، `…-amd64.deb` (هرکدام + `.sha256`) |
| مک | `Naxlo-Rust-v1.20.5-macos-arm64.dmg` (+ `.sha256`) — Apple Silicon؛ ورک‌فلو Tauri روی رانر arm64 می‌سازد، پس بستهٔ x64 وجود ندارد |
| اندروید | `Naxlo-android-v1.20.5-debug.apk`، `Naxlo-android-v1.20.5-unsigned.apk` |

`SHA256SUMS.txt` سه فایل اجرایی ویندوز را پوشش می‌دهد؛ هر بستهٔ Rust هم `.sha256`
خودش را دارد.
