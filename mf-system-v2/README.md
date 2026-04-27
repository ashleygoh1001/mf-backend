# Meaningful Feedback — Shared Backend System

Full stack: **Supabase** (Postgres + Realtime) + **Vercel** (API + Dashboard) + **Chrome Extension**.

---

## Architecture

```
┌─────────────────────────────────────────────────────────────┐
│  GitHub.com                                                 │
│  ┌──────────────────────────────────────────────────────┐   │
│  │  Chrome Extension (content.js)                       │   │
│  │  • Shows overlays on PRs / issues                    │   │
│  │  • Watches review textarea for vague text            │   │
│  │  • POSTs events → /api/events                        │   │
│  └──────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────┘
                          │ HTTPS POST
                          ▼
┌─────────────────────────────────────────────────────────────┐
│  Vercel (Next.js)                                           │
│  /api/events        ← extension events                      │
│  /api/dashboard     ← dashboard data                        │
│  /api/resolve       ← mark items resolved                   │
│  /api/cron/...      ← every 30min: deadline checks          │
│  /dashboard         ← team dashboard UI (Next.js page)      │
│  /api/auth/...      ← GitHub OAuth (NextAuth)               │
└──────────────────┬──────────────────────────────────────────┘
                   │ Supabase JS client
                   ▼
┌─────────────────────────────────────────────────────────────┐
│  Supabase (Postgres + Realtime)                             │
│  teams, team_members, pull_requests, review_events,         │
│  flagged_items, discussion_items, notifications_log         │
└─────────────────────────────────────────────────────────────┘
```

---

## Step 1 — Supabase

1. Go to [supabase.com](https://supabase.com) → **New project**.
2. In the SQL editor, run `supabase/schema.sql` (the entire file).
3. Go to **Authentication → Providers → GitHub** and enable it.
4. Note your:
   - **Project URL**: `https://xxxx.supabase.co`
   - **Anon public key**: Settings → API
   - **Service role key**: Settings → API (keep secret)
5. Add a `api_key` column to `teams` (run in SQL editor):
   ```sql
   alter table teams add column if not exists api_key text unique default gen_random_uuid()::text;
   ```
6. Create your first team (run in SQL editor, replace values):
   ```sql
   insert into teams (name, github_org, stall_hours)
   values ('My Team', 'my-github-org', 24)
   returning id, api_key;
   ```
   Note the `api_key` — you'll need it for the extension.

---

## Step 2 — Vercel

1. Push the `backend/` folder to a GitHub repo.
2. Go to [vercel.com](https://vercel.com) → **New Project** → import that repo.
3. Set these environment variables in Vercel:

| Variable | Value |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Your Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase service role key |
| `GITHUB_CLIENT_ID` | From GitHub OAuth app (step below) |
| `GITHUB_CLIENT_SECRET` | From GitHub OAuth app |
| `NEXTAUTH_SECRET` | Any random string (`openssl rand -base64 32`) |
| `NEXTAUTH_URL` | Your Vercel deployment URL, e.g. `https://mf.vercel.app` |
| `NEXT_PUBLIC_APP_URL` | Same as above |
| `CRON_SECRET` | Any random string (used to authenticate cron calls) |
| `GITHUB_BOT_TOKEN` | A GitHub token with `repo` scope for posting comments |

4. **GitHub OAuth app**: go to GitHub → Settings → Developer settings →
   OAuth Apps → New OAuth App:
   - Homepage URL: your Vercel URL
   - Callback URL: `https://your-vercel-url/api/auth/callback/github`

5. Deploy. The cron job at `vercel.json` runs every 30 minutes automatically.

---

## Step 3 — Chrome Extension

1. Load the `extension/` folder as an unpacked extension in Chrome
   (Developer mode → Load unpacked).
2. Click the ⚡ toolbar icon and fill in:
   - **GitHub Personal Access Token** (needs `repo` scope)
   - **Dashboard URL**: your Vercel URL, e.g. `https://mf.vercel.app`
   - **Team API Key**: the `api_key` from Step 1

---

## How teammates join

1. Each teammate installs the Chrome extension.
2. They go to `https://your-vercel-url/dashboard` and click **Sign in with GitHub**.
3. If their GitHub account belongs to the org you set in `github_org`, they're
   automatically added to the team.
4. Alternatively: add them manually in Supabase:
   ```sql
   insert into team_members (team_id, user_id, github_login, avatar_url)
   values ('<team-id>', gen_random_uuid(), 'their-github-login', 'https://...');
   ```

---

## What flows where

| Action | Where it shows up |
|---|---|
| PR open >24h with no review | Banner in extension + flagged column in dashboard |
| Countdown reaches zero | Red blinking timer in dashboard + GitHub comment + email |
| Vague review submitted | Banner in extension + flagged column |
| "Add to discussion" clicked on issue | Appears in "To Discuss" column instantly (realtime) |
| Teammate resolves a flag | Disappears from dashboard for everyone (realtime) |

---

## File structure

```
mf-system/
├── supabase/
│   └── schema.sql                  # Run once in Supabase SQL editor
│
├── backend/                        # Deploy to Vercel
│   ├── package.json
│   ├── vercel.json                 # Cron job config
│   ├── lib/
│   │   ├── supabase.js             # DB client
│   │   ├── github.js               # GitHub API helpers
│   │   └── email.js                # SMTP email
│   ├── pages/
│   │   ├── _app.js
│   │   ├── dashboard.js            # Main dashboard UI
│   │   └── api/
│   │       ├── auth/[...nextauth].js  # GitHub OAuth
│   │       ├── events.js           # Extension → backend
│   │       ├── dashboard.js        # Dashboard data API
│   │       ├── resolve.js          # Resolve flags/discussions
│   │       └── cron/
│   │           └── check-deadlines.js  # 30-min cron
│   └── styles/
│       ├── globals.css
│       └── dashboard.module.css
│
└── extension/                      # Load unpacked in Chrome
    ├── manifest.json
    ├── icons/
    └── src/
        ├── background.js           # Service worker + backend sync
        ├── content.js              # GitHub page overlays
        ├── overlay.css             # Injected styles
        ├── popup.html              # Settings popup
        └── popup.js
```
