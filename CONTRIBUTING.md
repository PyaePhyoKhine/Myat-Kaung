# ပါဝင်ကူညီခြင်း · Contributing

မြတ်ကောင်းအတွက် အမှားတွေ့ရှိချက်၊ အသုံးပြုရခက်ခဲမှုနှင့် တိုးတက်စေလိုသော အကြံပြုချက်များကို issue အဖြစ် ရေးသားနိုင်ပါသည်။ တကယ့်ဆိုင်အချက်အလက်၊ ကိုယ်ရေးအချက်အလက်၊ password နှင့် database backup များကို မတင်ပါနှင့်။

You can report bugs, usability problems, and improvement suggestions for Myat-Kaung as issues. Do not post real shop data, personal information, passwords, or database backups.

Code ပြင်ဆင်လိုပါက repository ကို fork လုပ်ပြီး branch အသစ်တွင် ပြင်ဆင်ပါ။ ပြင်ဆင်ချက်နှင့် စမ်းသပ်ပုံကို ဖော်ပြ၍ pull request တင်နိုင်ပါသည်။ စတင်တပ်ဆင်နည်းကို [မြန်မာလမ်းညွှန်](docs/GETTING-STARTED.my.md) တွင် ကြည့်ပါ။ စမ်းသပ်မှုများအတွက် သီးခြား test database သတ်မှတ်ရန် [README](README.md) ကို ဖတ်ပါ။

If you want to change code, fork the repository and work on a new branch. Open a pull request describing your change and how you tested it. For setup instructions see the [Burmese guide](docs/GETTING-STARTED.my.md), and read the [README](README.md) for how to use a separate test database for tests.

ပေးပို့သော code ကို [AGPL-3.0-or-later](LICENSE) အောက်တွင် ဖြန့်ချိခွင့်ရှိကြောင်း သေချာပါစေ။

Make sure the code you submit may be released under [AGPL-3.0-or-later](LICENSE).

## AI-assisted contributions · AI အကူအညီဖြင့် ရေးသားထားသော ပြင်ဆင်ချက်များ

ဤ project ကို AI assistant များဖြင့် “vibe coding” ပုံစံဖြင့် ရေးသားထားခြင်း ဖြစ်သောကြောင့် AI က ထုတ်ပေးသော code တွင် အမှားပါဝင်နိုင်ပါသည် — [AI-assisted development သတိပေးချက်](docs/AI-DISCLAIMER.md) ကို ဖတ်ပါ။ AI ကို သုံး၍ pull request တင်ပါက —

- Code ကို ကိုယ်တိုင်ဖတ်ရှုစစ်ဆေးပြီး နားလည်ထားပါ။ AI output ကို မစစ်ဆေးဘဲ တင်ခြင်း မပြုပါနှင့်။
- Test များ run ပြီး ရလဒ်ကို PR တွင် ဖော်ပြပါ။ Disposable test database ကိုသာ သုံးပါ။
- တကယ့်ဆိုင်အချက်အလက်၊ password၊ backup နှင့် secret များကို PR၊ commit သို့မဟုတ် issue ထဲတွင် ဘယ်တော့မှ မထည့်ပါနှင့်။
- လိုင်စင်နှင့် မူရင်း library attribution ကို စစ်ဆေးပါ။ သင်တင်သော code ကို AGPL-3.0-or-later အောက်တွင် ဖြန့်ချိခွင့် ရှိရပါမည်။

Because this project was written with AI assistants in a “vibe coding” style, AI-generated code can contain errors — read the [AI-assisted development notice](docs/AI-DISCLAIMER.md). If you use AI to prepare a pull request —

- Read and understand the code yourself. Do not submit unreviewed AI output.
- Run the tests and describe the results in the PR. Use only a disposable test database.
- Never put real shop data, passwords, backups or secrets in a PR, commit or issue.
- Check licensing and upstream attribution. Your code must be releasable under AGPL-3.0-or-later.
