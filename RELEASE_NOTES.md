# Naxlo 1.20.3 — the tunnel counts its own bytes, and a taken port asks / تونل بایت‌های خودش را می‌شمارد و پورت اشغال می‌پرسد

Two things this release adds. **One:** every session now reports how much data
it has used — read from Xray's own statistics, live on the connect screen and
stored with the session in the encrypted vault. **Two:** when a local port is
already taken, the app no longer stops at an error sentence; it shows you which
programs hold it and asks whether to close them, to move Naxlo to a free port,
to check the port again, or to leave it to you.

دو چیز در این انتشار اضافه می‌شود. **یک:** هر نشست حالا گزارش می‌دهد چقدر داده
مصرف کرده — خوانده‌شده از آمار خودِ Xray، زنده در صفحهٔ اتصال و ذخیره‌شده همراه
نشست داخل خزانهٔ رمزنگاری‌شده. **دو:** وقتی پورت محلی اشغال است، برنامه دیگر به
یک جملهٔ خطا بسنده نمی‌کند؛ نشان می‌دهد کدام برنامه‌ها پورت را گرفته‌اند و
می‌پرسد ببندمشان، ناکسلو را به پورت آزاد ببرم، پورت را دوباره بآزمایم، یا به
خودتان واگذار کنم.

---

## English

### 1. Session volume — where the number comes from

- **The core counts it.** Xray starts with `stats` enabled and a loopback
  `dokodemo-door` inbound tagged `naxlo-api`, bound to an ephemeral port the
  operating system assigns at connect time — so the statistics API can never
  collide with the SOCKS/HTTP ports you configured, and it is never reachable
  from outside the machine.
- **A two-second sampler** calls `StatsService/QueryStats` over plain HTTP/2
  (`node:http2`, h2c with prior knowledge). One POST, one length-prefixed
  protobuf, one response frame — no gRPC stack and no native module. The whole
  codec lives in `src/shared/traffic.ts` where the smoke tests pin its wire
  format.
- **Only Naxlo's own inbounds are summed:** `naxlo-socks` and `naxlo-http`, plus
  `naxlo-tun` in TUN mode. On an inbound, uplink is what your apps handed to the
  core — your upload. Outbound counters stay off; nothing reads them.
- **When the core cannot be reached**, the sampler falls back to the machine's
  interface counters (`/proc/net/dev` on Linux, `netstat -ib` on macOS,
  `Get-NetAdapterStatistics` on Windows). That number measures the whole
  computer, so the UI labels it: the tile's tooltip reads **«Estimated from the
  network adapter»** instead of «Counted by the core itself». Once the core has
  answered even once, the fallback stops — exact numbers are never diluted by
  machine-wide ones.
- **Nothing is lost.** The open session is stored the moment it starts and its
  totals are heartbeated every 25 s, so a crash or a hard close keeps both the
  duration and the volume; the quit path flushes the final reading.
- **Clearing the statistics mid-session re-baselines the sampler** (the core's
  counters are cumulative since it started, so an offset is frozen at the
  reading; the interface baseline is simply retaken). Without that, the next
  heartbeat would have written the deleted bytes straight back into the vault.
- **In the UI:** a «Session data» tile on the connect screen (total, live
  ↓/↑ rate while moving, up/down split when idle), and two new tiles on the
  Stats page — **today's data** and **total data**. A session that spans
  midnight splits its bytes across the daily buckets by the same time share as
  its minutes, so the daily numbers still add up to the total.

### 2. A taken port — the question, and what each answer does

| Button | What happens |
| --- | --- |
| **Close it and reconnect** | Lists the exact processes (name, pid, command line) and asks a second time. On confirm, main re-reads the holder list and terminates only the pids that were shown, then reconnects. |
| **Pick a free port** | Binds candidate ports in order — the configured one first, then its neighbours, then the OS ephemeral range — saves the first that works into settings, and reconnects. |
| **Check the port again** | For when you closed the other program yourself: probes the port and reconnects only if it is genuinely free; otherwise says «the port is still taken» and shows the current holders. |
| **I'll handle it myself** | Clears the issue and touches nothing. |

- **Detection changed too.** Ports are now tested by binding a real socket, not
  by trying to connect. A connect probe only sees a port that *answers*, so a
  socket that is bound and silently dropping — a service mid-startup, a
  Hyper-V/WSL excluded port range on Windows, a leftover listener — looked free,
  the core was started anyway, and the failure arrived as Xray's own
  `address already in use` with no actionable information.
