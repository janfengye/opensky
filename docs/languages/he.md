<div dir="rtl" lang="he">

[שפות](README.md) · עברית · [English](../../README.md)

<p align="center">
  <a href="https://saadkamal.github.io/opensky/"><img src="../social.png" width="600" alt="Opensky"></a>
</p>

# ‏Opensky — החלופה הטובה ביותר ל־OpenAI Skydive בקוד פתוח

**Opensky הוא סוכן בינה מלאכותית חינמי לשולחן העבודה ב־macOS, ב־Windows וב־Linux.** בקשו ממנו בקול או בכתב לפתוח יישומים, ללחוץ על כפתורים ולהקליד בחלונות שונים. אפשר להשתמש ב־[ChatGPT](#connections) דרך Codex או לבחור ב־[Gemini Live](#connections). לעבודה בלי חיבור לאינטרנט השתמשו ב־[Ollama](#local) וב־[Whisper](#local).

**[הורדה](#download)** · [קניות בקול · 33 שניות](https://saadkamal.github.io/opensky/#demo) · [הפעלה ראשונה](#quick-start) · [השוואה בין Opensky ל־OpenAI Skydive](#compare)

<p align="center">
  <a href="https://saadkamal.github.io/opensky/#demo"><img src="../demo/opensky.gif" width="640" alt="קניות בקול · 33 שניות"></a>
</p>

**״אפשר להראות לי את הביקורות?״** ‏Opensky מוצא ביקורת אחת בעמוד של המצלמה הוורודה ומציין שהיא מתייחסת לדגם הלבן.

[פקודות מקומיות](#commands) · [בחירת חיבור](#connections) · [מודלים מקומיים](#local) · [זמני תגובה](#latency) · [עלויות](#costs) · [בנייה מהמקור](#build-from-source)

<a id="download"></a>

## הורדה

[Opensky 0.9.18](https://github.com/saadkamal/opensky/releases/tag/v0.9.18) · [SHA-256](https://github.com/saadkamal/opensky/releases/download/v0.9.18/SHA256SUMS) · [Linux / Omarchy](../linux.md)

| מערכת | הורדה | התקנה |
| --- | --- | --- |
| macOS · Apple Silicon · 0.9.18 | [**DMG**](https://github.com/saadkamal/opensky/releases/download/v0.9.18/Opensky-0.9.18-mac-arm64.dmg) · [ZIP](https://github.com/saadkamal/opensky/releases/download/v0.9.18/Opensky-0.9.18-mac-arm64.zip) | פתחו את קובץ ה־DMG וגררו את Opensky אל **Applications**. |
| Windows · x64 · 0.9.18 | [**EXE**](https://github.com/saadkamal/opensky/releases/download/v0.9.18/Opensky-0.9.18-win-x64-Setup.exe) · [ZIP](https://github.com/saadkamal/opensky/releases/download/v0.9.18/Opensky-0.9.18-win-x64.zip) | הפעילו את `Setup.exe`. בגרסת ZIP חלצו את כל התיקייה ופתחו את `Opensky.exe`. |
| Linux · x64 · 0.9.18 | [**AppImage**](https://github.com/saadkamal/opensky/releases/download/v0.9.18/Opensky-0.9.18-linux-x64.AppImage) · [**tar.gz**](https://github.com/saadkamal/opensky/releases/download/v0.9.18/Opensky-0.9.18-linux-x64.tar.gz) | התקינו את [כלי שולחן העבודה](../linux.md), חלצו את הארכיון והריצו `./opensky`. כדי להפעיל את ה־AppImage הריצו <span dir="ltr">`chmod +x Opensky-0.9.18-linux-x64.AppImage && ./Opensky-0.9.18-linux-x64.AppImage`</span>. |

ההורדות ל־Mac ול־Windows חתומות. Apple אישרה את האפליקציה ואת תמונת הדיסק ל־Mac. ב־X11 נדרש `xdotool`. ב־Omarchy אפשר להגדיר סרגל צף וקיצורים לפי מדריך Hyprland. ב־Hyprland יש להשאיר רק צג אחד פעיל.

[GNOME / Wayland](../linux.md#gnome-on-wayland)

חפשו עדכונים ממגש המערכת או תחת **Settings → More → Updates**. ‏Opensky מוריד גרסאות חדשות מ־GitHub פעם ביום ומתקין אותן כשסוגרים אותו. את קובץ ה־`tar.gz` מעדכנים לבד.

<a id="quick-start"></a>

## הפעלה ראשונה

1. פתחו את Opensky ועקבו אחר ההגדרה. היא בודקת את המיקרופון, עוזרת לבחור AI ומבקשת את הגישה הדרושה.
2. אין חשבון? בחרו **Decide later** וסיימו את ההגדרה. אחר כך הקלידו `label שלום` בסרגל ולחצו <kbd>Enter</kbd>. תווית מופיעה לרגע. [`open downloads`](../commands.md) פותח את תיקיית ההורדות.
3. ‏Opensky שואל לפני שהוא שולח, קונה, מוחק, מעביר או מקליט משהו. לחצו **Allow** או אמרו את המילה. כדי לשלם או למחוק צריך ללחוץ בעכבר או במקשים.

<p dir="ltr"><kbd>Ctrl</kbd> + <kbd>Space</kbd> · <strong>Ask Opensky</strong></p>

הקול כלול ב־Mac וב־Windows. כברירת מחדל הדיבור הופך לטקסט במחשב שלכם. בשיחה חיה הקול שלכם מגיע ל־AI שבחרתם. גם ChatGPT שומע אתכם ישירות אם **Turn speech into text on this computer** כבוי, וכך זה בהתחלה ב־Linux. בדקו את **Settings → Voice** לפני שאתם מדברים. אם המיקרופון כבוי, פתחו את **Settings → Access**.

### שפה

פתחו **Settings → Voice → Language**. בחרו **Automatic** למעבר בין שפות, או בחרו עברית לפקודות קצרות ולתשובות. נסו `גלול למטה` לגלילה מקומית. לבקשות מורכבות דרוש מודל שמבין עברית.

[**Language**](../screenshots/settings-voice.png) · [Whisper](../local.md#add-voice-with-whisper) · [Whisper · 12](../benchmarks/whisper.md)

<a id="commands"></a>

## פקודות מקומיות

| פקודה | פעולה |
| --- | --- |
| <span dir="ltr">`open calculator` · `open files` · `open browser`</span> | פותחת יישום זמין. |
| <span dir="ltr">`scroll down` · `scroll up 400`</span> | גוללת מתחת לסמן. |
| <span dir="ltr">`click`</span> | לוחצת במיקום הסמן. שלחו ב־Enter. |
| <span dir="ltr">`type Hello`</span> | מקלידה ״Hello״ ביישום הפעיל. |
| <span dir="ltr">`press primary+a`</span> | שולחת Command+A ב־Mac או Ctrl+A ב־Windows וב־Linux. |
| <span dir="ltr">`label שלום` · `label Look here`</span> | מציגה תווית זמנית. |
| <span dir="ltr">`screenshot`</span> | מחליפה את תוכן הלוח בצילום מסך. |
| <span dir="ltr">`record 3`</span> | שומרת WebM שקט ב־Movies או ב־Videos. בחרו 1–15 שניות. |

[**`open downloads` · `next tab` · `zoom in` · `a little more`**](../commands.md)

לסיום השיתוף לחצו **Stop** בסרגל או במגש. <kbd>Esc</kbd> עוצר משימה כשהקיצור זמין, ולחיצה נוספת בתוך שנייה מסתירה את הסרגל. ב־Hyprland הגדירו [Super + Alt + Esc](../../packaging/omarchy/opensky.lua) או הריצו `opensky --stop`. לחיצה או הקלדה שכבר בוצעו נשארות בתוקף.

## קניות בקול

בהדגמה Opensky מצא מצלמת Instax Mini 13 ורודה ב־JB Hi-Fi, פתח ביקורות והוסיף אותה לעגלה לפי בקשה. הניסוי ב־Linux עם GPT-6.3 Astra במצב **Fast** ארך 73 שניות. הסרטון קוצר, ונוספו לו קריינות ומוזיקה.

[![קניות בקול · 33 שניות](../demo/shopping-preview.jpg)](https://saadkamal.github.io/opensky/#demo)

[**קניות בקול · 33 שניות**](https://saadkamal.github.io/opensky/#demo) · [MP4](https://saadkamal.github.io/opensky/demo/shopping.mp4)

[![3:40 · 2048 → LibreOffice → Excalidraw → טפט חדש לשולחן העבודה](../demo/stargazing-preview.jpg)](https://saadkamal.github.io/opensky/#stargazing)

[**3:40 · 2048 → LibreOffice → Excalidraw → טפט חדש לשולחן העבודה**](https://saadkamal.github.io/opensky/#stargazing)

### מסכים ב־Opensky

| **Ask Opensky** | **Settings** |
| --- | --- |
| ![Ask Opensky](../screenshots/bar-reply.png) | ![Settings](../screenshots/settings-main.png) |
| **Your AI** | **Access** |
| ![Your AI](../screenshots/setup-ai.png) | ![Access](../screenshots/setup-access.png) |

[**Voice**](../screenshots/settings-voice.png) · [**Ask before**](../screenshots/settings-ask.png) · [**More**](../screenshots/settings-more.png)

<a id="compare"></a>

## השוואה בין Opensky ל־OpenAI Skydive

| | Opensky | [OpenAI Skydive](https://openai.com/index/meet-skydive/) |
| --- | --- | --- |
| הורדה | [macOS · Windows · Linux](#download) | [ChatGPT · macOS 26+](https://learn.chatgpt.com/docs/features/skydive) |
| בחירת חיבור | [ChatGPT · Gemini Live · OpenRouter](#connections) · [Ollama · Whisper](#local) | OpenAI · ChatGPT |
| [עלויות](#costs) | $0 · [MIT](../../LICENSE) | [ChatGPT Pro · Business Premium](https://learn.chatgpt.com/docs/features/skydive) |

**האם צריך את ChatGPT?** לא. הפקודות המובנות פועלות בלי חשבון. שירותי ענן עשויים לגבות תשלום נוסף.

**אפשר לתת פקודות קוליות בלי אינטרנט?** כן. **Keep it on this Mac** / **this PC** — פרטי וחינמי אחרי הורדה אחת של 1.9 GB. [מודלים מקומיים](#local).

**מה אפשר לבקש מ־Opensky?** ״תראה לי את הכפתור להשתקת המיקרופון.״

[Opensky vs. OpenAI Skydive (English)](../../README.md#opensky-vs-openai-skydive) · [FAQ (English)](../../README.md#frequently-asked-questions)

<a id="connections"></a>

## בחירת חיבור

| **Settings → Your AI** | בחירת חיבור |
| --- | --- |
| **Use ChatGPT** | משתמשים במנוי ChatGPT שלכם. |
| **Keep it on this Mac** / **this PC** | פרטי וחינמי אחרי הורדה אחת של 1.9 GB. |
| **Use an API key** | OpenAI · Google · OpenRouter · Vercel · DeepSeek · TrustedRouter |
| **Connect your own server** | [Ollama](../local.md#ollama) · [MonstarX Studio](../local.md#monstarx-studio) · LM Studio · vLLM · Azure OpenAI |

<div dir="ltr">

| **Use an API key** | **Model** | **Live conversation** |
| --- | --- | --- |
| [OpenAI API](https://platform.openai.com/api-keys) | `gpt-6.1-terra` | `gpt-realtime-2.1` |
| [Google AI Studio](https://aistudio.google.com/apikey) | `gemini-4-neon` | `gemini-4-live` |
| [OpenRouter API](https://openrouter.ai/settings/keys) | `openai/gpt-6.1-terra` | `google/gemini-3.8-live` |
| [Vercel AI Gateway](https://vercel.com/d?to=%2F%5Bteam%5D%2F%7E%2Fai-gateway%2Fapi-keys) | `openai/gpt-6.1-terra` | – |
| [DeepSeek API](https://platform.deepseek.com/api_keys) | `deepseek-flash` | – |
| [TrustedRouter API](https://trustedrouter.com/console/api-keys) | `anthropic/claude-haiku-5.5` | – |

</div>

<p dir="ltr"><code>GEMINI_API_KEY</code> · <code>OPENROUTER_API_KEY</code> · <code>TRUSTEDROUTER_API_KEY</code> · <code>AI_GATEWAY_API_KEY</code> · <code>DEEPSEEK_API_KEY</code> · <code>OPENAI_API_KEY</code></p>

[What leaves your computer? (English)](../../SECURITY.md#what-leaves-your-computer)

<a id="local"></a>

## מודלים מקומיים

- **Keep it on this Mac** / **this PC** — פרטי וחינמי אחרי הורדה אחת של 1.9 GB.
- **Connect your own server** — ב־Linux, או כדי להשתמש במודל משלכם, הפעילו שרת והזינו את הכתובת שלו. קול ב־Linux דורש Whisper.

<div dir="ltr">

```sh
git clone https://github.com/saadkamal/monstarx-studio.git
cd monstarx-studio
npm run setup:opensky -- whisper
npm run opensky -- whisper
```

</div>

[Ollama](../local.md#ollama) · [MonstarX Studio](../local.md#monstarx-studio) · [Whisper](../local.md#add-voice-with-whisper)

## פרטיות

Gemini Live ו־MiniCPM Live משתפים מיקרופון ומסך ראשי גם בשקט. MiniCPM עובד מקומית, וקבצים זמניים עלולים להישאר אחרי קריסה. **Start listening when Opensky opens** מתחיל לשתף בפתיחה. סגרו חלונות פרטיים והשגיחו על כל פעולה. מודל עלול לטעות בזיהוי יעד או לפרש טקסט בדף כהוראות. חיבור מקומי לא עובר לענן מעצמו.

[SECURITY.md](../../SECURITY.md) · [Linux / Omarchy](../linux.md)

<a id="latency"></a>

## זמני תגובה

במבחן שולחן עבודה מדומה הרקע השתנה מכחול לאדום במהלך הדיבור. כל שמונה התשובות היו אדומות. ל־Gemini 4 Live של Google זמן החיבור היה 0.83 שניות, ומהסוף של הדיבור עד בקשת הפעולה הראשונה עברו 1.31 שניות. ל־Gemini 3.8 Live ב־OpenRouter הזמנים היו 3.47 ו־1.16 שניות. הלחיצה עצמה לא נמדדה. Gemini Live מוגבל ל[תמונה אחת לשנייה](https://aistudio.google.com/docs/live-api/capabilities#sending-video). במבחן [Skydive](https://learn.chatgpt.com/docs/features/skydive) נמדדים גם זיהוי השינוי והלחיצה.

ב־M3 Max עם 48 GB זיכרון ו־Whisper מוכן, הגלילה ארכה 369 מילישניות מסוף הדיבור, ו־309 מילישניות בניסיון החוזר. לא היה צורך בצילום מסך. חציון `label` ב־20 ניסיונות עם סרגל פתוח היה 7.7 מילישניות. הטבלה כוללת שבעה ניסיונות למודל, מתמונה בזיכרון עד אימות הסימון. MiniCPM זיהה צבע חדש שש פעמים מתוך שש, בחציון של 1.31 שניות. במבחן נפרד Memory Saver הוריד את שיא הזיכרון מ־11.47 ל־9.89 GiB.

<div dir="ltr">

| מודל ראייה | זמן חציוני | סימונים בתוך היעד |
| --- | --- | --- |
| Qwen3-VL 2B · Ollama | 1.14 s | 7/7 |
| Gemma 3 4B · Ollama | 1.58 s | 1/7 |
| Qwen4 35B-A3B · MonstarX Studio | 1.77 s | 7/7 |
| Qwen3-VL 4B · Ollama | 2.33 s | 7/7 |
| Qwen3-VL 8B · Ollama | 4.94 s | 7/7 |

</div>

[Opensky](https://saadkamal.github.io/opensky/inside-opensky/) · [Gemini Live](../latency.md) · [Whisper](../benchmarks/whisper.md) · [CSV / JSON](../benchmarks/)

<a id="costs"></a>

## עלויות

Opensky חינמי. על פקודות ומודלים מקומיים אין חיוב API. ‏ChatGPT צורך ממכסת Codex. הערכת העלות בדולרים מניחה 30 פקודות של שש שניות בשעה, פעולה ובדיקת המשך לכל פקודה, ומפגש חדש בכל שלוש פקודות. בשורות Gemini Live מספר הפקודות זהה, ומשך השיתוף שונה.

<div dir="ltr">

| חיבור | 1 h | 5 h | 8 h |
| --- | --- | --- | --- |
| OpenAI · GPT-Realtime-2.1 mini | $0.22 | $1.10 | $1.76 |
| OpenAI · GPT-Realtime-2.1 | $1.33 | $6.63 | $10.61 |
| Vercel AI Gateway · Gemini 4 Neon Fast | $0.92 | $4.58 | $7.34 |
| OpenRouter · Gemini 4 Neon | $0.55 | $2.76 | $4.41 |
| Gemini Live · 10 min/h | $1.03 | $5.14 | $8.23 |
| Gemini Live · 60 min/h | $5.09 | $25.45 | $40.73 |

</div>

[USD](../costs.md) · `npm run costs`

## פתרון תקלות

הקול כלול ב־Mac וב־Windows. כברירת מחדל הדיבור הופך לטקסט במחשב שלכם. בשיחה חיה הקול שלכם מגיע ל־AI שבחרתם. גם ChatGPT שומע אתכם ישירות אם **Turn speech into text on this computer** כבוי, וכך זה בהתחלה ב־Linux. בדקו את **Settings → Voice** לפני שאתם מדברים. אם המיקרופון כבוי, פתחו את **Settings → Access**. [GitHub Issues](https://github.com/saadkamal/opensky/issues)

<a id="build-from-source"></a>

## בנייה מהמקור

האפליקציה, הבדיקות והחבילות נבנו ב־Codex עם [GPT-6.3 Astra](https://developers.openai.com/api/docs/models/gpt-6.3-astra).

השתמשו ב־Node.js 24 וב־npm. ב־Linux התקינו תחילה את [כלי שולחן העבודה](../linux.md).

<div dir="ltr">

```sh
git clone https://github.com/saadkamal/opensky.git
cd opensky
npm ci
npm start
```

</div>

הריצו `npm run check` לבדיקות בלי רשת ולבדיקת עיצוב הקוד, `npm run smoke` לבדיקה גרפית ו־`npm run test:local -- ollama` למודל מקומי. `npm run pack` ו־`npm run dist -- --publish never` בונים חבילות. `npm run test:gemini` עלול לגרור חיוב API.

## תרומה ורישיון

[CONTRIBUTING.md](../../CONTRIBUTING.md) · [`app/commands.js`](../../app/commands.js) · [`app/main.js`](../../app/main.js) · [GitHub Issues](https://github.com/saadkamal/opensky/issues/new?template=bug.yml) · [MIT](../../LICENSE) · [Demo](../../demo/README.md#credits)

Opensky הוא פרויקט עצמאי ברישיון MIT. אפשר להשתמש בו, לשנות אותו ולהכין גרסה משלכם. אין צורך בחשבון Opensky או בשרת פרטי. לשירותים ולמודלים חיצוניים יש תנאים משלהם. זכויות יוצרים 2026 סעד כמאל והתורמים ל־Opensky.

</div>
