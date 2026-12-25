# အများသုံးအဖြစ် မဖြန့်ချိမီ · Before publishing publicly

## ပိုင်ဆိုင်မှုနှင့် လိုင်စင် · Ownership and license

- မူရင်း code ကို ဖြန့်ချိခွင့်ရှိကြောင်း သေချာပါစေ။ အခြားသူ သို့မဟုတ် အလုပ်ရှင် ပိုင်ဆိုင်မှုပါဝင်ပါက လိုအပ်သော ခွင့်ပြုချက်ရယူပါ။ / Make sure you have the right to release the original code. If someone else or an employer owns part of it, obtain the necessary permission.
- အသုံးပြုထားသော ပြင်ပ library၊ font နှင့် အခြားဖိုင်များ၏ လိုင်စင်၊ အသိပေးချက်များနှင့် ဖြန့်ချိခွင့်ကို သက်ဆိုင်ရာ ပိုင်ရှင်၏ သတ်မှတ်ချက်အတိုင်း လိုက်နာပါ။ ၎င်းတို့တွင် ကိုယ်ပိုင်လိုင်စင်များ ရှိနိုင်ပါသည်။ / Follow the licence, notices, and redistribution terms of the external libraries, fonts, and other files you use, as set by their owners. They may have their own licences.
- မူရင်း code အတွက် [LICENSE](../LICENSE) ကို ထည့်သွင်းဖြန့်ချိပါ။ အခြားသူ၏ မူပိုင်ခွင့်အသိပေးချက်များကို ထိန်းသိမ်းပါ။ / Include and distribute [LICENSE](../LICENSE) for the original code. Keep other people's copyright notices intact.

## Repository ထုတ်ဝေခြင်း · Publishing the repository

1. GitHub တွင် repository ဖန်တီးပါ။ အများသုံးမဖွင့်မီ တင်မည့်ဖိုင်များကို ကြည့်ပြီး တကယ့်ဆိုင်စာရင်း၊ ဝယ်သူအချက်အလက်၊ database dump၊ receipt နှင့် ကိုယ်ပိုင် `.env` တန်ဖိုးများ မပါကြောင်း သေချာပါစေ။ ယခင် Git မှတ်တမ်းကိုပါ ထည့်သွင်းတင်မည်ဆိုပါက ထိုမှတ်တမ်းကိုလည်း စဉ်းစားပါ။ / Create the repository on GitHub. Before making it public, review the files to be uploaded and make sure they contain no real shop accounts, customer data, database dumps, receipts, or your own `.env` values. If you include earlier Git history, consider that history too.
2. သီးခြားစမ်းသပ် database ဖြင့် [README](../README.md) ပါ တပ်ဆင်ခြင်းနှင့် စမ်းသပ်ခြင်းကို လုပ်ပါ။ / Install and test using the [README](../README.md) with a separate test database.
3. Repository ကို Public ပြောင်းပြီး README နှင့် LICENSE ကို ဖတ်ရှုနိုင်ကြောင်း စစ်ပါ။ / Make the repository public and check that the README and LICENSE can be read.
4. Web service အဖြစ် လည်ပတ်ပါက အသုံးပြုသူများအတွက် source code ရယူနိုင်သော link ကို မြင်သာသောနေရာတွင် ထည့်ပါ။ လည်ပတ်နေသော version နှင့် ကိုက်ညီသည့် source ကို ပေးပါ။ ပြင်ဆင်ထားသော version များအတွက် AGPL အပိုဒ် ၁၃ ကို လိုက်နာပါ။ / If you run it as a web service, put a link where users can obtain the source code in a prominent place. Provide the source that corresponds to the running version. For modified versions, follow AGPL section 13.

AGPL သည် စီးပွားရေးအတွက် အသုံးပြုခြင်းနှင့် အခကြေးငွေယူ၍ ဖြန့်ချိခြင်းကိုလည်း ခွင့်ပြုပါသည်။ ဖြန့်ဝေခြင်းနှင့် ကွန်ရက်အသုံးပြုခြင်းအတွက် အသေးစိတ်စည်းကမ်းများကို [လိုင်စင်အပြည့်အစုံ](../LICENSE) တွင် ဖတ်ပါ။

AGPL also permits commercial use and distribution for a fee. Read the detailed terms for distribution and network use in the [full licence](../LICENSE).
