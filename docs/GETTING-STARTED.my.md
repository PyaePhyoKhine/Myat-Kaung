# မြတ်ကောင်း စတင်အသုံးပြုနည်း · Getting started

## လိုအပ်သော software · Required software

- **Node.js 22 LTS (သို့မဟုတ် ^20.19 / >=24)** — `node` နှင့် `npm` ပါဝင်ပါသည်။ Download: <https://nodejs.org/en/download> (Windows ဆိုပါက Windows Installer `.msi` ကို ရွေးပါ။ ဥပမာ စမ်းသပ်အသုံးပြုထားသော version: `node-v22.23.5-x64.msi`)။ / **Node.js 22 LTS (or ^20.19 / >=24)** — includes `node` and `npm`. Download: <https://nodejs.org/en/download> (on Windows pick the Windows Installer `.msi`; tested version: `node-v22.23.5-x64.msi`).
- **PostgreSQL 16** — `pg_dump` နှင့် `pg_restore` tools များ ပါဝင်ပါသည်။ Download: <https://www.postgresql.org/download/windows/> (Windows installer; ဥပမာ စမ်းသပ်အသုံးပြုထားသော version: `postgresql-16.16-2-windows-x64.exe`။ Installer ထဲတွင် server ကို `127.0.0.1:5432` မှာ run စေပါ။) / **PostgreSQL 16** — includes the `pg_dump` and `pg_restore` tools. Download: <https://www.postgresql.org/download/windows/> (Windows installer; tested version: `postgresql-16.16-2-windows-x64.exe`. Let the installer run the server on `127.0.0.1:5432`.)

## ကိုယ်ပိုင်ကွန်ပျူတာတွင် စတင်ခြင်း · Starting on your own computer


စမ်းသပ်ရန် database သီးခြားလိုအပ်ပါသည်။ Production တင်ခြင်း၊ container အသုံးပြုခြင်း၊ backup နှင့် restore ဆိုင်ရာ အသေးစိတ်ကို [README](../README.md) တွင် ဖတ်ပါ။ Restore သည် ရွေးထားသော database ရှိ အချက်အလက်များကို ဖျက်၍ အစားထိုးနိုင်သောကြောင့် သီးခြားစမ်းသပ် database ဖြင့်သာ အရင်စမ်းပါ။

Testing needs a separate database. For production deployment, containers, backup and restore details, read the [README](../README.md). Restore can delete and replace data in the selected database, so always practise on a separate test database first.

## လိုင်စင် · License

မြတ်ကောင်းကို သုံးစွဲခြင်း၊ ပြင်ဆင်ခြင်းနှင့် ပြန်လည်ဖြန့်ဝေခြင်းတို့အတွက် [AGPLv3](../LICENSE) ကို လိုက်နာပါ။ ပြင်ဆင်ထားသော version ကို အခြားသူများထံ ဖြန့်ဝေပါက သက်ဆိုင်ရာ source code ကို လိုင်စင်အတိုင်း ရယူနိုင်အောင် ပေးရပါမည်။ ပြင်ဆင်ထားသော version နှင့် ကွန်ရက်မှတစ်ဆင့် တိုက်ရိုက်အပြန်အလှန် အသုံးပြုသူများကိုလည်း ထို version ၏ source code ရယူခွင့် ပေးရပါမည်။ ကိုယ်တိုင်သာ အသုံးပြုသော ပြင်ဆင်မှုကို အများသိအောင် ထုတ်ပြန်ရန် မလိုပါ။

For using, modifying, and redistributing Myat-Kaung, follow [AGPLv3](../LICENSE). If you distribute a modified version to others, you must let them obtain the corresponding source code under the license. Users who interact with a modified version directly over a network must also be able to obtain that version's source code. A modification you use only yourself does not need to be published.
