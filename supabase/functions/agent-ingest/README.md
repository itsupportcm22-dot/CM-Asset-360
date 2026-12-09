# Windows Inventory Agent Ingest Edge Function

รับรายงานข้อมูลฮาร์ดแวร์และซอฟต์แวร์จากสคริปต์ `scripts/collect-windows-asset.ps1` ที่รันบนเครื่องคอมพิวเตอร์พนักงาน (ผ่าน Windows GPO / Task Scheduler / Active Directory) เข้าสู่ตาราง `public.discovered_devices` อย่างปลอดภัย

## ตั้งค่าและ Deploy

```sh
# 1. สร้างโทเค็นเฉพาะสำหรับรับรายงาน (ห้ามใช้ service_role key ในเครื่องพนักงาน)
supabase secrets set AGENT_INGEST_TOKEN="ตั้งรหัสสุ่มยาวๆตรงนี้"

# 2. Deploy ฟังก์ชัน
supabase functions deploy agent-ingest --no-verify-jwt
```

## ตัวอย่างคำสั่ง GPO Startup Script / Task Scheduler บนเครื่องพนักงาน

```powershell
powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "\\YOUR_SERVER\netlogon\collect-windows-asset.ps1" -Endpoint "https://YOUR_PROJECT.supabase.co/functions/v1/agent-ingest" -Token "ตั้งรหัสสุ่มยาวๆตรงนี้"
```
