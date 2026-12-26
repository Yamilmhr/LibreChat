# راه‌اندازی گام اول

یک سرور بدون GPU، پشت nginx که از قبل روی سرور هست، با دامنه `chat.iransolarpv.ir`. سرویس‌های دیگر سرور (مثل `sepad.iransolarpv.ir`) دست نمی‌خورند.

سه حالت دارد که در `.env` انتخاب می‌شود:

| حالت | فایل تنظیمات | مدل | هزینه | کجا |
|---|---|---|---|---|
| **آزمایشی (پیش‌فرض)** | `librechat.local.yaml` | مدل کوچک Qwen روی همین سرور با Ollama | رایگان | سرور ایران |
| **اصلی** | `librechat.yaml` | Claude، Gemini و GPT از طریق OpenRouter | به‌ازای مصرف | سرور خارج از ایران (اروپا) |
| **کلید مستقیم** | `librechat.direct.yaml` | هر سرویسی که کلیدش را بگذارید: ChatGPT، Claude، Gemini، DeepSeek، Qwen، Kimi، Muse، MiniMax، AvalAI | به‌ازای مصرف، به خود هر سرویس | سرور خارج از ایران (اروپا) |

```
کاربر ──▶ nginx سرور (HTTPS) ──▶ LibreChat روی 127.0.0.1:3080 ──┬─ MongoDB      (گفتگوها و کاربران)
                                        ├─ Meilisearch  (جستجو در گفتگوها)
                                        └─ rag_api + pgvector (چت با فایل)
                                              │
                                              ▼
          حالت آزمایشی: Ollama روی همین سرور  |  حالت اصلی: OpenRouter
```

## پیش‌نیازها

