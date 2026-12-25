# Security Policy · လုံခြုံရေးမူဝါဒ

## Supported versions · ပံ့ပိုးထားသော version များ

Only the latest release on the `main` branch is supported with security fixes. Older tags and forks are not supported unless noted in a release announcement.

`main` branch ပေါ်ရှိ နောက်ဆုံးထုတ် release ကိုသာ လုံခြုံရေးပြင်ဆင်ချက်များဖြင့် ပံ့ပိုးပါသည်။ Release ကြေညာချက်တွင် အထူးဖော်ပြထားခြင်းမရှိပါက အဟောင်း tag များနှင့် fork များကို မပံ့ပိုးပါ။

| Version | Supported |
| --- | --- |
| Latest `main` | Yes |
| Older releases | No |

## Reporting a vulnerability · အားနည်းချက် သတင်းပို့ခြင်း

Please do **not** open a public issue for security vulnerabilities. Do not include real shop data, passwords, database backups, or personal information in any report.

လုံခြုံရေးအားနည်းချက်များအတွက် public issue မဖွင့်ပါနှင့်။ သတင်းပို့ရာတွင် တကယ့်ဆိုင်အချက်အလက်၊ password၊ database backup သို့မဟုတ် ကိုယ်ရေးအချက်အလက်များကို မထည့်ပါနှင့်။

Use GitHub Private Vulnerability Reporting if it is enabled on this repository:

ဤ repository တွင် GitHub Private Vulnerability Reporting ကို ဖွင့်ထားပါက ၎င်းကို အသုံးပြုပါ:

1. Go to the repository's **Security** tab. / Repository ၏ **Security** tab သို့ သွားပါ။
2. Choose **Report a vulnerability**. / **Report a vulnerability** ကို ရွေးချယ်ပါ။
3. Describe the issue, the affected component (`server`, `web`, or deployment), steps to reproduce, and the impact you observed. / ပြဿနာ၊ ထိခိုက်သော အစိတ်အပိုင်း (`server`၊ `web` သို့မဟုတ် deployment)၊ ပြန်လည်စမ်းသပ်နိုင်သော အဆင့်များနှင့် သင်တွေ့ရှိသော ထိခိုက်မှုကို ဖော်ပြပါ။

If Private Vulnerability Reporting is not available, open a public issue that says only "security report requested" with no technical details, and a maintainer will arrange a private channel. Never publish exploit details, credentials, or production URLs in a public issue.

Private Vulnerability Reporting ကို မရရှိနိုင်ပါက နည်းပညာဆိုင်ရာ အသေးစိတ်မပါဘဲ "security report requested" ဟုသာ ရေးထားသော public issue တစ်ခုကို ဖွင့်ပါ။ ထို့နောက် maintainer က သီးသန့် ဆက်သွယ်ရေးလမ်းကြောင်းကို စီစဉ်ပေးပါမည်။ Exploit အသေးစိတ်၊ credential သို့မဟုတ် production URL များကို public issue ထဲတွင် ဘယ်တော့မှ မထုတ်ပြန်ပါနှင့်။

Please include, when you can do so safely: / လုံခြုံစွာ ပြုလုပ်နိုင်ပါက အောက်ပါတို့ကို ထည့်သွင်းပေးပါ:

- Affected version or commit / ထိခိုက်သော version သို့မဟုတ် commit
- Component and endpoint (if applicable) / အစိတ်အပိုင်းနှင့် endpoint (သက်ဆိုင်ပါက)
- Steps to reproduce against a local or disposable database / Local သို့မဟုတ် disposable database ပေါ်တွင် ပြန်လည်စမ်းသပ်နိုင်သော အဆင့်များ
- Expected and actual behaviour / မျှော်လင့်ထားသော အပြုအမူနှင့် တကယ့်အပြုအမူ
- Your assessment of impact / ထိခိုက်မှုအပေါ် သင့်အကဲဖြတ်ချက်

## Response and disclosure · တုံ့ပြန်ခြင်းနှင့် ထုတ်ဖော်ခြင်း