- **Holder lookup is dependency-free and per-platform:** `netstat -ano` (TCP and
  UDP) plus `tasklist` for names on Windows; `lsof -Fpcn -nP -i :<port>` on
  macOS and as a Linux fallback; on Linux without `lsof`, the LISTEN inodes of
  `/proc/net/tcp{,6}` (and every UDP socket on the port) walked back to a pid
  through `/proc/<pid>/fd`, with the process name from `comm` and its command
  line from `cmdline`. An empty list is a valid answer — an unprivileged process
  cannot see other users' sockets — and the dialog then says so and offers the
  two actions that do not need a name.
- **Killing is guarded twice.** Main never trusts the renderer's pid list: it
  re-reads the holders and intersects them with the pids the confirmation
  dialog actually displayed. On top of that, `isSafeToKill` refuses Naxlo's own
  pid, the Xray core Naxlo started, and anything ≤ 1 — whatever the caller
  asked for. POSIX gets SIGTERM, up to 1.5 s of grace, then SIGKILL, and the
  result is verified; Windows gets `taskkill /PID <pid> /T /F` followed by a
  `tasklist` re-check, because the command's exit code alone is not proof.
- **The error message itself improved:** «Port 10808 is already used by another
  application (xray (4321), firefox (77))».
- **A port that is still taken after an action publishes a fresh issue**, so the
  dialog reopens with new numbers rather than leaving a stale sentence behind.

### 3. What this release does *not* change

- The Rust/Tauri backend, the Android client and their tests: untouched. The
  Rust edition's UI shim answers the new contract neutrally — no live volume
  (its tile reads «—» rather than inventing a number), no port holders, and a
  localized «change the port manually» refusal for the two actions that need OS
  access a webview does not have.
- Your settings, servers, profiles, themes and speed-test history migrate as
  they are. Sessions recorded before 1.20.3 simply have no volume and read as
  zero bytes — the vault sanitizer fills the fields in, so old history still
  aggregates and charts after the upgrade.
- The website stays where 1.20.2 left it: on the host, out of this repository.

### 4. Still pending from 1.20.2 — the history purge (owner only)

Removing `website/` from the tree left it in Git history. The purge is a
force-push to `main` plus recreated tags, so it is deliberately not part of any
branch/PR workflow; the owner runs it on a full clone:

```bash
git clone --mirror https://github.com/Manixpcshot/Naxlo-tun.git naxlo.git
cd naxlo.git && pip install git-filter-repo
git filter-repo --path website/ --invert-paths --force
# recreate the release tags on the rewritten commits, then:
git push --force origin main && git push --force origin --tags
```

Releases keep their names and assets (they hang off tag names); PR permalinks to
old SHAs will 404, which is expected. GitHub may keep old objects reachable by
raw SHA until its garbage collection — for a complete purge, ask GitHub support
afterwards.

### 5. Tests: 88 local (was 75), 29 Rust, 13 Android

New pins cover the protobuf/gRPC codec (varints, frames reassembled across chunk
boundaries, `QueryStats` decoding, summing only our own inbounds, and «no
matching counter is null, not a silent zero»), the three platforms'
interface-counter parsers, delta maths that cannot go negative when a counter
resets, the port parsers (`netstat -ano`, `tasklist`, `lsof -F`, `/proc/net/tcp`
inodes), the kill guard, candidate-port selection, the stats API being switched
on only when a port is given, and two structural pins that read the manager, the
IPC layer and the dialog to prove a taken port still ends in a question with a
two-step confirmation.

### Downloads

| Platform | Assets |
| --- | --- |
| Windows | `Naxlo-Setup-1.20.3.exe`, `Naxlo-Portable-1.20.3.exe`, `Naxlo-Rust-Setup-1.20.3.exe` (+ `.sha256`) |
| Linux | `Naxlo-Rust-v1.20.3-linux-amd64.AppImage`, `…-amd64.deb` (+ `.sha256` each) |
| macOS | `Naxlo-Rust-v1.20.3-macos-arm64.dmg` (+ `.sha256`) — Apple Silicon; the Tauri workflow builds on an arm64 runner, so there is no x64 bundle |
| Android | `Naxlo-android-v1.20.3-debug.apk`, `Naxlo-android-v1.20.3-unsigned.apk` |

`SHA256SUMS.txt` covers the three Windows executables; every Rust bundle carries
its own `.sha256`.

