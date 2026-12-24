<div dir="rtl">

<p align="center"><img src="assets/logo.svg" alt="claude-forge" width="560"></p>

# claude-forge — الدليل العربي

أداة سطر أوامر **بدون أي تبعيات** تفحص مشروعك قبل ما تسوي commit أو push أو تنشر. مصممة لمشاريع Claude Code: تكشف أوامر الحذف الخطيرة، والمفاتيح السرية المكشوفة، وملفات التعليمات المتضخمة أو المتناقضة، والملفات الناقصة قبل النشر.

> English: [README.md](README.md) · شرح الفحوصات بالتفصيل: [docs/checks.md](docs/checks.md) · الأمان: [SECURITY.md](SECURITY.md)

---

## التثبيت والتشغيل

تحتاج Node.js نسخة 20 أو أحدث.

```bash
npm install -g @dhari.skiils/claude-forge
claude-forge
```

أو بدون تثبيت:

```bash
npx @dhari.skiils/claude-forge
```

> **ملاحظة مهمة:** اسم الحزمة على npm هو `@dhari.skiils/claude-forge`، لأن الاسم `claude-forge` محجوز لمشروع ثاني، و`claude-forge-cli` رفضه npm لأنه قريب من حزمة موجودة. الأمر اللي ينثبت عندك اسمه `claude-forge`.

شغّله من مجلد المشروع، أو أعطه المسار:

```bash
claude-forge ./my-bot
```

---

## الفحوصات الخمسة

| الفحص | وش يكشف |
|---|---|
| **dry-run-gate** | أوامر الحذف والتدمير في السكربتات (`rm -rf`، `Remove-Item -Recurse`، `git push --force`، `DROP TABLE`، `npm publish`…) اللي ما لها وضع تجربة مثل `--dry-run` أو `-WhatIf`. وبعض الأوامر خطأ دايماً حتى مع الحماية: حذف `/` أو `~` أو متغير بدون علامات تنصيص، و`curl … \| sh`. |
| **diff-shield** | المفاتيح السرية في التعديلات اللي ما انحفظت (staged وunstaged والملفات الجديدة): مفاتيح Anthropic وOpenAI وGitHub وAWS وGoogle وSlack وStripe وDiscord والمفاتيح الخاصة. ويكشف ملف `.env` لو كان متتبع في git أو مو متجاهل. **القيمة تنخفى دايماً** وما تنطبع كاملة. |
| **context-distill** | كم توكن تكلّف الملفات اللي تنقرى في كل جلسة (`CLAUDE.md`، `AGENTS.md`، ملفات `.claude/rules`، ووصف المهارات)، والقواعد المكررة، وأخطاء رأس ملف `SKILL.md`. |
| **rule-conflict** | التعليمات المتناقضة بالعربي والإنجليزي: "دايماً X" مقابل "لا تسوي X"، أو "استخدم npm" مقابل "استخدم pnpm". يطلع تحذيرات بس، لأن مين يفوز قرار بشري. |
| **ship-check** | جاهزية النشر: README، وLICENSE، و`.gitignore` يغطي `.env` و`node_modules/`، وملف CI، وحقول `package.json`، وملفات `bin` (موجودة، فيها shebang، ونهايات أسطرها LF). |

شرح كل فحص مع أمثلة آمنة وتحذير وخطر: [docs/checks.md](docs/checks.md).

---

## الخيارات

| الخيار | وش يسوي |
|---|---|
| `[dir]` | المجلد اللي ينفحص (الافتراضي: المجلد الحالي) |
| `--json` | مخرجات للآلات، والأسرار تظل مخفية |
| `--strict` | التحذيرات تفشّل التشغيل بعد (مناسب للـ CI) |
| `--ignore <أنماط>` | تخطي مسارات، يتكرر أو مفصول بفواصل: `--ignore "fixtures/**,*.log"` |
| `--only <فحوصات>` | تشغيل فحوصات معيّنة: `--only diff-shield,ship-check` |
| `--no-global` | لا تقرأ `~/.claude/CLAUDE.md` |
| `--install-skill` | تثبيت مهارة claude-forge في `~/.claude/skills/claude-forge/` |
| `-h`، `--help` | المساعدة |
| `-v`، `--version` | رقم النسخة |

**رموز الخروج:**

| الرمز | المعنى |
|---|---|
| `0` | نجح |
| `1` | فيه أخطاء (أو تحذيرات مع `--strict`) |
| `2` | خطأ في الاستخدام أو فحص تعطّل |

---

## الاستخدام مع Claude Code

```bash
claude-forge --install-skill
```

بعدها Claude يشغّل `claude-forge --json` قبل ما يسوي commit أو push أو يقول إن المهمة خلصت، ويصلّح اللي يلقاه ويعيد التشغيل لين يصير رمز الخروج 0. لو كان عندك نسخة معدّلة من المهارة، تنحفظ نسخة احتياطية باسم فيه التاريخ والوقت.

## الاستخدام في CI

```yaml
- run: npx @dhari.skiils/claude-forge --strict --no-global
```

---

## آمن على المجلدات المجهولة

الأداة ما تشغّل shell أبداً، وما تشغّل أي كود من المجلد اللي تفحصه:

- كل أوامر git تقفل الأشياء اللي يقدر ملف `.git/config` خبيث يستغلها لتشغيل أوامر: `core.fsmonitor`، و`filter.*`، و`textconv`، والـ diff الخارجي، والـ lazy fetch.
- ما تقرأ إلا الملفات اللي لقتها بنفسها وهي تمشي على المجلد، فما تطلع برا المشروع عن طريق junction أو `../`.
- تخفي الأسرار في الرسائل والتلميحات وأسماء الملفات ومخرجات `--json`.

التفاصيل الكاملة: [SECURITY.md](SECURITY.md).

---

## التطوير

```bash
npm test          # الاختبارات (node:test، بدون تبعيات)
npm run check     # فحص الصياغة + تشغيل الأداة على نفسها بوضع strict
npm run coverage  # الاختبارات مع التغطية
```

دليل المساهمة: [CONTRIBUTING.md](CONTRIBUTING.md) · سجل التغييرات: [CHANGELOG.md](CHANGELOG.md)

---

الرخصة MIT. مشروع مجتمعي، مو تابع لشركة Anthropic ولا معتمد منها.

</div>
