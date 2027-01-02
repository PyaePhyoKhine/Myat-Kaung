# တင်သွင်းခြင်း လမ်းညွှန်

ဆိုင်တွင်း ကွန်ပျူတာတစ်လုံးတွင် သုံးရန်သာဆိုလျှင် [README](../README.md) ၏ တပ်ဆင်နည်းဖြင့် လုံလောက်ပါသည်။ ဤစာရွက်သည် server ပေါ်တင်ခြင်းနှင့် စက်အသစ်သို့ ပြန်တင်ခြင်းအတွက် ဖြစ်ပါသည်။

## Container ဖြင့် (Podman / Docker)

> Image build ကို CI တွင် စစ်ထားပါသည်။ အောက်ပါ run command များကို အပြည့်အစုံ မစမ်းသပ်ရသေးပါ။

### မစမီ ပြင်ရန်

- `deploy/Caddyfile` တွင် `myatkaung.com` ဟု ရေးထားပါသည်။ **သင့် domain သို့ ပြောင်းပါ။**
- Container အတွက် environment ဖိုင် သီးခြားရေးပါ (ဥပမာ `prod.env`)။ `server/.env` ကဲ့သို့ မျက်တောင်ဖွင့်ပိတ် `"` **မထည့်ပါနှင့်။**
  ```
  DATABASE_URL=postgresql://USER:PASSWORD@<db-host>:5432/myat_kaung
  JWT_SECRET=<၃၂ လုံးအထက် ကျပန်းစာသား>
  TRUST_PROXY=1
  WEB_ORIGIN=https://your-domain
  ```

### Build နှင့် run

```
podman build -f Containerfile --target api -t myat-kaung-api .
podman build -f Containerfile --target migrate -t myat-kaung-migrate .
podman build -f Containerfile --target web -t myat-kaung-web .

podman network create myat-kaung
podman run --rm --network myat-kaung --env-file prod.env myat-kaung-migrate
podman run -d --name myat-kaung-api --network myat-kaung --env-file prod.env \
  -v mk-backups:/app/server/var/backups \
  -v mk-receipts:/app/server/var/receipts \
  -v mk-staging:/app/server/var/receipts-staging \
  myat-kaung-api
podman run -d --name myat-kaung-web --network myat-kaung -p 80:80 -p 443:443 -v mk-caddy:/data myat-kaung-web
```

- API container ၏ အမည်သည် `myat-kaung-api` ဖြစ်ရမည် (Caddyfile က ထိုအမည်ကို ခေါ်ပါသည်)။
- Port 4000 ကို ပြင်ပသို့ မဖွင့်ပါနှင့်။
- `-v` ဖြင့် အမည်ပေးထားသော volume မသုံးပါက backup နှင့် ပြေစာများကို ရှာရခက်ပါမည်။

## Container မသုံးဘဲ

```
npm ci --prefix server
npm ci --prefix web
npm run db:migrate
npm run build
npm start --prefix server
```

- `server/.env` တွင် `DATABASE_URL` ရှိမှ build ရပါမည်။
- `web/dist` ကို Caddy သို့မဟုတ် အခြား web server ဖြင့် ဖြန့်ပြီး `/api` နှင့် `/ready` ကို API port 4000 သို့ proxy လုပ်ပါ။ API က web ဖိုင်များကို မဖြန့်ပါ။
- HTTPS သုံးပါ။ API ကို system service အဖြစ် သတ်မှတ်ပါ။

## ဗားရှင်းမြှင့်ခြင်း

1. App ကို ရပ်ပါ။
2. Database နှင့် ပြေစာ backup ယူပါ။
3. Source အသစ်ယူပြီး `npm ci`၊ `npm run db:migrate`၊ `npm run build` (container ဆိုလျှင် image ပြန် build ပြီး migrate အရင် run ပါ)။
4. ပြန်ဖွင့်ပြီး login၊ စာရင်းတစ်ခုသွင်းခြင်း စမ်းပါ။

Migration တင်ပြီးနောက် code ကိုသာ ပြန်နောက်ဆုတ်ခြင်းဖြင့် database မပြန်ပါ။ လိုအပ်ပါက backup မှ ပြန်တင်ရပါမည်။

## စက်အသစ်သို့ ပြန်တင်ခြင်း

1. Node.js၊ PostgreSQL၊ source ကို တပ်ဆင်ပါ။ `npm run setup` **မ run သေးပါနှင့်။**
2. Database အလွတ် ဖန်တီးပြီး dump ကို ပြန်တင်ပါ:
   ```
   createdb -h 127.0.0.1 -U postgres myat_kaung
   pg_restore -h 127.0.0.1 -U postgres -d myat_kaung --no-owner --exit-on-error <backup ဖိုင်>.dump
   ```
3. `npm run setup` ကို run ပါ (migration ကျန်လျှင် တင်ပေးပါမည်)။
4. ပြေစာဖိုင်များကို `server/var/receipts` သို့ ကူးပါ။
5. Admin ဖြင့် ဝင်ပြီး လက်ကျန်ငွေ၊ ကုန်လက်ကျန် စစ်ပါ။
6. [README](../README.md) ၏ လုံခြုံရေးအဆင့်များ ပြန်လုပ်ပါ။

Backup ကို အနည်းဆုံး တစ်လတစ်ခါ အခြား database (ဥပမာ `myat_kaung_restore_check`) ပေါ်တွင် ပြန်တင်စမ်းပါ။
