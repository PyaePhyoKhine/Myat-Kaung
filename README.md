# Myat-Kaung · မြတ်ကောင်း

ဆိုင်အတွက် စာရင်းကိုင် Web Application ဖြစ်ပါသည်။ အဝယ်၊ အရောင်း၊ လက်ကျန်၊ ချေးစာရင်း၊ ငွေသား/ဘဏ် နှင့် နှစ်ဖက်စာရင်း (double-entry) တို့ကို စီမံနိုင်ပါသည်။

*Shop accounting web application: purchases, sales, stock, loans, cash/bank and double-entry books. Licensed AGPL-3.0-or-later.*

> **သတိပေးချက်:** ဤ project ကို AI assistant များ၏ အကူအညီဖြင့် ရေးသားထားပါသည်။ အမှားပါနိုင်သဖြင့် ကိုယ်တိုင် စမ်းသပ်ပြီး backup အမြဲယူထားပါ။ [အပြည့်အစုံ](docs/AI-DISCLAIMER.md)

## လိုအပ်သော software

| Software | ဗားရှင်း |
| --- | --- |
| [Node.js](https://nodejs.org/en/download) | 22 LTS (သို့မဟုတ် 20.19 အထက် / 24 အထက်)။ Ubuntu 24.04 ပါ Node 18 ဖြင့် မရပါ |
| [PostgreSQL](https://www.postgresql.org/download/) | 16 (`pg_dump`၊ `pg_restore` ပါရမည်)။ `127.0.0.1:5432` တွင် ဖွင့်ထားရမည် |
| [Git](https://git-scm.com/downloads) | Source ရယူရန် (ZIP download လုပ်လည်း ရပါသည်) |

## တပ်ဆင်ခြင်း

### Windows

Node.js နှင့် PostgreSQL ကို install လုပ်ပြီး PowerShell တွင် run ပါ။

```
git clone https://github.com/PyaePhyoKhine/Myat-Kaung.git
cd Myat-Kaung
npm run setup
```

### Linux (Ubuntu 24.04 / Fedora)

```
git clone https://github.com/PyaePhyoKhine/Myat-Kaung.git
cd Myat-Kaung
chmod +x scripts/*.sh
./scripts/install-linux.sh
```

Script ကို သာမန် user ဖြင့် run ပါ (root မဟုတ်ပါ)။ Node.js နှင့် PostgreSQL ကိုပါ တပ်ဆင်ပေးပါသည်။ Fedora Silverblue တွင် PostgreSQL container ဖွင့်ပြီး `toolbox enter` ဖြင့် ဆက်လုပ်ခိုင်းပါမည်။

### `npm run setup` က လုပ်ပေးသည်များ

1. Node နှင့် PostgreSQL ကို စစ်ဆေးသည်။
2. `server` နှင့် `web` အတွက် package များ install လုပ်သည်။
3. `server/.env` မရှိပါက PostgreSQL user/password မေးပြီး ဖန်တီးသည်။ ရှိပြီးသားကို မပြင်ပါ။
4. `myat_kaung` database မရှိပါက ဖန်တီးသည်။ ရှိပြီးသားကို မဖျက်ပါ။
5. Migration တင်သည်။
6. API (port 4000) နှင့် Web (port 5173) ကို ဖွင့်သည်။ ရပ်ရန် `Ctrl+C`။

## ပြန်ဖွင့်ခြင်း

```
# Windows
powershell -ExecutionPolicy Bypass -File .\scripts\start.ps1

# Linux
./scripts/start.sh
```

- ဤကွန်ပျူတာမှ: `http://localhost:5173`
- ဖုန်း/အခြားစက်မှ (Wi-Fi တစ်ခုတည်း): `http://<ဤစက်၏ IP>:5173`။ Firewall တွင် port 5173 ကို ခွင့်ပြုပါ။
- စက်အမည်မဟုတ်သော domain (ဥပမာ Tailscale) ဖြင့် ဝင်လိုပါက `web/.env.local` တွင် `VITE_ALLOWED_HOSTS=name1,name2` ထည့်ပါ။

ဤနည်းသည် development server ဖြင့် run ခြင်းဖြစ်ပြီး ဆိုင်တွင်း network အတွက်သာ ဖြစ်ပါသည်။ **အင်တာနက်ပေါ်သို့ တိုက်ရိုက် မထုတ်ပါနှင့်။** အင်တာနက်ပေါ် တင်လိုပါက [တင်သွင်းခြင်း လမ်းညွှန်](docs/DEPLOYMENT.md) ကို ကြည့်ပါ။

## ပထမဆုံး Admin

အသုံးပြုသူ မရှိသေးပါက login စာမျက်နှာတွင် မှတ်ပုံတင်ရန် ပေါ်ပါမည်။ ပထမအကောင့်သည် Admin ဖြစ်ပါသည်။

- Password အနည်းဆုံး ၈ လုံး။ Email နှင့် မတူရပါ။ အများဆုံး 72 byte ဖြစ်ပါသည် (မြန်မာစာလုံးဖြင့်ဆိုလျှင် ၂၄ လုံးခန့်)။
- Password ၈ ကြိမ်မှားပါက ၁၅ မိနစ်ခန့် ပိတ်ထားပါမည်။

## ဆိုင်ကွန်ပျူတာ လုံခြုံရေး (တပ်ဆင်ပြီးနောက် လုပ်ရန်)

1. **Database user သီးခြားထားပါ။** Installer သုံးပြီးပါက app သည် များသောအားဖြင့် `postgres` superuser ဖြင့် ချိတ်ဆက်နေပါမည်။ App ကို ရပ်၊ backup ယူပြီး run ပါ:
   ```
   psql -h 127.0.0.1 -U postgres -d myat_kaung -f scripts/app-user.sql
   psql -h 127.0.0.1 -U postgres -d myat_kaung -c "\password myatkaung_app"
   ```
   ထို့နောက် `server/.env` ၏ `DATABASE_URL` တွင် user ကို `myatkaung_app` နှင့် password အသစ်သို့ ပြောင်းပါ။
2. **ဖိုင်ခွင့်ပြုချက် (Windows):** `server\.env` နှင့် `server\var` ကို သင့်အကောင့်၊ Administrators၊ SYSTEM သာ ဖတ်နိုင်အောင် လုပ်ပါ။
   ```
   $me = whoami
   icacls server\.env /inheritance:r /grant:r "${me}:F" "*S-1-5-32-544:F" "*S-1-5-18:F"
   icacls server\var /inheritance:r /grant:r "${me}:(OI)(CI)F" "*S-1-5-32-544:(OI)(CI)F" "*S-1-5-18:(OI)(CI)F"
   ```
3. **Login မှတ်တမ်း:** `server/var/logs/auth.log` တွင် ကြည့်ပါ (password မပါပါ)။

## Backup (အရေးကြီးဆုံး)

Database dump ထဲတွင် **ပြေစာဖိုင်များ မပါပါ။** နှစ်ခုလုံး သိမ်းရပါမည်။

- **App ထဲမှ:** Admin ဖြင့် Backup စာမျက်နှာတွင် ယူနိုင်ပါသည်။ `server/var/backups` တွင် သိမ်းပြီး နောက်ဆုံး ၁၄ ခု (`BACKUP_KEEP`) ကို ထားပါသည်။
- **နေ့စဉ် OneDrive သို့ (Windows):** Database နှင့် ပြေစာများကို `OneDrive\MyatKaung-Backups` သို့ ကူးပါသည်။
  ```
  powershell -ExecutionPolicy Bypass -File .\scripts\backup-onedrive.ps1
  ```
  Windows Task Scheduler ဖြင့် နေ့စဉ် run ရန် သတ်မှတ်ပါ။ `server/var/logs/onedrive-backup.log` တွင် `OK` ရ/မရ စစ်ပါ။ Dump များ encrypt မလုပ်ထားသဖြင့် အကောင့်တွင် two-step verification ဖွင့်ပါ။

Laptop ထဲတွင်သာ ရှိသော backup သည် laptop ပျက်ပါက ပါသွားပါမည်။

## ပြန်တင်ခြင်း (Restore)

- App ထဲမှ restore လုပ်ပါက **လက်ရှိဒေတာ အစားထိုးခံရပါမည်။** App က မလုပ်မီ `prerestore_` backup ကို အလိုအလျောက် ယူပါသည်။
- Database အမည် မတူသော dump ကို လက်မခံပါ။
- ဗားရှင်းဟောင်း backup ကို restore လုပ်ပြီးပါက `npm run db:migrate` ကို run ပါ။
- ပြေစာဖိုင်များကို `server/var/receipts` သို့ ကိုယ်တိုင် ပြန်ကူးပါ။

စက်အသစ်တွင် ပြန်တင်နည်းကို [တင်သွင်းခြင်း လမ်းညွှန်](docs/DEPLOYMENT.md) တွင် ကြည့်ပါ။

## ဗားရှင်းမြှင့်ခြင်း

App ကို ရပ်၊ backup ယူပြီး run ပါ:

```
git pull
npm ci --prefix server
npm ci --prefix web
npm run db:migrate
npm run build
```

ပြီးမှ app ကို ပြန်ဖွင့်ပါ။

## Environment variable များ (`server/.env`)

| Variable | လိုအပ်မှု | ရှင်းလင်းချက် |
| --- | --- | --- |
| `DATABASE_URL` | လို | App database |
| `JWT_SECRET` | လို | အနည်းဆုံး ၃၂ လုံး၊ `change-me` မပါရ။ မမှန်ပါက API မဖွင့်ပါ |
| `TEST_DATABASE_URL` | Test အတွက်သာ | `myat_kaung_test` ဖြစ်ရမည် |
| `PORT` | မလို | မူလ 4000။ Web dev server က 4000 ကိုသာ ချိတ်ပါသည် |
| `TRUST_PROXY` | မလို | Reverse proxy ရှေ့တွင် ရှိပါက `1` |
| `WEB_ORIGIN` | မလို | CORS ခွင့်ပြုသော လိပ်စာများ။ Production တွင် သတ်မှတ်ပါ |
| `BACKUP_DIR` / `BACKUP_KEEP` | မလို | Backup နေရာ / အရေအတွက် |

`server/.env` ကို Git ထဲ မထည့်ပါနှင့်။ အခြားစက်မှ ကူးမသုံးပါနှင့်။

## Developer များအတွက်

| Folder | အကြောင်းအရာ |
| --- | --- |
| `server` | Express API၊ Prisma၊ migration ၁၈ ခု |
| `web` | React + Vite |
| `scripts` | Setup၊ start၊ backup၊ release script များ |
| `deploy` | Caddy reverse proxy |

Test run ရန် local PostgreSQL တွင် `myat_kaung_test` database အလွတ် ဖန်တီးပြီး `TEST_DATABASE_URL` သတ်မှတ်ပါ။ ထို့နောက် repository root မှ `npm test` ကို run ပါ။

**`prisma db push` ကို မသုံးပါနှင့်။** Database စည်းမျဉ်းအချို့သည် migration ထဲတွင်သာ ရှိပါသည်။

## စာရွက်စာတမ်းများ

[docs/README.md](docs/README.md) တွင် စုစည်းထားပါသည်။ [လုံခြုံရေး](SECURITY.md) · [ပါဝင်ကူညီရန်](CONTRIBUTING.md) · [စည်းကမ်းများ](CODE_OF_CONDUCT.md)

## လိုင်စင်

GNU Affero General Public License v3.0 or later ([LICENSE](LICENSE))။ ပြင်ဆင်ထားသော version ကို ဖြန့်ဝေခြင်း သို့မဟုတ် ကွန်ရက်မှ အသုံးပြုခွင့်ပေးခြင်း ပြုပါက source code ကို လိုင်စင်တူဖြင့် ပေးရပါမည်။
