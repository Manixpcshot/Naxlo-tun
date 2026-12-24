# Naxlo 1.20.4 — the black window that flashed past the question / پنجرهٔ سیاهی که جلوی سؤال چشمک می‌زد

Reported by the owner: when a local port was taken, a console window appeared
and closed again at the very moment the app was supposed to ask what to do. This
release removes every process from that path, and makes sure the question is
both instant and impossible to dismiss by accident.

گزارشِ مالک: وقتی پورت محلی اشغال بود، درست همان لحظه‌ای که برنامه باید می‌پرسید
چه کار کند، یک پنجرهٔ کنسول ظاهر و بسته می‌شد. این انتشار هر فرایندی را از آن
مسیر برمی‌دارد و کاری می‌کند سؤال هم فوری باشد و هم نشود تصادفی بستش.

---

## English

### 1. What was actually running at the moment of failure

A connect that failed on a taken port used to start, in order:

| Process | Why it ran | Now |
| --- | --- | --- |
| `netstat -ano -p TCP` | name the holder | gone from the failure path |
| `netstat -ano -p UDP` | same, for UDP | gone from the failure path |
| `tasklist /FI "PID eq <pid>"` × N | one call **per holder** | gone from the failure path |
| PowerShell (`Get-NetAdapterStatistics` / registry read) | proxy rollback + the volume fallback | skipped unless Naxlo applied the proxy; fallback uses `netstat -e` |
| `cmd.exe /c net session` | the administrator check | `net.exe session` directly, once per app run |
| `xray version` | show a version number | cached by file identity |

All of them are console applications. Naxlo did spawn them hidden
(`windowsHide`), but "hidden" only means *no window is allocated* — each one is
still a real process, and the moment any of them shows, the user sees a black
box appear and vanish in front of a dialog that is trying to ask a question.
So the fix is not better hiding; it is **not running anything at all** until you
ask for it:

- The port probe is now a bind test plus a connect test — pure sockets, no
  process. It publishes the question immediately.
- The process list is fetched only when you press **«Close it and reconnect»**,
  and then with exactly two calls: one `netstat -ano` (every protocol at once)
  and one unfiltered `tasklist` (every name at once).
- The Windows proxy registry is read only when Naxlo believes it applied the
  proxy; a leftover from a crashed session is still picked up at the next launch
  by the startup reconcile.
- The administrator check runs `net.exe session` directly instead of handing a
  command string to a shell (which is `cmd.exe`, itself a console app), and the
  answer is cached — elevation cannot change without a relaunch, yet the check
  was being asked from the connect path, the startup auto-connect *and* the
  Settings page.

### 2. The question itself is harder to lose

- **No click can dismiss it by accident.** A modal fades in underneath a pointer
  that is still where you clicked; the second half of a double-click used to land
  on the backdrop and close the dialog before it could be read. Every modal in
  the app now ignores backdrop clicks and Escape for the first 450 ms after
  opening.
- **It is seen even from the tray.** When the failure lands while the window is
  hidden — an auto-connect at startup — the window comes forward.
- **«Close and reconnect» waits for the list.** The confirmation shows
  «Looking up the programs…» and the button stays disabled until the processes
  and pids are on screen, so nothing is ever terminated before you have seen
  exactly what will be.
- The first panel says so plainly: choosing «Close it» lists the programs and
  asks once more.

### 3. One rule for every process the app starts

`src/main/lib/proc.ts` is now the only place that knows how to run an OS helper:
`windowsHide` (no console is allocated at all), `shell: false` and an argument
array (never `cmd.exe /c`), stdin ignored, and it never throws — a helper that
could not run is an empty answer, and the caller decides what "we don't know"
means. A smoke test walks all of `src/main` and fails if any call site spawns
without hiding, asks for a shell, or hands a command *string* to `exec`.

### 4. Also in this release

- The Windows volume fallback no longer starts PowerShell every two seconds; it
  reads `netstat -e` (a few milliseconds) and parses it by *shape*, so a
  localized Windows — Persian included — still works. It remains the fallback of
  a fallback: it only runs while the core's own counters have never answered,
  and the UI still labels that figure an estimate.
- `xray version` is no longer started on every connect; the version is cached by
  path + size + mtime, so a new or re-downloaded core is a fresh read and a
  failed read is never remembered.
- The busy-port sentence no longer tries to name the holder (that needed the
  lookup). The dialog is where the processes are shown.
- Tests: **90 local** (was 88), 29 Rust, 13 Android. The new pins cover the
  `netstat -e` parser, the spawn-free probe, the two-call Windows lookup, the
  opt-in holder query, the deferred dialog lookup, the admin-check cache, the
  proxy-read guards, the modal's opening guard, and the spawn audit.