---

## فارسی

### ۱. حجم نشست — عدد از کجا می‌آید

- **هسته می‌شمارد.** Xray با `stats` روشن و یک اینباند `dokodemo-door` لوکال با
  تگ `naxlo-api` اجرا می‌شود که به پورت موقتیِ داده‌شده از سوی سیستم‌عامل در همان
  لحظهٔ اتصال بسته می‌شود — پس API آمار هرگز نمی‌تواند با پورت‌های SOCKS/HTTP که
  شما تنظیم کرده‌اید تداخل کند و از بیرون دستگاه هم در دسترس نیست.
- **یک نمونه‌گیر دو ثانیه‌ای** `StatsService/QueryStats` را روی HTTP/2 ساده
  صدا می‌زند (`node:http2`، یعنی h2c با دانش قبلی). یک POST، یک protobuf با طول
  پیش‌رو، یک فریم پاسخ — بدون پشتهٔ gRPC و بدون ماژول native. کل کدک در
  `src/shared/traffic.ts` است، همان‌جا که تست‌های smoke قالب باینری‌اش را پین
  می‌کنند.
- **فقط اینباندهای خودِ ناکسلو جمع زده می‌شوند:** `naxlo-socks` و `naxlo-http` و
  در حالت TUN هم `naxlo-tun`. روی یک اینباند، uplink همان چیزی است که
  برنامه‌های شما به هسته داده‌اند — یعنی آپلود شما. شمارشگرهای خروجی خاموش
  می‌مانند؛ چیزی آن‌ها را نمی‌خواند.
- **اگر هسته در دسترس نباشد،** نمونه‌گیر به شمارندهٔ کارت شبکهٔ دستگاه
  برمی‌گردد (`/proc/net/dev` در لینوکس، `netstat -ib` در مک،
  `Get-NetAdapterStatistics` در ویندوز). آن عدد کل کامپیوتر را می‌شمارد، برای
  همین رابط برچسبش می‌زند: راهنمای کارت می‌گوید **«تخمین از کارت شبکهٔ دستگاه»**
  نه «شمارشگر خودِ هسته». به محض اینکه هسته حتی یک بار پاسخ داده باشد، مسیر
  جایگزین خاموش می‌شود — عدد دقیق هیچ‌وقت با عدد کل دستگاه رقیق نمی‌شود.
- **چیزی از بین نمی‌رود.** نشستِ باز همان لحظهٔ شروع ذخیره می‌شود و مجموعش هر
  ۲۵ ثانیه ضربان می‌خورد، پس کرش یا بستن ناگهانی هم مدت را نگه می‌دارد هم حجم
  را؛ مسیر خروج هم آخرین خوانش را ثبت می‌کند.
- **پاک‌کردن آمار وسط نشست، نمونه‌گیر را باز-مبنای می‌گیرد** (شمارشگرهای هسته از
  لحظهٔ اجرای آن تجمعی‌اند، پس یک آفست روی همان خوانش فریز می‌شود؛ مبنای کارت
  شبکه هم ساده از نو گرفته می‌شود). بدون این، ضربان بعدی بایت‌های پاک‌شده را
  بی‌کم‌وکاست به خزانه برمی‌گرداند.
- **در رابط:** کارت «حجم این نشست» در صفحهٔ اتصال (مجموع، سرعت ↓/↑ هنگام جریان
  داده، تفکیک آپلود/دانلود هنگام سکون) و دو کارت تازه در صفحهٔ آمار — **حجم
  امروز** و **مجموع حجم**. نشستی که از نیمه‌شب می‌گذرد، بایت‌هایش را با همان سهم
  زمانیِ دقیقه‌هایش میان سطل‌های روزانه تقسیم می‌کند تا عددهای روزانه باز هم با
  مجموع یکی شوند.

### ۲. پورت اشغال — پرسش، و هر پاسخ چه می‌کند

