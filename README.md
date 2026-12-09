# CM Asset 360

An internal asset and maintenance workspace built with React, Vite, strict TypeScript, and Supabase. The interface uses an original navy/slate visual system and provides desktop and mobile workflows.

## Run locally

Requirements: Node.js 22.12+ (tested with Node 24), npm, and a modern browser.

```sh
npm install
npm run dev
```

Open the URL printed by Vite (normally http://127.0.0.1:5173). Click **เข้าสู่ระบบทดลอง** when no environment variables are configured.

The application interface is Thai, including navigation, forms, statuses, validation, notifications, calendar and report headings. Dates display using the Thai Buddhist calendar; form inputs and exported dates retain Gregorian ISO values. Stored enum codes and existing user-entered data are preserved. Asset import accepts Thai or English column keys and Thai or original status values. Product names, asset codes, URLs, UUIDs and technical abbreviations remain intact.

```sh
npm run lint
npm run test
npm run test:db
npm run build
npm run preview
```

`test:db` runs isolated PostgreSQL-compatible PGlite databases. It does not connect to an existing database, require Docker, or modify Supabase. `test:browser` requires the Vite server and Microsoft Edge on Windows. On another platform, install Playwright Chromium and use the included browser script with `PLAYWRIGHT_CHANNEL` set if a specific installed browser is required.

## Implemented features

- Supabase login/logout, session restoration, password recovery/reset, protected routes; explicit demo entry with no authentication bypass in configured mode.
- Asset register, IT register, search/filter/sort/pagination, configurable columns, Excel export, details, location/ownership history, assignment/return/loan, transfer and QR labels.
- Maintenance requests, work orders, technician assignment, repair details and costs, response/resolution information, SLA indicators, chronological maintenance history.
- Preventive maintenance plans, recurrence, checklist text, monthly/list calendar, and idempotent generation of due work orders.
- Spare parts, transactional receive/issue/return/adjustment, low-stock filtering, work-order part consumption and cost accumulation.
- Software, installations, licenses, seat allocation and capacity checks.
- Vendors, contracts, warranty records, purchase references, straight-line depreciation and disposal requests with explicit approval.
- Dashboard counts and charts, MTTR, recorded failure-interval MTBF, PM compliance, cost per asset and downtime. Missing measurements are shown as unavailable.
- Excel/CSV import with column mapping, row validation, per-row database errors, successful-import tracking and a downloadable template.
- Reports with search/date filters and Excel export; private attachments; internal alerts and read receipts; global search; configurable roles and an audit viewer.
- Master data for companies, sites, buildings, locations, departments, employees, categories, brands/models, vendors and other reference values.

## Architecture

```text
src/
  app/             Router, authentication context, application shell
  components/      Forms, dialogs, charts, attachments, scanner, QR labels
  lib/             Module schemas, Zod validation, permissions, theme, Supabase
  pages/           Domain record/detail screens and specialized workflows
  services/        Supabase/demo repository, reference labels, alert queries
  types/           Domain row, field, module and permission contracts
supabase/
  migrations/      Ordered, executable schema/policy/workflow migrations
  seed.sql         Fictional development records
  config.toml      Local Supabase configuration
scripts/           Database and browser verification; schema/seed generators
 tests/            Domain tests and generated browser evidence
```

A metadata-driven record layer supplies shared CRUD controls. Specialized workflows use transactional database triggers and RPCs. Operational rules are enforced in PostgreSQL as well as the browser. React Query caches results; tables request 20 rows at a time. Reference selectors search in bounded batches. Intentional Excel exports fetch filtered data in batches, with a 50,000-row safety limit.

`src/lib/theme.ts` contains the display name, subtitle, currency, and palette constants; CSS variables in `src/styles.css` provide the corresponding visual tokens. The currency defaults to THB.

## Connect Supabase

1. Create a Supabase project. Use PostgreSQL 15 or newer.
2. Apply every SQL file in `supabase/migrations/` in filename order. With the Supabase CLI, link the project and run `supabase db push`; alternatively execute the migrations sequentially in the SQL editor.
3. For a new development project only, run `supabase/seed.sql` once. The seed contains fictional operational data and **does not create Auth accounts or passwords**. Do not load it into a populated production database. `supabase db reset` initializes a local development database from migrations and seed, but destroys existing local database data.
4. Create/invite the first user through Supabase Authentication. Its profile and Requester membership are created by the Auth trigger.
5. Bootstrap the first Super Admin through the trusted SQL editor, substituting the actual Auth user UUID:

```sql
insert into public.user_roles(user_id, role_id)
select 'YOUR_AUTH_USER_UUID'::uuid, id
from public.roles where name = 'Super Admin'
on conflict (user_id, role_id) do nothing;
```

6. Copy `.env.example` to `.env` and set only:

```dotenv
VITE_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
VITE_SUPABASE_ANON_KEY=YOUR_PUBLIC_ANON_KEY
```

7. Restart Vite. Configured mode always uses Supabase. Partial or invalid configuration displays an error; it does not silently fall back to demo data.
8. In Supabase Auth, disable public signup for internal use. Configure Site URL, allowed reset redirect URLs (including `/reset-password`), and SMTP/email delivery. Invite users through Supabase, then assign roles from **Administration → Users → user detail** as Super Admin. Role changes take effect on the next login.
9. The migrations create a private `documents` bucket with entity-aware storage policies, a 10 MB limit, and an image/PDF/text MIME allowlist. Do not make the bucket public.

Never place a service-role key or database password in a `VITE_` variable. These are included in the client build. `.env` is ignored by Git.

## Database migrations

| Migration                    | Purpose                                                                                                                              |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `202610050001_core.sql`      | Tables, references, indexes, eight default roles, permission mappings, RLS, user-profile trigger, numbering, audit stamping          |
| `202610050002_workflows.sql` | Stock locking/costs, assignment/movement, license limits, work-order lifecycle, PM generation, private attachments and history views |
| `202610050003_insights.sql`  | Dashboard aggregates, actionable alerts, read receipts                                                                               |
| `202610050004_integrity.sql` | IT/low-stock views, requester edit restrictions, hierarchy consistency                                                               |
| `202610050005_analytics.sql` | Reliability/cost charts and license seat balances                                                                                    |
| `202610050007_warranty.sql`  | Consolidated primary/additional warranty coverage view                                                                               |
| `202610050006_approvals.sql` | Pending/approved disposal workflow and server-side IP/MAC validation                                                                 |

The migrations are the authoritative deployment artifact. `generate-schema.mjs` regenerates the initial migration from module metadata; schema changes to an already deployed application must be added as new migrations. Never rewrite migration history after deployment.

## Access model

| Role          | Default access                                                                   |
| ------------- | -------------------------------------------------------------------------------- |
| Super Admin   | All module permissions, role membership and critical settings                    |
| Admin         | Operational management; critical settings and role administration excluded       |
| Asset Manager | Asset/master-reference management and exports; submit disposal requests          |
| IT Support    | Maintenance and software/license operations                                      |
| Technician    | Assigned work orders and relevant reference data; issue parts to assigned orders |
| Supervisor    | Read/export operations and approve selected workflows                            |
| Requester     | Submit/read own maintenance requests; correct own requests while New             |
| Viewer        | Read operational modules; no writes or exports by default                        |

Custom roles use module/action mappings: view, create, update, delete, approve, export, manage. Client guards are centralized in `src/lib/permissions.ts`; PostgreSQL policies use `private.allowed`. All operational tables have RLS enabled. Role administration is restricted to Super Admin by default. Site/company fields describe one organization's hierarchy; they are **not a tenant-isolation boundary**.

Audit and transactional history tables have no browser update/delete policies. Assets have no browser deletion policy. Changes to an existing asset's owner/location must use the assignment/movement workflows, so history is retained. Disposal creation does not dispose the asset; an authorized reviewer approves it from the disposal detail page.

## Preventive maintenance scheduling

The calendar's **Generate due work orders** button invokes `generate_pm_orders()`. Each plan/due-date pair is unique and the function locks due plans. One outstanding occurrence per plan is processed per invocation, retaining overdue dates instead of silently skipping them.

For automatic production generation, enable Supabase Cron / `pg_cron` in the project and schedule this database command as the database owner:

```sql
select cron.schedule(
  'cm-asset-pm-hourly',
  '0 * * * *',
  $$select public.generate_pm_orders();$$
);
```

Inspect `cron.job_run_details` after deployment. No browser tab needs to remain open. Plan dates follow the database date/timezone; configure the operational timezone consistently (Asia/Bangkok for this installation). The schedule is intentionally not enabled by a migration.

## Local trial mode

With both Supabase variables blank, the app starts with fictional data and stores the working dataset in IndexedDB in the current browser/origin. Records, audit history, read receipts and attachment data survive refresh and browser restart. The banner identifies local trial mode. All trial users have administrator walkthrough access; this is not production authentication.

Use the same browser and URL every time (normally `http://127.0.0.1:5173`). Another browser or origin has separate storage. IndexedDB transactions compare snapshot revisions and retry concurrent changes across tabs, including HTTP LAN origins without Web Locks; a failed transaction does not commit records or audit history. BroadcastChannel refreshes other tabs after a successful change. Private browsing and clearing site data can remove the local dataset. Export backups from **ข้อมูลบนเครื่อง / สำรองข้อมูล**; restore and reset require confirmation and download the current backup before replacing data. Local JSON backups include attachment bytes and are for restoring the local trial; they are not Supabase SQL dumps.

Double-click **เริ่มใช้งาน CM Asset 360.cmd** to build and serve the production bundle on loopback. Alternatively run `npm run build` followed by `npm run local`. The launcher window must stay open while using the app. See **ทดลองใช้งานบนเครื่อง.md** for Thai instructions. The standalone server has SPA fallback and binds only to 127.0.0.1. Stop any existing Vite server before starting it on port 5173.

`npm run test:local` uses a disposable, separate Edge profile to check browser restart, durable files, simultaneous writes from two tabs, backup/restore/reset, invalid backups, failed storage writes, and mobile layout. It does not touch the user's browser data. Real multi-user permissions are exercised by the database tests, with hosted Auth/Storage verification still needed before production.

## Operational details

- Work orders progress through Open/Assigned, In Progress, optional waiting states, Completed, Verified, Closed. Completion requires start time and repair details. Verification/closure requires approval permission. Closed/cancelled work orders cannot be reopened.
- Stock issue transactions can link to a work order and update its parts cost atomically. Direct quantity edits and negative stock are blocked. Work-order returns cannot exceed outstanding issued quantities, and their cost reversal is calculated from the issued stock. Stock adjustment requires approval/manage permission.
- License allocation requires exactly one asset or employee and cannot exceed purchased seats.
- Straight-line depreciation is prorated using a 365.25-day year and clamped at salvage value. It is a management estimate, not an accounting ledger.
- PM compliance is completed-on-or-before-due schedules divided by all due schedules. MTBF uses elapsed intervals between recorded corrective failures on the same asset; it is not a machine-runtime-based measure.
- Attachments are accessed through short-lived signed URLs. Camera QR scanning requires HTTPS/localhost, camera permission, and browser BarcodeDetector support; unsupported browsers can open labels with the phone's camera or paste the asset URL.
- Generic exports include related record UUIDs. Import relationship columns require existing UUIDs. Date filtering in the generic Report Center is by record creation date.

## Production deployment

Build with the production public Supabase variables, then serve `dist/` through an HTTPS static host. Configure SPA fallback so routes such as `/assets/<id>` return `index.html`. Example nginx location:

```nginx
location / {
    try_files $uri $uri/ /index.html;
}
```

Configure the production origin in Supabase Auth, update reset URLs, verify SMTP, and test each role in a staging project. Use database/storage backups and your organization's retention policy. Only the public anon key belongs in frontend configuration.

## Verification and remaining work

The repository includes domain tests, isolated SQL/RLS/workflow tests, and headless browser checks covering 16 primary routes, asset creation/detail, assignment, QR generation, validated import, filtered Excel export, request-to-work-order closure, stock overdraw protection, disposal approval, and mobile navigation. The browser check also fails on uncaught page exceptions or console errors. SQL tests emulate the Supabase `auth` and `storage` schemas in PGlite; they do not exercise the hosted Supabase Auth or Storage services.

**Not yet verified against a live Supabase project:** login/reset email delivery, actual Storage upload/signed-URL requests, production hosting, scheduled Cron execution, and multi-client contention under production load. No Supabase credentials or project were supplied, so no external infrastructure was provisioned.

The following scope limits remain explicit:

- User invitations and Auth account disabling are performed in the Supabase console; the application manages profiles and role membership.
- Calendar supports month/list views, not a separate week view. Calendar queries display at most 500 plans/orders; timeline displays the latest 100 of each type, with complete exports available separately.
- PM checklists and required-parts instructions are stored as text; per-checklist-item signoff and automatic reservation of required parts are not implemented.
- PDF report generation, linear barcode image generation, and offline synchronization are not implemented. QR PNG download/batch printing and Excel export are implemented.
- Alerts are refreshed while the app runs; email/push notifications are not implemented.
- Advanced site-scoped permissions and production-scale load testing require further work before a broad enterprise rollout.

Do not treat a passing local build as production certification. Complete the live staging verification above before rollout.