- Reports are acknowledged as time permits; this is a community-maintained project and there is no guaranteed response time. / သတင်းများကို အချိန်ရသလို အသိအမှတ်ပြုပါသည်။ ဤသည်မှာ community က ထိန်းသိမ်းသော project ဖြစ်ပြီး တုံ့ပြန်ချိန်ကို အာမခံချက် မရှိပါ။
- A fix will be released under the same license ([AGPL-3.0-or-later](LICENSE)) so that downstream users can obtain the corresponding source code. / ပြင်ဆင်ချက်ကို တူညီသောလိုင်စင် ([AGPL-3.0-or-later](LICENSE)) အောက်တွင် ထုတ်ဝေမည်ဖြစ်သောကြောင့် downstream အသုံးပြုသူများသည် သက်ဆိုင်ရာ source code ကို ရယူနိုင်ပါသည်။
- Please allow reasonable time for a fix to be released before publicly disclosing details. / အသေးစိတ်ကို public အဖြစ် ထုတ်ဖော်မပြုမီ ပြင်ဆင်ချက် ထုတ်ဝေရန် သင့်လျော်သော အချိန်ပေးပါ။
- Known, accepted upstream dependency risks are recorded in [docs/SECURITY-RISKS.md](docs/SECURITY-RISKS.md). Please check that file before reporting a dependency advisory that is already documented there. / သိရှိထားပြီး လက်ခံထားသော upstream dependency risk များကို [docs/SECURITY-RISKS.md](docs/SECURITY-RISKS.md) တွင် မှတ်တမ်းတင်ထားပါသည်။ ထိုဖိုင်ထဲတွင် ဖော်ပြထားပြီးသား dependency advisory ကို သတင်းမပို့မီ ထိုဖိုင်ကို အရင်စစ်ပါ။

## Scope notes for self-hosters · ကိုယ်တိုင် host လုပ်သူများအတွက် မှတ်ချက်များ

- Run the API behind a reverse proxy (for example Caddy, see `deploy/Caddyfile`) and do not expose port `4000` directly to the public internet. / API ကို reverse proxy နောက်ကွယ်တွင် run ပါ (ဥပမာ Caddy၊ `deploy/Caddyfile` ကို ကြည့်ပါ) နှင့် port `4000` ကို အင်တာနက်ပေါ်သို့ တိုက်ရိုက် မထုတ်ပြန်ပါနှင့်။
- Set a long, random `JWT_SECRET` (at least 32 characters). Registration and login fail without it. Never commit `server/.env` or real database URLs. / ရှည်လျားပြီး random ဖြစ်သော `JWT_SECRET` ကို သတ်မှတ်ပါ (အနည်းဆုံး စာလုံး ၃၂ လုံး)။ မရှိပါက မှတ်ပုံတင်ခြင်းနှင့် login မရပါ။ `server/.env` သို့မဟုတ် တကယ့် database URL များကို ဘယ်တော့မှ commit မလုပ်ပါနှင့်။
- Use a dedicated disposable database for tests (`TEST_DATABASE_URL` must name `myat_kaung_test`); never run tests against a production database. / စမ်းသပ်ရန်အတွက် သီးခြား disposable database ကို သုံးပါ (`TEST_DATABASE_URL` သည် `myat_kaung_test` ကို ညွှန်းရပါမည်)။ Production database ပေါ်တွင် စမ်းသပ်မှုများကို ဘယ်တော့မှ မလုပ်ပါနှင့်။
- Keep PostgreSQL patched and back up with `pg_dump` before upgrades and restores. The in-app restore route is destructive to the selected database — test it only against a disposable database. / PostgreSQL ကို patch လုပ်ထားပါ။ Upgrade နှင့် restore မလုပ်မီ `pg_dump` ဖြင့် backup ယူပါ။ In-app restore route သည် ရွေးထားသော database ကို ဖျက်ဆီးနိုင်ပါသည် — သီးခြား disposable database ပေါ်တွင်သာ စမ်းပါ။
- Check `npm audit` for the root, `server`, and `web` packages before deploying, and review [docs/SECURITY-RISKS.md](docs/SECURITY-RISKS.md) for advisories that remain open by decision. / Deployment မလုပ်မီ root၊ `server` နှင့် `web` package များအတွက် `npm audit` ကို စစ်ဆေးပြီး ဆုံးဖြတ်ချက်အရ ဖွင့်ထားဆဲ advisory များအတွက် [docs/SECURITY-RISKS.md](docs/SECURITY-RISKS.md) ကို ပြန်လည်သုံးသပ်ပါ။
- This project was written with AI assistants in a “vibe coding” style, so AI-generated code can contain security mistakes. Review the code yourself before deploying, and report suspected vulnerabilities privately as described above. See the [AI-assisted development notice](docs/AI-DISCLAIMER.md). / ဤ project ကို AI assistant များဖြင့် “vibe coding” ပုံစံဖြင့် ရေးသားထားသောကြောင့် AI က ထုတ်ပေးသော code တွင် လုံခြုံရေးအမှားများ ပါဝင်နိုင်ပါသည်။ Deployment မလုပ်မီ code ကို ကိုယ်တိုင်စစ်ဆေးပြီး သံသယရှိသော အားနည်းချက်များကို အထက်ပါနည်းလမ်းအတိုင်း သီးခြား သတင်းပို့ပါ။ [AI-assisted development သတိပေးချက်](docs/AI-DISCLAIMER.md) ကို ကြည့်ပါ။