| دکمه | چه اتفاقی می‌افتد |
| --- | --- |
| **بستن برنامه و اتصال دوباره** | فهرست دقیق برنامه‌ها (نام، pid، خط فرمان) را نشان می‌دهد و یک بار دیگر تأیید می‌گیرد. پس از تأیید، سمت main فهرست اشغال‌کننده‌ها را دوباره می‌خواند و فقط همان pidهای نشان‌داده‌شده را می‌بندد، بعد وصل می‌شود. |
| **انتخاب پورت آزاد** | پورت‌های نامزد را به ترتیب می‌آزماید — اول همان پورت تنظیم‌شده، بعد همسایه‌هایش، بعد بازهٔ موقت سیستم‌عامل — نخستین پورت قابل‌اتصال را در تنظیمات ذخیره و وصل می‌شود. |
| **بررسی دوبارهٔ پورت** | برای وقتی که خودتان برنامهٔ دیگر را بستید: پورت را می‌آزماید و فقط اگر واقعاً آزاد بود وصل می‌شود؛ وگرنه می‌گوید «پورت هنوز آزاد نشده» و اشغال‌کننده‌های فعلی را نشان می‌دهد. |
| **خودم انجامش می‌دهم** | مسئله را پاک می‌کند و به هیچ چیز دست نمی‌زند. |

- **روش تشخیص هم عوض شد.** پورت‌ها حالا با بستن یک سوکت واقعی آزموده می‌شوند، نه
  با تلاش برای اتصال. آزمونِ اتصال فقط پورتی را می‌بیند که *پاسخ می‌دهد*، پس
  سوکتی که بسته شده و بی‌صدا بسته‌ها را دور می‌ریزد — سرویسی وسط بالا آمدن، بازهٔ
  پورت رزروشدهٔ Hyper-V/WSL در ویندوز، یا یک listener باقی‌مانده — آزاد به نظر
  می‌آمد، هسته اجرا می‌شد و خطا به شکل `address already in use` خودِ Xray
  می‌آمد، بدون هیچ اطلاعات قابل اقدامی.
- **یافتن اشغال‌کننده بدون وابستگی و به‌تفکیک سیستم‌عامل است:** `netstat -ano`
  (TCP و UDP) به‌همراه `tasklist` برای نام‌ها در ویندوز؛ `lsof -Fpcn -nP -i :<port>`
  در مک و به‌عنوان مسیر جایگزین در لینوکس؛ و در لینوکسِ بدون `lsof`، inodeهای
  LISTEN در `/proc/net/tcp{,6}` (و هر سوکت UDP روی آن پورت) که از راه
  `/proc/<pid>/fd` به pid برمی‌گردند، با نام فرایند از `comm` و خط فرمانش از
  `cmdline`. فهرست خالی هم یک پاسخ معتبر است — فرایند بدون دسترسی مدیر نمی‌تواند
  سوکت دیگر کاربران را ببیند — و آن‌وقت پنجره همین را می‌گوید و دو اقدامی را پیش
  می‌گذارد که به نام نیاز ندارند.
- **بستن دو لایه نگهبان دارد.** سمت main هرگز به فهرست pid رندرر اعتماد نمی‌کند:
  اشغال‌کننده‌ها را دوباره می‌خواند و با pidهایی که همان پنجرهٔ تأیید واقعاً نشان
  داده بود اشتراک می‌گیرد. روی آن، `isSafeToKill` pid خود ناکسلو، هستهٔ Xrayای
  که ناکسلو اجرا کرده و هر چیزی ≤ ۱ را رد می‌کند — هر طور که فراخوان خواسته
  باشد. در POSIX اول SIGTERM، تا ۱٫۵ ثانیه مهلت، بعد SIGKILL و راستی‌آزمایی
  نتیجه؛ در ویندوز `taskkill /PID <pid> /T /F` و سپس بازبینی با `tasklist`، چون
  کد خروجیِ خودِ آن دستور به‌تنهایی دلیل نمی‌شود.
- **خودِ پیام خطا هم بهتر شد:** «پورت ۱۰۸۰۸ توسط برنامهٔ دیگری اشغال شده است
  (xray (4321)، firefox (77))».
- **پورتی که بعد از یک اقدام هنوز اشغال است، مسئلهٔ تازه‌ای منتشر می‌کند** تا
  پنجره با عددهای نو باز شود، نه اینکه جملهٔ کهنه روی صفحه بماند.

### ۳. چیزهایی که این انتشار عوض *نمی‌کند*

- بک‌اند Rust/Tauri، کلاینت اندروید و تست‌هایشان: دست‌نخورده. shim رابطِ نسخهٔ
  Rust قرارداد تازه را خنثی پاسخ می‌دهد — بدون حجم زنده (کارتش «—» نشان می‌دهد
  نه عدد ساختگی)، بدون اشغال‌کنندهٔ پورت، و با پاسخ بومی‌شدهٔ «پورت را دستی
  تغییر دهید» برای دو اقدامی که به دسترسی سیستم‌عاملِ بیرون وب‌ویو نیاز دارند.
