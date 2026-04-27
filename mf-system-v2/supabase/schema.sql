-- ============================================================
-- Meaningful Feedback — Supabase Schema
-- Run this in the Supabase SQL editor after creating a project.
-- ============================================================

-- Enable UUID generation
create extension if not exists "pgcrypto";

-- ── Teams ────────────────────────────────────────────────────
create table teams (
  id            uuid primary key default gen_random_uuid(),
  name          text not null,
  github_org    text,                    -- optional: restrict to one org
  repo_filter   text[],                  -- [] = all repos, else owner/repo list
  stall_hours   integer not null default 24,
  created_at    timestamptz not null default now()
);

-- ── Team members ─────────────────────────────────────────────
create table team_members (
  id            uuid primary key default gen_random_uuid(),
  team_id       uuid not null references teams(id) on delete cascade,
  user_id       uuid not null references auth.users(id) on delete cascade,
  github_login  text not null,
  avatar_url    text,
  role          text not null default 'member',   -- 'member' | 'lead'
  joined_at     timestamptz not null default now(),
  unique (team_id, user_id)
);

-- ── PR records ───────────────────────────────────────────────
create table pull_requests (
  id             uuid primary key default gen_random_uuid(),
  team_id        uuid not null references teams(id) on delete cascade,
  github_pr_id   bigint not null,
  owner          text not null,
  repo           text not null,
  pr_number      integer not null,
  title          text not null,
  author_login   text not null,
  state          text not null default 'open',   -- 'open' | 'closed' | 'merged'
  draft          boolean not null default false,
  opened_at      timestamptz not null,
  review_deadline timestamptz,                   -- opened_at + stall_hours
  first_review_at timestamptz,
  merged_at      timestamptz,
  closed_at      timestamptz,
  last_synced_at timestamptz not null default now(),
  unique (team_id, owner, repo, pr_number)
);

-- ── Review events ────────────────────────────────────────────
create table review_events (
  id            uuid primary key default gen_random_uuid(),
  pr_id         uuid not null references pull_requests(id) on delete cascade,
  reviewer_login text not null,
  state         text not null,   -- 'APPROVED' | 'CHANGES_REQUESTED' | 'COMMENTED'
  body          text,
  is_vague      boolean not null default false,
  submitted_at  timestamptz not null,
  recorded_at   timestamptz not null default now()
);

-- ── Flagged items ────────────────────────────────────────────
-- Anything that the extension or background job flags
create table flagged_items (
  id            uuid primary key default gen_random_uuid(),
  team_id       uuid not null references teams(id) on delete cascade,
  kind          text not null,
    -- 'stalled_pr' | 'vague_review' | 'design_no_response' | 'stalled_issue'
  ref_url       text not null,
  title         text not null,
  detail        text,
  flagged_by    text not null,   -- github login who triggered the flag
  flagged_at    timestamptz not null default now(),
  resolved      boolean not null default false,
  resolved_at   timestamptz,
  resolved_by   text
);

-- ── Discussion items ─────────────────────────────────────────
-- Things the team wants to discuss synchronously
create table discussion_items (
  id            uuid primary key default gen_random_uuid(),
  team_id       uuid not null references teams(id) on delete cascade,
  title         text not null,
  detail        text,
  ref_url       text,
  added_by      text not null,   -- github login
  added_at      timestamptz not null default now(),
  resolved      boolean not null default false,
  resolved_at   timestamptz,
  resolved_by   text,
  priority      integer not null default 0   -- higher = more urgent
);

-- ── Notifications log ────────────────────────────────────────
create table notifications_log (
  id            uuid primary key default gen_random_uuid(),
  pr_id         uuid references pull_requests(id),
  team_id       uuid not null references teams(id) on delete cascade,
  kind          text not null,   -- 'email' | 'github_comment'
  sent_to       text[],
  sent_at       timestamptz not null default now(),
  success       boolean not null default true,
  error         text
);

-- ── RLS policies ─────────────────────────────────────────────
alter table teams            enable row level security;
alter table team_members     enable row level security;
alter table pull_requests    enable row level security;
alter table review_events    enable row level security;
alter table flagged_items    enable row level security;
alter table discussion_items enable row level security;
alter table notifications_log enable row level security;

-- Members can read their team's data
create policy "team members read teams"
  on teams for select
  using (
    id in (
      select team_id from team_members where user_id = auth.uid()
    )
  );

create policy "team members read members"
  on team_members for select
  using (team_id in (
    select team_id from team_members where user_id = auth.uid()
  ));

create policy "team members read prs"
  on pull_requests for select
  using (team_id in (
    select team_id from team_members where user_id = auth.uid()
  ));

create policy "team members read reviews"
  on review_events for select
  using (pr_id in (
    select id from pull_requests where team_id in (
      select team_id from team_members where user_id = auth.uid()
    )
  ));

create policy "team members read flags"
  on flagged_items for select
  using (team_id in (
    select team_id from team_members where user_id = auth.uid()
  ));

create policy "team members read discussions"
  on discussion_items for select
  using (team_id in (
    select team_id from team_members where user_id = auth.uid()
  ));

-- Members can insert/update via service role (API), not directly
-- The backend API uses the service role key which bypasses RLS

-- ── Realtime ─────────────────────────────────────────────────
-- Enable realtime for dashboard live updates
alter publication supabase_realtime add table pull_requests;
alter publication supabase_realtime add table flagged_items;
alter publication supabase_realtime add table discussion_items;
alter publication supabase_realtime add table review_events;