- سرور لینوکس با حداقل ۴ هسته و ۸ گیگابایت رم، با Docker و Docker Compose
- رکورد A زیردامنه `chat.iransolarpv.ir` روی `185.8.175.222` (در پنل DNS دامنه اضافه کنید)
- nginx روی سرور، و پورت‌های ۸۰ و ۴۴۳ باز از اینترنت (Let's Encrypt برای صدور گواهی به هر دو نیاز دارد)
- پورت ۳۰۸۰ روی سرور آزاد باشد. اگر نبود، `API_PORT` در `.env` و پورت داخل `nginx/librechat.conf` را عوض کنید
- حالت آزمایشی به هیچ کلید یا سرویس خارجی نیاز ندارد. حالت اصلی کلید OpenRouter و یک کلید Embedding (مثلاً OpenAI) می‌خواهد.

## مراحل

۱. ریپو را روی سرور کلون کنید و وارد این پوشه شوید. اگر ریپو خصوصی است، git نام کاربری و یک Personal Access Token گیت‌هاب می‌خواهد:

```bash
git clone -b claude/busy-euler-rtbrq0 https://github.com/Yamilmhr/LibreChat.git
```

```bash
cd LibreChat/deploy/phase1
```

۲. فایل `.env` را با کلیدهای امنیتی تصادفی بسازید:

```bash
./setup.sh
```

۳. مقدارهای `CHANGE_ME` را جایگزین کنید:

- در `.env`: نام برند (`APP_TITLE`). در حالت آزمایشی چیز دیگری لازم نیست.
- فقط برای حالت اصلی: در `.env` بخش «Mode» را به OpenRouter برگردانید، `OPENROUTER_KEY` و بخش RAG را پر کنید. در `librechat.yaml` مدل‌ها از قبل پر شده‌اند (Claude Haiku، Sonnet و Opus 5.5، Gemini 4 Hydrogen و GPT-6.1 Terra). برای عوض‌کردن، شناسه را از openrouter.ai/models بردارید. قیمت هر مدل را LibreChat خودش از OpenRouter می‌گیرد و کسر اعتبار کاربران از روی همان حساب می‌شود.

- فقط برای حالت کلید مستقیم: بخش «[کلید مستقیم هر سرویس](#کلید-مستقیم-هر-سرویس)» را ببینید.

پیشنهاد: در داشبورد OpenRouter برای همین کلید سقف اعتبار بگذارید تا یک خطا یا حلقه بی‌پایان نتواند کل اعتبار را مصرف کند.

سپس بررسی کنید چیزی جا نمانده باشد:

```bash
./setup.sh --check
```

۴. سرویس‌ها را بالا بیاورید:

```bash
docker compose up -d
```

۵. فقط در حالت آزمایشی: مدل چت و مدل Embedding را یک بار دانلود کنید (حدود ۱٫۳ گیگابایت):

```bash
docker compose exec ollama ollama pull qwen2.5:1.5b
```

```bash
docker compose exec ollama ollama pull nomic-embed-text
```

اگر رم آزاد دارید (حدود ۲٫۵ گیگابایت بیشتر)، `qwen2.5:3b` پاسخ‌های بهتری می‌دهد. در آن صورت نام مدل را در `librechat.local.yaml` هم عوض کنید.

۶. سایت چت را به nginx اضافه کنید:

```bash
cp nginx/librechat.conf /etc/nginx/sites-available/librechat && ln -s /etc/nginx/sites-available/librechat /etc/nginx/sites-enabled/librechat
```

```bash
nginx -t && systemctl reload nginx
```

اگر `nginx -t` خطا داد، reload نکنید و خطا را بفرستید. سایت‌های قبلی تا وقتی reload نشود، دست نمی‌خورند.

گواهی HTTPS را بگیرید. certbot بلوک HTTPS و انتقال از HTTP به HTTPS را خودش به همین فایل اضافه می‌کند:

```bash
apt install -y certbot python3-certbot-nginx
```

```bash
certbot --nginx -d chat.iransolarpv.ir
```

**اگر دامنه پشت proxy کلودفلر است** (ابر نارنجی، با Origin Certificate کلودفلر روی سرور): به‌جای `librechat.conf` و certbot، از `nginx/librechat-cloudflare.conf` استفاده کنید. اول فهرست IPهای کلودفلر را بسازید تا LibreChat IP واقعی کاربران را ببیند. محدودیت‌های ورود و پیام به‌ازای IP شمرده می‌شوند:

```bash
{ for ip in $(curl -fsS https://www.cloudflare.com/ips-v4) $(curl -fsS https://www.cloudflare.com/ips-v6); do echo "set_real_ip_from $ip;"; done; echo "real_ip_header CF-Connecting-IP;"; } > /etc/nginx/snippets/cloudflare-realip.conf
```

```bash
cp nginx/librechat-cloudflare.conf /etc/nginx/sites-available/librechat && ln -s /etc/nginx/sites-available/librechat /etc/nginx/sites-enabled/librechat
```

```bash
nginx -t && systemctl reload nginx
```

مسیر گواهی و کلید در این فایل باید با سایت‌های دیگر سرور یکی باشد. گواهی باید `chat` را هم پوشش دهد (Origin Certificate پیش‌فرض کلودفلر `*.iransolarpv.ir` را پوشش می‌دهد).

بررسی کنید LibreChat بالا آمده باشد:

```bash
docker compose logs --tail 50 api
```

۷. کاربران خودشان از صفحه ورود ثبت‌نام می‌کنند و تا تأیید شما نمی‌توانند وارد شوند (بخش «مدیریت کاربران» را ببینید). اگر می‌خواهید حساب را خودتان بسازید، بدون نیاز به تأیید:

```bash
docker compose exec -w /app api npm run create-user -- user@example.com "Full Name" username
```

بدون آرگومان هم اجرا می‌شود و اطلاعات را مرحله‌به‌مرحله می‌پرسد.

۸. اعتبار یک کاربر را افزایش دهید (همین کار از داخل برنامه هم ممکن است، بخش «اعتبار کاربران» را ببینید). هر ۱٬۰۰۰٬۰۰۰ اعتبار معادل یک دلار هزینه مدل است. در حالت آزمایشی پیام‌ها هزینه‌ای ندارند و اعتبار کم نمی‌شود:

```bash
docker compose exec -w /app api npm run add-balance -- user@example.com 1000000
```

۹. بسته شروع Marketplace را بارگذاری کنید: ۸ دستیار و ۱۲ قالب پرامپت برای نوشتن مقاله فارسی و انگلیسی (`starter/pack.json`). اسکریپت با حساب مدیر وارد می‌شود، هر مورد را که هنوز ندارید می‌سازد و در Marketplace منتشر می‌کند. اجرای دوباره چیزی را تکراری نمی‌سازد:

```bash
docker compose cp starter api:/tmp/starter
```

```bash
docker compose exec -e SEED_EMAIL=you@example.com api node /tmp/starter/seed.mjs
```

رمز حساب را می‌پرسد. دستیارها با مدل آزمایشی ساخته می‌شوند. برای مدل دیگری `-e SEED_PROVIDER=... -e SEED_MODEL=...` را هم بدهید. روی سرور اصلی با OpenRouter مثلاً: `-e SEED_PROVIDER=OpenRouter -e SEED_MODEL=anthropic/claude-sonnet-5.5`.

اگر بسته را قبلاً بارگذاری کرده‌اید، برای گرفتن تغییرهای تازه `--update` را اضافه کنید:

```bash
docker compose cp starter api:/tmp/starter
```

```bash
docker compose exec -e SEED_EMAIL=you@example.com api node /tmp/starter/seed.mjs --update
```

- تغییرهایی که خودتان در برنامه روی همین دستیارها و قالب‌ها داده‌اید بازنویسی می‌شود. مدل دستیارها عوض نمی‌شود، مگر `SEED_PROVIDER` یا `SEED_MODEL` را بدهید.
- نسخه تازه دستیاری که ابزار جدید گرفته در صف بررسی Marketplace می‌ماند تا مدیر تأییدش کند.
- هر حساب روزی ۲۰ نسخه می‌تواند منتشر کند. اگر `LISTING_LIMIT_REACHED` دیدید، فردا همان دستور را دوباره بزنید.
- چهار دستیارِ نگارش فارسی، نگارش انگلیسی، پاسخ به داوران و مرور ادبیات خودشان مقاله جستجو می‌کنند. مدل آزمایشی کوچک در کار با ابزار ضعیف است؛ برای این‌ها مدل قوی‌تری بدهید، مثلاً `-e SEED_PROVIDER=AvalAI -e SEED_MODEL=glm-5.3`.

۱۰. **جستجوی مقاله (MCP):** سرویس `scholar` مقاله‌های واقعی را از OpenAlex و arXiv پیدا می‌کند (به ترتیب ارتباط، پراستنادترین یا تازه‌ترین)، از یک مقاله به کارهای ارجاع‌دهنده و مرتبط می‌رسد، DOI را بررسی می‌کند و ارجاع APA، IEEE، ونکوور یا BibTeX می‌سازد، تا ۲۰ مورد در یک بار. حالت‌های «دستیار پژوهش» و «نگارش مقاله» از آن استفاده می‌کنند و کاربر از منوی ابزارهای گفتگو هم می‌تواند روشنش کند. با `docker compose up -d` همراه بقیه بالا می‌آید. سرور باید به `api.openalex.org`، `api.crossref.org`، `export.arxiv.org` و `doi.org` دسترسی داشته باشد. برای DOIهای arXiv و Zenodo به `data.crosscite.org` هم نیاز است، چون `doi.org` درخواست را به آن می‌فرستد. بعد از به‌روزرسانی ریپو:

```bash
docker compose pull scholar && docker compose up -d scholar
```

بررسی:

```bash
docker compose exec scholar wget -qO- "https://api.openalex.org/works?search=solar&per-page=1" | head -c 200
```

## نکته‌ها

- **زبان فارسی:** رابط کاربری با انگلیسی باز می‌شود (`defaultLanguage`). کاربر می‌تواند از تنظیمات، فارسی را انتخاب کند.
- **خروجی Word:** با `wordExport` روشن است. دکمه‌اش در پنل سند، منوی «…» زیر هر پاسخ، و Export گفتگو است. متن فارسی راست‌به‌چپ و با قلم B Nazanin نوشته می‌شود؛ این قلم باید روی کامپیوتر کاربر نصب باشد. نام قلم‌ها را می‌شود در همین تنظیم عوض کرد.
- **اگر گواهی صادر نشد:** معمولاً یعنی رکورد DNS هنوز منتشر نشده یا پورت ۸۰ بسته است. خروجی certbot را بررسی کنید.
- **سرور بدون nginx:** اگر روی سروری اجرا می‌کنید که هیچ برنامه‌ای پورت‌های ۸۰ و ۴۴۳ را نگرفته، به‌جای گام ۶ می‌توانید Caddy همین مجموعه را فعال کنید: در `.env` به `COMPOSE_PROFILES` مقدار `,caddy` را اضافه کنید.
- **کیفیت مدل آزمایشی:** این مدل کوچک برای آزمودن خود پلتفرم است (ورود، چت، آپلود فایل، جستجو، پروژه‌ها). پاسخ‌هایش، به‌خصوص به فارسی، ساده و گاهی نادرست است. پیش از دعوت کاربران این را به آن‌ها بگویید.
- **اگر دانلود مدل‌های Ollama کند بود یا خطا داد:** `ollama pull` از جای قطع‌شده ادامه می‌دهد؛ با `Ctrl+C` متوقف و دوباره اجرا کنید. اگر مخزن Ollama از سرور در دسترس نبود، فایل مدل باید از منبع دیگری روی سرور منتقل شود.
- **اگر دریافت image ها خطا داد:** در مستندات میزبان سرورتان دنبال mirror برای Docker بگردید، یا LibreChat را از سورس همین ریپو بسازید (بخش `build` در `docker-compose.yml`).
- **پیشنهاد سؤال بعدی:** زیر هر پاسخ تمام‌شده، مدل محلی سه سؤال بعدی پیشنهاد می‌دهد و کلیک روی هرکدام همان را می‌فرستد. هر بار یک فراخوانی دیگر مدل است، پس روی سرور بدون GPU چند ثانیه بار اضافه دارد. برای خاموش‌کردن در `librechat.local.yaml` بنویسید `followUps.enabled: false` و `docker compose restart api` بزنید.
- **پشتیبان‌گیری:** پوشه `data/` و volume های `pgdata` و `librechat-data` داده‌های کاربران را نگه می‌دارند.
- **به‌روزرسانی:**

```bash
docker compose pull && docker compose up -d
```

## کلید مستقیم هر سرویس

در این حالت به‌جای OpenRouter، کلید خود هر سرویس را می‌گذارید. هر سرویسی که کلید داشته باشد در منوی مدل ظاهر می‌شود و سرویس بدون کلید پنهان می‌ماند.

| خط در `.env` | سرویس | کلید را از کجا بگیرید |
|---|---|---|
| `OPENAI_API_KEY` | ChatGPT | platform.openai.com |
| `ANTHROPIC_API_KEY` | Claude | platform.claude.com |
| `GOOGLE_KEY` | Gemini | aistudio.google.com |
| `DEEPSEEK_API_KEY` | DeepSeek | platform.deepseek.com |
| `QWEN_API_KEY` | Qwen | Alibaba Cloud Model Studio، منطقه سنگاپور |
| `KIMI_API_KEY` | Kimi | platform.kimi.ai |
| `MUSE_API_KEY` | Muse | dev.meta.ai |
| `MINIMAX_API_KEY` | MiniMax | platform.minimax.io |
| `AVALAI_API_KEY` | AvalAI، مدل‌های باز چند شرکت با یک کلید | avalai.ir |

۱. در `.env` این خط‌ها را تنظیم کنید و کلیدهایی را که دارید جلوی خط خودشان بنویسید:

```
LIBRECHAT_CONFIG=librechat.direct.yaml
COMPOSE_PROFILES=
```

۲. سرویس چت را دوباره بسازید. `restart` کافی نیست، چون `.env` فقط هنگام ساخت کانتینر خوانده می‌شود:

```bash
docker compose up -d --force-recreate api
```

حالت‌های «سریع»، «کدنویس»، «دستیار پژوهش» و «نگارش مقاله» خودشان روی اولین سرویسی اجرا می‌شوند که کلید دارد. ترتیب ترجیح در `librechat.direct.yaml`، زیر `preset` و `fallbacks` هر حالت است.

- اشتراک ماهانه ChatGPT، Claude یا Gemini کلید API نیست. API حساب و شارژ جداگانه دارد.
- این حالت برای سرور خارج از ایران است.
- فهرست مدل‌ها و قیمت‌ها دستی است. برای مدل تازه، شناسه را به `models` و قیمتش را به `tokenConfig` اضافه کنید.
- چت با فایل به مدل Embedding جدا نیاز دارد (بخش RAG در `.env`).

### AvalAI روی سرور آزمایشی

`AVALAI_API_KEY` در `librechat.local.yaml` هم کار می‌کند، پس لازم نیست فایل تنظیمات را عوض کنید. کلید را در `.env` بگذارید و سرویس چت را با همان دستور بالا دوباره بسازید.

- **انتخاب مدل:** در منوی مدل، AvalAI و بعد یکی از مدل‌هایش را انتخاب کنید. حالت‌های آماده خودشان روی AvalAI اجرا می‌شوند: «سریع» با `deepseek-flash`، «کدنویس» با `kimi-k2.7-code`، «دستیار پژوهش» و «نگارش مقاله» با `glm-5.3`. بدون کلید، همه روی مدل محلی می‌مانند.
- **فهرست مدل‌ها:** از مدل‌های نوشته‌شده در `models.default`، آن‌هایی دیده می‌شوند که AvalAI هم موجود اعلام کند. برای افزودن مدل، شناسه‌اش را آنجا و قیمتش را در `tokenConfig` بنویسید.
- **هزینه:** استفاده از AvalAI، برخلاف مدل محلی، از اعتبار کاربر و شارژ حساب شما کم می‌کند.

## فایل PDF

مدل‌های AvalAI، DeepSeek، Kimi و مانند آن‌ها فایل PDF را نمی‌پذیرند، پس متن PDF هنگام پیوست استخراج و فرستاده می‌شود (`fileConfig` در `librechat.local.yaml` و `librechat.direct.yaml`). OpenAI، Anthropic، Google و OpenRouter خود فایل را می‌گیرند. PDF اسکن‌شده متن ندارد و با پیام «No text found in document» رد می‌شود.

## مدیریت کاربران

با حساب مدیر، از منوی حساب (پایین نوار کناری) گزینه Manage users را بزنید. تعداد ثبت‌نام‌های منتظر کنار همین گزینه دیده می‌شود. برای هر حساب وضعیت، آخرین فعالیت، اعتبار باقی‌مانده و مصرف ۳۰ روز اخیر را می‌بینید و می‌توانید:

- ثبت‌نام را تأیید یا رد کنید (Approve، Reject).
- حساب را تعلیق کنید (Suspend): کاربر از همه دستگاه‌ها خارج می‌شود و پاسخ در حال تولید او متوقف می‌شود. گفتگوها و فایل‌هایش می‌ماند و با Reactivate برمی‌گردد.
- اعتبار باقی‌مانده را روی عدد دلخواه بگذارید (Set credits). با صفر، کاربر وارد می‌شود و گفتگوهایش را می‌خواند ولی پیام‌های هزینه‌دار رد می‌شوند.

ثبت‌نام با `ALLOW_REGISTRATION=true` در `.env` باز می‌شود و شرط تأیید با `registration.approval: true` در فایل YAML. ایمیل تنظیم نشده است، پس کاربر از تأیید شما خودکار باخبر نمی‌شود و باید به او خبر بدهید. حسابی که با `create-user` ساخته شود منتظر تأیید نمی‌ماند. تغییرها در گزارش ممیزی ثبت می‌شوند.

## اعتبار کاربران

**کاربر:** در تنظیمات، بخش حساب و قسمت «Add credits»، یک بسته را انتخاب می‌کند و درخواست می‌فرستد. اگر بخواهد، یادداشتی هم برای مدیر می‌نویسد، مثلاً کی و چطور پرداخت کرده. وضعیت درخواست‌هایش (در انتظار، اضافه‌شده، ردشده با دلیل) همان‌جا دیده می‌شود و درخواستِ در انتظار را می‌تواند لغو کند.

**مدیر:** در همان قسمت، زیر «Credit requests»، درخواست‌های در انتظار را تأیید یا رد می‌کند. با تأیید، اعتبار همان لحظه اضافه می‌شود. از همان‌جا می‌تواند با ایمیل، مستقیماً به یک حساب اعتبار بدهد. هر درخواست فقط یک بار اعتبار می‌گیرد، حتی اگر دو مدیر هم‌زمان تأیید کنند.

بسته‌ها و متن راهنما در بخش `credits` فایل `librechat.local.yaml` تعریف شده‌اند. روی سرور آزمایشی قیمتی ندارند. برای خاموش‌کردن، `enabled: false` بگذارید.

### پرداخت با کارت (فقط سرور اروپا)

در `librechat.yaml` بسته‌ها قیمت یورویی دارند و Stripe روشن است. قیمت‌ها پیشنهاد اولیه‌اند. خودتان طوری تنظیم کنید که هزینه OpenRouter، کارمزد Stripe و مالیات را پوشش دهد.

۱. در داشبورد Stripe از Developers > API keys کلید `sk_...` را بردارید.

۲. در Developers > Webhooks یک endpoint با نشانی `https://دامنه-چت/api/credits/webhook/stripe` بسازید، با این رویدادها: `checkout.session.completed`، `checkout.session.async_payment_succeeded`، `checkout.session.async_payment_failed` و `checkout.session.expired`. کلید امضای آن (`whsec_...`) را بردارید.

۳. هر دو را در `.env` بگذارید (`STRIPE_SECRET_KEY` و `STRIPE_WEBHOOK_SECRET`) و `docker compose up -d api` را اجرا کنید. کلیدها را هیچ‌جا جز `.env` نگذارید.

پس از پرداخت، Stripe کاربر را به چت برمی‌گرداند و اعتبار با پیام Stripe اضافه می‌شود. معمولاً چند ثانیه طول می‌کشد. پرداختی که مبلغ یا واحد پولش با بسته نخواند، اعتبار نمی‌گیرد و «Failed» نشان داده می‌شود. اول با کلیدهای حالت آزمایشی (`sk_test_...`) و کارت `4242 4242 4242 4242` امتحان کنید. تا وقتی کلیدها خالی باشند، فقط درخواست دستی نشان داده می‌شود.

## نوشتن مقاله کنار چت

در حالت «نگارش مقاله»، متن بلند (پیش‌نویس، یک بخش از مقاله) در پنل کنار چت به شکل سند باز می‌شود. آن‌جا می‌شود متن را خواند، کپی کرد و ویرایش کرد و هم‌زمان گفتگو را ادامه داد. این بخش به تنظیم دیگری نیاز ندارد. مدل آزمایشی ۱.۵B همیشه قالب سند را رعایت نمی‌کند. با مدل قوی‌تر سرور اروپا نتیجه بهتر است.

### کتابخانه سندها (اختیاری)

کتابخانه، سندها را با تاریخچه نسخه‌ها نگه می‌دارد و عاملی (agent) که ابزار کتابخانه را دارد، سند را می‌سازد و بخش‌به‌بخش ویرایش می‌کند. محتوای سندها را کاربر یا مدل نوشته، پس از نشانی دیگری جز نشانی چت نمایش داده می‌شود. برای روشن‌کردنش:

۱. در Cloudflare یک رکورد `A` با نام `art` به IP سرور (`185.8.175.222`) بسازید، با ابر نارنجی.

۲. در `/etc/nginx/sites-available/librechat` در هر دو خط `server_name` بعد از `chat.iransolarpv.ir` بنویسید `art.iransolarpv.ir`. اگر از certbot استفاده می‌کنید، گواهی را برای هر دو نام بگیرید (`certbot --nginx -d chat.iransolarpv.ir -d art.iransolarpv.ir`). بعد:

```bash
nginx -t && systemctl reload nginx
```

۳. در `librechat.local.yaml` این بخش را اضافه کنید، و زیر `endpoints:` (هم‌سطح `custom:`) بخش `agents:` را:

```yaml
exhibits:
  enabled: true
  origin:
    url: 'https://art.iransolarpv.ir'
```

```yaml
  agents:
    capabilities: [deferred_tools, execute_code, file_search, web_search, artifacts, subagents, actions, context, skills, memory, ask_user_question, tools, ocr, artifact_tools]
```

۴. سرویس را دوباره راه بیندازید:

```bash
docker compose restart api
```

۵. در سازنده عامل (Agent Builder)، برای عامل نویسنده ابزار کتابخانه سند را روشن و ذخیره کنید. کار با ابزارها برای مدل ۱.۵B سخت است، پس این بخش بیشتر برای سرور اروپا با مدل قوی‌تر است.

## قدم‌های بعدی

- OCR و آزمایش کیفیت پردازش اسناد
- جستجوی وب
- درگاه پرداخت ریالی: کد پرداخت برای درگاه دوم آماده است و فقط پیاده‌سازی همان درگاه لازم است