- تنظیمات، سرورها، پروفایل‌ها، تم‌ها و تاریخچهٔ تست سرعت شما همان‌طور که هستند
  منتقل می‌شوند. نشست‌های ثبت‌شده پیش از ۱٫۲۰٫۳ فقط حجم ندارند و صفر بایت خوانده
  می‌شوند — پالایگر خزانه فیلدها را پر می‌کند، پس تاریخچهٔ قدیمی بعد از ارتقا
  همچنان جمع زده می‌شود و نمودار دارد.
- وب‌سایت همان‌جا می‌ماند که ۱٫۲۰٫۲ گذاشتش: روی هاست، بیرون از این مخزن.

### ۴. از ۱٫۲۰٫۲ باقی مانده — پاک‌سازی تاریخچه (فقط به دست مالک)

حذف `website/` از درخت، آن را از تاریخچهٔ گیت بیرون نبرد. پاک‌سازی یک
force-push به `main` به‌همراه ساخت مجدد تگ‌هاست، برای همین عمداً بخشی از هیچ
شاخه/PR نیست؛ مالک آن را روی یک کلون کامل اجرا می‌کند:

```bash
git clone --mirror https://github.com/Manixpcshot/Naxlo-tun.git naxlo.git
cd naxlo.git && pip install git-filter-repo
git filter-repo --path website/ --invert-paths --force
# تگ‌های ریلیز را روی کامیت‌های بازنویسی‌شده بسازید، سپس:
git push --force origin main && git push --force origin --tags
```

ریلیزها نام و assetهایشان را نگه می‌دارند (به نام تگ آویزان‌اند)؛ permalinkهای
PR به SHAهای قدیمی 404 می‌دهند که انتظار می‌رود. گیت‌هاب ممکن است آبجکت‌های
قدیمی را تا جمع‌آوری زباله‌هایش با SHA خام در دسترس نگه دارد — برای پاک‌سازی
کامل، بعدش از پشتیبانی گیت‌هاب بخواهید.

### ۵. تست‌ها: ۸۸ محلی (پیش‌تر ۷۵)، ۲۹ Rust، ۱۳ اندروید

پین‌های تازه کدک protobuf/gRPC را پوشش می‌دهند (varintها، فریم‌هایی که از مرز
تکه‌های داده دوباره سرهم می‌شوند، رمزگشایی `QueryStats`، جمع‌زدن فقط اینباندهای
خودمان، و اینکه «نبودِ شمارشگر منطبق یعنی null، نه صفرِ بی‌صدا»)، پالایگرهای
شمارندهٔ کارت شبکه در هر سه سیستم‌عامل، محاسبهٔ تفاضلی که با ریست‌شدنِ شمارنده
منفی نمی‌شود، پالایگرهای پورت (`netstat -ano`، `tasklist`، `lsof -F`، inodeهای
`/proc/net/tcp`)، نگهبان بستن، انتخاب پورت نامزد، روشن‌شدن API آمار فقط وقتی
پورت داده شده، و دو پین ساختاری که manager و لایهٔ IPC و پنجرهٔ گفت‌وگو را
می‌خوانند تا ثابت کنند پورت اشغال هنوز به پرسشی با تأیید دو مرحله‌ای ختم می‌شود.

### دانلود

| پلتفرم | فایل‌ها |
| --- | --- |
| ویندوز | `Naxlo-Setup-1.20.3.exe`، `Naxlo-Portable-1.20.3.exe`، `Naxlo-Rust-Setup-1.20.3.exe` (+ `.sha256`) |
| لینوکس | `Naxlo-Rust-v1.20.3-linux-amd64.AppImage`، `…-amd64.deb` (هرکدام + `.sha256`) |
| مک | `Naxlo-Rust-v1.20.3-macos-arm64.dmg` (+ `.sha256`) — Apple Silicon؛ ورک‌فلو Tauri روی رانر arm64 می‌سازد، پس بستهٔ x64 وجود ندارد |
| اندروید | `Naxlo-android-v1.20.3-debug.apk`، `Naxlo-android-v1.20.3-unsigned.apk` |

`SHA256SUMS.txt` سه فایل اجرایی ویندوز را پوشش می‌دهد؛ هر بستهٔ Rust هم `.sha256`
خودش را دارد.