### 5. Still pending from 1.20.2 — the history purge (owner only)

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
| Windows | `Naxlo-Setup-1.20.4.exe`, `Naxlo-Portable-1.20.4.exe`, `Naxlo-Rust-Setup-1.20.4.exe` (+ `.sha256`) |
| Linux | `Naxlo-Rust-v1.20.4-linux-amd64.AppImage`, `…-amd64.deb` (+ `.sha256` each) |
| macOS | `Naxlo-Rust-v1.20.4-macos-arm64.dmg` (+ `.sha256`) — Apple Silicon; the Tauri workflow builds on an arm64 runner, so there is no x64 bundle |
| Android | `Naxlo-android-v1.20.4-debug.apk`, `Naxlo-android-v1.20.4-unsigned.apk` |

`SHA256SUMS.txt` covers the three Windows executables; every Rust bundle carries
its own `.sha256`.

---

## فارسی

### ۱. واقعاً چه چیزهایی در لحظهٔ خطا اجرا می‌شدند

اتصالِ ناموفقی که به پورت اشغال می‌خورد، به‌ترتیب این‌ها را اجرا می‌کرد:

| فرایند | چرا اجرا می‌شد | حالا |
| --- | --- | --- |
| `netstat -ano -p TCP` | نام اشغال‌کننده | از مسیر خطا حذف شد |
| `netstat -ano -p UDP` | همان، برای UDP | از مسیر خطا حذف شد |
| `tasklist /FI "PID eq <pid>"` × N | یک فراخوانی **به‌ازای هر اشغال‌کننده** | از مسیر خطا حذف شد |
| PowerShell (`Get-NetAdapterStatistics` / خواندن رجیستری) | بازگردانی پروکسی + مسیر جایگزین حجم | تا وقتی ناکسلو پروکسی را ست نکرده اجرا نمی‌شود؛ مسیر جایگزین از `netstat -e` می‌خواند |
| `cmd.exe /c net session` | بررسی دسترسی مدیر | مستقیماً `net.exe session`، یک بار در هر اجرای برنامه |
| `xray version` | نمایش شمارهٔ نسخه | کش‌شده بر اساس هویت فایل |

همهٔ این‌ها برنامهٔ کنسولی‌اند. ناکسلو پنهانشان می‌کرد (`windowsHide`)، اما
«پنهان» فقط یعنی *پنجره‌ای برایشان ساخته نمی‌شود* — هرکدام هنوز یک فرایند
واقع‌اند، و تا یکی از آن‌ها دیده شود، کاربر یک جعبهٔ سیاه را می‌بیند که جلوِ
چشمش، دقیقاً وسطِ پنجره‌ای که می‌خواهد سؤال بپرسد، ظاهر و ناپدید می‌شود. پس
راه‌حل «پنهان‌تر کردن» نیست؛ راه‌حل این است که **تا خودتان نخواسته‌اید هیچ چیز
اجرا نشود**:

- آزمون پورت حالا یک `bind` است به‌علاوهٔ یک تلاش اتصال — فقط سوکت، بدون هیچ
  فرایندی — و سؤال را بی‌درنگ منتشر می‌کند.
- فهرست برنامه‌ها فقط وقتی گرفته می‌شود که **«بستن برنامه و اتصال دوباره»** را
  بزنید، و آن هم با دقیقاً دو فراخوانی: یک `netstat -ano` (همهٔ پروتکل‌ها یک‌جا)
  و یک `tasklist` بدون فیلتر (همهٔ نام‌ها یک‌جا).
- رجیستری پروکسی ویندوز فقط وقتی خوانده می‌شود که ناکسلو باور داشته باشد خودش
  پروکسی را ست کرده؛ باقی‌ماندهٔ یک نشستِ کرش‌کرده را همان هماهنگیِ اولِ اجرا در
  راه‌اندازی بعدی برمی‌دارد.
- بررسی دسترسی مدیر، `net.exe session` را مستقیم اجرا می‌کند نه اینکه یک رشتهٔ
  دستوری را به پوسته بدهد (که می‌شود `cmd.exe`، خودش یک برنامهٔ کنسولی)، و پاسخ
  کش می‌شود — دسترسی مدیر بدون راه‌اندازی مجدد عوض نمی‌شود، با این حال این بررسی
  از مسیر اتصال، اتصال خودکارِ اولِ اجرا *و* صفحهٔ تنظیمات پرسیده می‌شد.

### ۲. خودِ سؤال هم سخت‌تر گم می‌شود

- **هیچ کلیکی تصادفی نمی‌بنددش.** مودال زیرِ نشانگری محو می‌شود که هنوز همان‌جاست
  که کلیک کرده بودید؛ نیمهٔ دومِ یک دوبارکلیک روی پس‌زمینه می‌افتاد و پنجره را
  پیش از خوانده شدن می‌بست. حالا هر مودالی در برنامه، تا ۴۵۰ میلی‌ثانیهٔ نخستِ باز
  شدن، کلیک پس‌زمینه و Escape را نادیده می‌گیرد.
- **از tray هم دیده می‌شود.** اگر خطا وقتی برسد که پنجره پنهان است — مثلاً اتصال
  خودکار هنگام بالا آمدن سیستم — پنجره جلو می‌آید.
