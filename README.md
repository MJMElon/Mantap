# Mantap · Worker Portal

The portal for estate workers.

- **Web portal** (`#/portal`) is opened from the **Worker Portal** icon in MJM
  Intranet (signed in automatically, role Admin). It has three tiles:
  - **User Setting:** every account and its role. Admin users (from MJM
    Intranet, web and/or mobile) and Workers (User ID + password, estates,
    Stock access, reset password, deactivate).
  - **Worker Manage:** the worker list and each worker's profile, view only.
  - **Mobile View:** the phone app in a phone frame.
- **Mobile app** (`#/m`): workers sign in with their User ID and password (or
  arrive from MJM Intranet on a phone). They land on the home page and tap a
  module: **Stock**, **Rainfall**, **Diesel Record**, **Machine Service**.

MANTAP is the workers' phone screen. Each kind of record is kept by the system
that owns it, in that system's own database; MANTAP only shows the screens and
sends the records there (see [Records kept by other systems](#records-kept-by-other-systems)).

- **Frontend:** React 18 + TypeScript + Vite, with React Router (hash routes).
  The published site is the minified build in `dist/`.
- **Backend:** the **Plantation Stock** Supabase project (`pxzvayptwpvuvlenmdwp`):
  - database tables `opp_*`
  - Supabase Auth
  - the Edge Functions in `supabase/functions/`
- **Hosting:** GitHub Pages, built by `.github/workflows/pages.yml` on every
  push to `main`.
- **Interface text:** English and Bahasa Melayu (`src/lib/i18n.tsx`).

## Project layout

```
src/
  main.tsx, App.tsx          entry point and routes (#/, #/app, #/admin, #/admin/demo)
  styles.css                 all styles
  lib/
    config.ts                Supabase URL / anon key, storage keys
    supabase.ts              Supabase clients (worker and admin) + Edge Function caller
    auth.ts                  sign-in, sign-out, worker session refresh
    workers.ts               admin worker API (calls mantap-worker-admin)
    modules.ts               modules on the worker home; Stock access items
    i18n.tsx                 EN / BM text and language switch
    types.ts                 shared types
  components/                Brand, LangToggle
  pages/
    LoginPage.tsx            sign-in for workers and the Super Admin
    WorkerHomePage.tsx       worker home (phone): greeting, estates, module cards
    admin/
      AdminLayout.tsx        admin header, tabs, Super Admin check
      WorkersPage.tsx        worker list: search, estate filter, actions
      WorkerDialog.tsx       add / edit worker (estates, Stock access)
      MobileDemoPage.tsx     phone-sized preview of the worker side
  cmms/                      Diesel Record and Machine Service screens (from CMMS 2);
                             api.js = the only place that talks to CMMS 2
public/stock/                Stock module (legacy worker view of the Stock app;
                             replaced when the Stock app is rebuilt in React)
supabase/
  functions/mantap-worker-auth    worker sign-in (password checked on the server,
                                  5 wrong tries → 15-minute lock) and "me" refresh
  functions/mantap-worker-admin   worker list / create / update / reset password /
                                  status / delete (Super Admin only)
  functions/mantap-identity       who a MANTAP sign-in is (asked by the systems that
                                  keep MANTAP's records, e.g. CMMS 2)
  migrations/                     mantap_login_attempts table
```

## Records kept by other systems

| Module (home button) | Screens | Kept by |
| --- | --- | --- |
| Stock, Rainfall | `public/stock/` | Plantation Stock (this Supabase project) |
| **Diesel Record** (`#/m/cmms/fuel`) | `src/cmms/FuelRecordMobile.jsx`: three photos in any order (number plate or code label, pump meter at 0000, pump meter with the litres), each read on the phone, then plate and litres to check and Submit | **CMMS 2** → Fuel Manage → Estate Fuel Record |
| **Machine Service** (`#/m/cmms/service`) | `src/cmms/CmmsApp.jsx`, `RepairMobile.jsx`: Need a mechanic, I fixed something, Request a service, and "Your requests" | **CMMS 2** → Maintenance Work Manage |

The two CMMS modules were CMMS 2's "Worker CMMS" (MJM-Machinery-Portal `#/app`), brought
over as they are (`src/cmms/`, plain JSX with Tailwind limited to those screens). How a
record gets there:

1. The phone calls CMMS 2's **`mantap-worker`** Edge Function (in the CMMS 2 Supabase
   project) with the person's MANTAP sign-in token. Nothing else of CMMS 2 is reachable.
2. That function asks MANTAP's **`mantap-identity`** function who the token belongs to:
   the person, their estates / companies and their module access.
3. It matches those to CMMS 2 companies (same MJM Intranet company, or an estate with the
   name of the company or of one of its locations), then reads the machines and saves the
   record. Photos go up through one-time upload links it hands out.

Who may use them: **User Setting** → a worker (or an Intranet user with mobile access) →
*Machinery (records go to CMMS 2)* → Allowed. Not set = the button is hidden. An office
person looking at the mobile app (Mobile View) sees both. The company must also have the
module in CMMS 2 (Machinery Manage / Fuel Manage), and the worker's estates must be linked
to that company.

To add another system later: give it a function like `mantap-worker` that checks the token
with `mantap-identity`, add its screens under `src/`, and a button in `src/lib/modules.ts`.

## Security model

- Worker passwords are checked **only in the `mantap-worker-auth` Edge
  Function**. The browser never receives password hashes. After a correct
  password, the function issues a normal Supabase Auth session for the
  worker (`<id>@psms.app`).
- All worker management goes through `mantap-worker-admin`, which checks that
  the caller is signed in as the Super Admin and validates every field.
- The admin session is stored separately (`mantap-admin-auth`), so the
  Mobile Demo can sign in a worker without signing the admin out.
- Still open until the Stock app is rebuilt: the old Stock app reads
  `port_users` directly, so the anon key can still read that table. See
  `docs/security-next.md`.

## Local development

```bash
npm install
npm run dev          # http://localhost:5173/Mantap/
npm run build        # type-check + production build into dist/
```

## Setup (no software needed, only the Supabase and GitHub websites)

1. **Database:** stock Supabase project → SQL Editor → paste `supabase/setup.sql`
   (change the email/name at the bottom to yours) → Run.
2. **Server functions:**
   - Supabase → Account (top right) → **Access Tokens** → Generate new token → copy.
   - GitHub → this repo → Settings → Secrets and variables → Actions →
     **New repository secret** `SUPABASE_ACCESS_TOKEN` = the token.
   - GitHub → **Actions** → "Deploy Supabase functions" → **Run workflow**.
     (After that it redeploys by itself when function code changes.)
3. **Sign-in from MJM Intranet:**
   - MJM Intranet → Admin → Master Manage → Module → **Mantap**: access level
     **2 · Token redirect**, URL `https://mjmelon.github.io/Mantap/`, press
     **Generate API Key** and copy it (shown once).
   - Stock Supabase project → Edge Functions → **Secrets** → add
     `INTRANET_MODULE_API_KEY` = that key.
4. In MJM Intranet, open the Mantap module for the people who should see the
   icon. What they can do inside Mantap is set on Mantap's **User Access** page.

## Adding a module

1. Build its pages (a new route in `src/App.tsx`, or a folder under `public/`).
2. Add an entry to `MODULES` in `src/lib/modules.ts`.
3. If it needs per-worker access settings, add them to `WorkerDialog.tsx` and
   to the allowed keys in `supabase/functions/_shared/common.ts`.
