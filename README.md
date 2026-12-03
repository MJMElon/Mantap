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
  arrive from MJM Intranet on a phone). They land on the Worker Portal home
  and tap **Stock**. More modules will be added later.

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
public/stock/                Stock and Rainfall phone screens (data in the PORT project)
machinery/                   Machinery phone screens (Worker CMMS, moved from CMMS 2 /
                             repo MJM-Machinery-Portal): Diesel Usage Record, Machine
                             Service & Maintenance. Own page at /Mantap/machinery/#/app,
                             built with Tailwind (tailwind.config.js covers only this
                             folder). Data, Edge Functions and SQL stay in the CMMS 2
                             project; sign-in is CMMS 2's (through MJM Intranet), shared
                             because both sites are on mjmelon.github.io.
supabase/
  functions/mantap-worker-auth    worker sign-in (password checked on the server,
                                  5 wrong tries → 15-minute lock) and "me" refresh
  functions/mantap-worker-admin   worker list / create / update / reset password /
                                  status / delete (Super Admin only)
  migrations/                     mantap_login_attempts table
```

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
