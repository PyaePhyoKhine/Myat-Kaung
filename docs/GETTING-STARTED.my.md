# မြတ်ကောင်း စတင်အသုံးပြုနည်း

## လိုအပ်သော software

- Node.js နှင့် npm
- PostgreSQL နှင့် ၎င်း၏ `pg_dump`၊ `pg_restore` tools

## ကိုယ်ပိုင်ကွန်ပျူတာတွင် စတင်ခြင်း

1. Project ကို download သို့မဟုတ် clone လုပ်ပြီး project folder ထဲတွင် terminal ဖွင့်ပါ။
2. `npm ci --prefix server` နှင့် `npm ci --prefix web` ကို run ပါ။
3. PostgreSQL တွင် database အသစ်တစ်ခု ဖန်တီးပါ။ `server/.env.example` ကို `server/.env` အဖြစ် ကူးပြီး `DATABASE_URL` နှင့် `JWT_SECRET` ကို ကိုယ်ပိုင်တန်ဖိုးများဖြင့် ဖြည့်ပါ။ `JWT_SECRET` အတွက် ရှည်လျားပြီး ခန့်မှန်းရန်ခက်သော random တန်ဖိုးကို သုံးပါ။
4. `npm run db:generate --prefix server` နှင့် `npm run db:migrate` ကို run ပါ။ အသစ်ဖန်တီးထားသော database ကိုသာ ချိတ်ဆက်ထားကြောင်း အရင်စစ်ပါ။
5. `npm run dev:all` ကို run ပြီး browser တွင် terminal က ပြသသော web address ကို ဖွင့်ပါ။ ပုံမှန်အားဖြင့် `http://localhost:5173` ဖြစ်ပါသည်။

စမ်းသပ်ရန် database သီးခြားလိုအပ်ပါသည်။ Production တင်ခြင်း၊ container အသုံးပြုခြင်း၊ backup နှင့် restore ဆိုင်ရာ အသေးစိတ်ကို [README](../README.md) တွင် ဖတ်ပါ။ Restore သည် ရွေးထားသော database ရှိ အချက်အလက်များကို ဖျက်၍ အစားထိုးနိုင်သောကြောင့် သီးခြားစမ်းသပ် database ဖြင့်သာ အရင်စမ်းပါ။

## လိုင်စင်

မြတ်ကောင်းကို သုံးစွဲခြင်း၊ ပြင်ဆင်ခြင်းနှင့် ပြန်လည်ဖြန့်ဝေခြင်းတို့အတွက် [AGPLv3](../LICENSE) ကို လိုက်နာပါ။ ပြင်ဆင်ထားသော version ကို အခြားသူများထံ ဖြန့်ဝေပါက သက်ဆိုင်ရာ source code ကို လိုင်စင်အတိုင်း ရယူနိုင်အောင် ပေးရပါမည်။ ပြင်ဆင်ထားသော version နှင့် ကွန်ရက်မှတစ်ဆင့် တိုက်ရိုက်အပြန်အလှန် အသုံးပြုသူများကိုလည်း ထို version ၏ source code ရယူခွင့် ပေးရပါမည်။ ကိုယ်တိုင်သာ အသုံးပြုသော ပြင်ဆင်မှုကို အများသိအောင် ထုတ်ပြန်ရန် မလိုပါ။
