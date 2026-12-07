# Free 24/7 Cloud Hosting Guide (Render + Supabase) — TR & EN

Zero Docker required. Zero credit card required for free tiers. Fits comfortably inside Render's 512 MB RAM Free Web Service (`NODE_OPTIONS=--max-old-space-size=384`).

---

## 🇹🇷 Türkçe Adım Adım Ücretsiz 7/24 Kurulum Rehberi

### 1. Gizli (Private) GitHub Deposu Oluşturun
1. GitHub'da yeni bir **Private** repo açın (ör. `aacl-bot`).
2. Bilgisayarınızda `.env` dosyasının `.gitignore` içinde olduğundan emin olup kodu pushlayın:
   ```bash
   git init
   git add .
   git commit -m "Initial AACL bot release"
   git branch -M main
   git remote add origin https://github.com/<kullanici>/aacl-bot.git
   git push -u origin main
   ```

### 2. Ücretsiz Supabase PostgreSQL Veritabanı Açın
1. [supabase.com](https://supabase.com) üzerinden ücretsiz bir proje oluşturun (bölge: **EU Central / Frankfurt** önerilir).
2. **Project Settings → Database → Connection String** kısmından **Session Pooler (port 5432)** veya **Direct** URI bağlantısını kopyalayın.
3. Sonuna `?sslmode=require` ekleyin. Bu değer Render'daki `DATABASE_URL` olacak:
   `postgresql://postgres.<ref>:<SIFRE>@aws-0-eu-central-1.pooler.supabase.com:5432/postgres?sslmode=require`

### 3. Discord Bot & Roblox OAuth 2.0 Uygulamasını Hazırlayın
1. **Discord Developer Portal:**
   - Yeni uygulama oluşturun (`AACL Bot`), **Bot** sekmesinden token alın (`DISCORD_BOT_TOKEN`).
   - **Privileged Gateway Intents** altında şunları açın:
     - `SERVER MEMBERS INTENT`
     - `MESSAGE CONTENT INTENT`
   - Botu sunucunuza `bot` + `applications.commands` scope'ları ile davet edin.
2. **Roblox Creator Dashboard (OAuth 2.0):**
   - [create.roblox.com](https://create.roblox.com) → **Credentials → OAuth 2.0 Apps** → yeni uygulama oluşturun.
   - **Scopes:** `openid` ve `profile` seçin.
   - **Redirect URI:** Render servis adresinizle birebir aynı olmalı:
     `https://<render-servis-adiniz>.onrender.com/api/v1/oauth/roblox/callback`
   - `ROBLOX_CLIENT_ID` ve `ROBLOX_CLIENT_SECRET` bilgilerini kaydedin.

### 4. Ücretsiz Render Web Service (Blueprint) Yayına Alın
1. [render.com](https://render.com) → **New → Blueprint** seçip gizli GitHub reponuzu bağlayın.
2. Repo içindeki `render.yaml` otomatik algılanır:
   - Plan: **Free**
   - Build Command: `npm ci && npx prisma generate && npm run build`
   - Start Command: `npx prisma migrate deploy && NODE_OPTIONS=--max-old-space-size=384 node dist/index.js`
   - Health Check Path: `/health`
   - `AUTO_DEPLOY_COMMANDS_ON_BOOT=true` (açılışta tüm `/` komutlarını otomatik kaydeder)
3. `sync: false` olarak işaretli gizli ortam değişkenlerini Render panelinden girin:
   - `DATABASE_URL`
   - `PUBLIC_BASE_URL` (`https://<servis>.onrender.com`)
   - `DISCORD_BOT_TOKEN`, `DISCORD_CLIENT_ID`, `DISCORD_GUILD_ID`
   - `FOUNDER_IDS` (2 Kurucunun Discord ID'si virgülle ayrılmış, ör. `111111111111111111,222222222222222222`)
   - `ROBLOX_CLIENT_ID`, `ROBLOX_CLIENT_SECRET`, `ROBLOX_REDIRECT_URI`
   - `OAUTH_STATE_SECRET` (en az 32 rastgele karakter)

### 5. Ücretsiz 7/24 Keep-Alive (Render Uyku Modunu Önleme + Supabase Canlı Tutma)
Render ücretsiz servisi 15 dakika trafik gelmezse uyur; Supabase ücretsiz projesi 7 gün sorgu gelmezse duraklatılır. `/health` endpoint'i hem `200 OK` döner hem de hafif bir `SELECT 1` DB kontrolü yapar:
1. [uptimerobot.com](https://uptimerobot.com) veya [cron-job.org](https://cron-job.org) üzerinde ücretsiz hesap açın.
2. Yeni **HTTP(s) Monitor** oluşturun:
   - URL: `https://<servis>.onrender.com/health`
   - Aralık: **Her 5 dakikada bir** (`5 minutes`)
   - Method: `GET` veya `HEAD` (ikisi de desteklenir).
3. Discord sunucunuzda Kurucu hesabınızla önce `/staff-setup dry_run:true` ile önizleyin, ardından `/staff-setup dry_run:false setup_rank_roles:true` çalıştırıp kurulumu tamamlayın!

---

## 🇬🇧 English Step-by-Step Free 24/7 Setup Guide

### 1. Push to a Private GitHub Repository
Verify `.env` is ignored by `.gitignore` and push the `aacl-bot` repo to a **Private** GitHub repository.

### 2. Provision Free Supabase PostgreSQL
1. Create a free project at [supabase.com](https://supabase.com) (pick a region close to Render, e.g., Frankfurt).
2. Copy the **Session Pooler (port 5432)** or **Direct** PostgreSQL connection string and append `?sslmode=require` as `DATABASE_URL`.

### 3. Configure Discord Bot & Roblox OAuth 2.0 App
1. In **Discord Developer Portal**, enable **Server Members Intent** and **Message Content Intent**, copy `DISCORD_BOT_TOKEN` and `DISCORD_CLIENT_ID`, and invite the bot with `bot` + `applications.commands`.
2. In **Roblox Creator Dashboard → OAuth 2.0 Apps**, enable `openid` + `profile` scopes and set Redirect URI to:
   `https://<your-render-service>.onrender.com/api/v1/oauth/roblox/callback`

### 4. Deploy via Render Blueprint (`render.yaml`)
1. Go to [render.com](https://render.com) → **New → Blueprint** and connect your repository.
2. Fill in all `sync: false` secrets (`DATABASE_URL`, `PUBLIC_BASE_URL`, `DISCORD_*`, `FOUNDER_IDS`, `ROBLOX_*`, `OAUTH_STATE_SECRET`).
3. Render automatically runs `prisma migrate deploy`, deploys slash commands (`AUTO_DEPLOY_COMMANDS_ON_BOOT=true`), and boots the bot with `NODE_OPTIONS=--max-old-space-size=384`.

### 5. Add Free 5-Minute Keep-Alive Ping
1. Create a free monitor on [UptimeRobot](https://uptimerobot.com) or [cron-job.org](https://cron-job.org).
2. Ping `GET` or `HEAD` `https://<your-render-service>.onrender.com/health` every **5 minutes**.
3. In Discord (as a Founder), run `/staff-setup dry_run:true`, verify the preview, then run `/staff-setup dry_run:false setup_rank_roles:true`.

---

## Optional Local 24/7 Fallback (PM2)

```bash
npm run build
npm run pm2:start
npm run pm2:status
npm run pm2:logs
```