- **«ببند و وصل شو» منتظر فهرست می‌ماند.** پنجرهٔ تأیید «در حال پیدا کردن
  برنامه‌ها…» را نشان می‌دهد و دکمه تا وقتی برنامه‌ها و PIDها روی صفحه نیامده‌اند
  غیرفعال است، پس هیچ چیز پیش از اینکه دقیقاً ببینید چه بسته می‌شود، بسته نمی‌شود.
- تابلوی نخست هم همین را ساده می‌گوید: زدنِ «بستن برنامه» فهرست را نشان می‌دهد و
  یک بار دیگر تأیید می‌گیرد.

### ۳. یک قانون برای هر فرایندی که برنامه اجرا می‌کند

`src/main/lib/proc.ts` حالا تنها جایی است که می‌داند چطور یک ابزار سیستم‌عامل را
اجرا کند: `windowsHide` (یعنی اساساً کنسولی ساخته نمی‌شود)، `shell: false` با
آرایهٔ آرگومان (هرگز `cmd.exe /c`)، stdin نادیده، و هرگز هم استثنا پرتاب نمی‌کند —
ابزاری که اجرا نشد یعنی «جواب خالی»، و تصمیم دربارهٔ «نمی‌دانیم» با فراخوان است.
یک تست smoke کل `src/main` را می‌گردد و اگر جایی بدون پنهان‌سازی فرایند اجرا کند،
پوسته بخواهد، یا یک *رشتهٔ* دستوری به `exec` بدهد، شکست می‌خورد.

### ۴. موارد دیگر این نسخه

- مسیر جایگزینِ حجم در ویندوز دیگر هر دو ثانیه PowerShell اجرا نمی‌کند؛ `netstat -e`
  را می‌خواند (چند میلی‌ثانیه) و از روی *قالب* تجزیه می‌کند تا ویندوزِ هر زبانی —
  از جمله فارسی — کار کند. این همچنان جایگزینِ جایگزین است: فقط تا وقتی اجرا
  می‌شود که شمارشگرهای خودِ هسته هیچ‌وقت پاسخ نداده باشند، و رابط همان‌جا هم
  «تخمین» می‌نویسد.
- `xray version` دیگر در هر اتصال اجرا نمی‌شود؛ نسخه بر اساس مسیر + اندازه + mtime
  کش می‌شود، پس هستهٔ تازه یا دوباره‌دانلودشده خوانشی تازه می‌گیرد و خوانشِ
  ناموفق هرگز به خاطر سپرده نمی‌شود.
- جملهٔ «پورت اشغال» دیگر نام اشغال‌کننده را نمی‌گوید (نام‌بردن همان جست‌وجو را
  لازم داشت). برنامه‌ها در پنجرهٔ گفت‌وگو نشان داده می‌شوند.
- تست‌ها: **۹۰ تست محلی** (پیش‌تر ۸۸)، ۲۹ Rust، ۱۳ اندروید. پین‌های تازه پالایگر
  `netstat -e`، آزمونِ بدون فرایند، جست‌وجوی دو‌فراخوانیِ ویندوزی، پرسشِ اختیاریِ
  اشغال‌کننده‌ها، جست‌وجوی به‌تعویق‌افتادهٔ پنجره، کشِ بررسی مدیر، نگهبان‌های خواندن
  پروکسی، محافظتِ لحظهٔ باز شدنِ مودال و ممیزیِ نقاط اجرای فرایند را پوشش می‌دهند.

### ۵. از ۱٫۲۰٫۲ باقی مانده — پاک‌سازی تاریخچه (فقط به دست مالک)

`website/` از درخت بیرون رفته اما هنوز در تاریخچهٔ گیت هست. پاک‌سازی یک force-push
به `main` به‌همراه ساخت مجدد تگ‌هاست، برای همین عمداً بخشی از هیچ شاخه/PR نیست؛
مالک آن را روی یک کلون کامل اجرا می‌کند:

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
| ویندوز | `Naxlo-Setup-1.20.4.exe`، `Naxlo-Portable-1.20.4.exe`، `Naxlo-Rust-Setup-1.20.4.exe` (+ `.sha256`) |
| لینوکس | `Naxlo-Rust-v1.20.4-linux-amd64.AppImage`، `…-amd64.deb` (هرکدام + `.sha256`) |
| مک | `Naxlo-Rust-v1.20.4-macos-arm64.dmg` (+ `.sha256`) — Apple Silicon؛ ورک‌فلو Tauri روی رانر arm64 می‌سازد، پس بستهٔ x64 وجود ندارد |
| اندروید | `Naxlo-android-v1.20.4-debug.apk`، `Naxlo-android-v1.20.4-unsigned.apk` |

`SHA256SUMS.txt` سه فایل اجرایی ویندوز را پوشش می‌دهد؛ هر بستهٔ Rust هم `.sha256`
خودش را دارد.
