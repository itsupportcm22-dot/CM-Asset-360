# External Alert Digest Edge Function (LINE / Webhook / Email)

ฟังก์ชันนี้รันบน Supabase Edge Functions เพื่อส่งสรุปแจ้งเตือน (PM เกินกำหนด, สต็อกต่ำ, ประกัน/ไลเซนส์ใกล้หมดอายุ, SLA เกินกำหนด) ออกไปยังช่องทางภายนอกอัตโนมัติ

## 1. ตั้งค่า Secrets บน Supabase

```sh
supabase secrets set ALERT_CRON_SECRET="your-random-secret"
supabase secrets set APP_PUBLIC_URL="https://asset.yourcompany.com"

# ช่องทางที่ 1: LINE Messaging API (แนะนำสำหรับองค์กรในไทย)
supabase secrets set LINE_CHANNEL_ACCESS_TOKEN="YOUR_LINE_OA_CHANNEL_ACCESS_TOKEN"
supabase secrets set LINE_TARGET_ID="YOUR_GROUP_OR_USER_ID"

# ช่องทางที่ 2: Webhook (Microsoft Teams / Slack / Google Chat)
supabase secrets set ALERT_WEBHOOK_URL="https://hooks.slack.com/services/..."

# ช่องทางที่ 3: Email (Resend)
supabase secrets set RESEND_API_KEY="re_..."
supabase secrets set ALERT_EMAIL_TO="it@yourcompany.com,maintenance@yourcompany.com"
```

## 2. Deploy และตั้งเวลาส่งอัตโนมัติด้วย `pg_cron` + `pg_net`

```sh
supabase functions deploy alert-digest --no-verify-jwt
```

ตั้งเวลาส่งทุกวัน 08:00 น. (01:00 UTC) ใน SQL Editor:

```sql
select cron.schedule(
  'cm-asset-daily-alert-digest',
  '0 1 * * *',
  $$
  select net.http_post(
    url := 'https://YOUR_PROJECT.supabase.co/functions/v1/alert-digest',
    headers := jsonb_build_object('x-cron-secret', 'your-random-secret')
  );
  $$
);
```
