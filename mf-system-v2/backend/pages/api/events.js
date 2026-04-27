// pages/api/events.js
// The Chrome extension POSTs events here.
// Validates the team API key, then writes to Supabase and triggers
// deadline notifications if needed.

import { supabaseAdmin } from "../../lib/supabase";
import { isVagueReview } from "../../lib/github";

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();

  // Auth: team API key sent in header
  const apiKey = req.headers["x-mf-api-key"];
  if (!apiKey) return res.status(401).json({ error: "Missing x-mf-api-key" });

  // Look up team by API key (stored in teams table)
  const { data: team, error: teamErr } = await supabaseAdmin
    .from("teams")
    .select("*")
    .eq("api_key", apiKey)
    .single();

  if (teamErr || !team) return res.status(401).json({ error: "Invalid API key" });

  const { kind, payload } = req.body;
  if (!kind || !payload) return res.status(400).json({ error: "Missing kind or payload" });

  try {
    switch (kind) {
      case "pr_opened":
      case "pr_synced":
        await upsertPR(team, payload);
        break;
      case "review_submitted":
        await recordReview(team, payload);
        break;
      case "flag":
        await createFlag(team, payload);
        break;
      case "discussion_add":
        await addDiscussion(team, payload);
        break;
      default:
        return res.status(400).json({ error: `Unknown event kind: ${kind}` });
    }
    return res.status(200).json({ ok: true });
  } catch (e) {
    console.error(`Event ${kind} error:`, e);
    return res.status(500).json({ error: e.message });
  }
}

// ── Upsert PR ─────────────────────────────────────────────────────────────────
async function upsertPR(team, p) {
  const openedAt = new Date(p.opened_at);
  const deadline = new Date(openedAt.getTime() + team.stall_hours * 36e5);

  const { error } = await supabaseAdmin.from("pull_requests").upsert({
    team_id:         team.id,
    github_pr_id:    p.github_pr_id,
    owner:           p.owner,
    repo:            p.repo,
    pr_number:       p.pr_number,
    title:           p.title,
    author_login:    p.author_login,
    state:           p.state || "open",
    draft:           p.draft || false,
    opened_at:       openedAt.toISOString(),
    review_deadline: deadline.toISOString(),
    first_review_at: p.first_review_at || null,
    merged_at:       p.merged_at || null,
    closed_at:       p.closed_at || null,
    last_synced_at:  new Date().toISOString(),
  }, { onConflict: "team_id,owner,repo,pr_number" });

  if (error) throw error;
}

// ── Record review ─────────────────────────────────────────────────────────────
async function recordReview(team, p) {
  // Find the PR record
  const { data: pr } = await supabaseAdmin
    .from("pull_requests")
    .select("id, first_review_at")
    .eq("team_id", team.id)
    .eq("owner", p.owner)
    .eq("repo", p.repo)
    .eq("pr_number", p.pr_number)
    .single();

  if (!pr) throw new Error("PR not found — sync it first");

  const vague = isVagueReview(p.body);

  await supabaseAdmin.from("review_events").insert({
    pr_id:         pr.id,
    reviewer_login: p.reviewer_login,
    state:         p.state,
    body:          p.body,
    is_vague:      vague,
    submitted_at:  p.submitted_at,
  });

  // Update first_review_at if not set
  if (!pr.first_review_at) {
    await supabaseAdmin
      .from("pull_requests")
      .update({ first_review_at: p.submitted_at })
      .eq("id", pr.id);
  }

  // Flag vague review
  if (vague) {
    await supabaseAdmin.from("flagged_items").insert({
      team_id:    team.id,
      kind:       "vague_review",
      ref_url:    `https://github.com/${p.owner}/${p.repo}/pull/${p.pr_number}`,
      title:      `Vague review on #${p.pr_number}: "${p.body?.slice(0, 40)}"`,
      detail:     `Reviewer: ${p.reviewer_login}. Review body: "${p.body}"`,
      flagged_by: p.reviewer_login,
    });
  }
}

// ── Create flag ───────────────────────────────────────────────────────────────
async function createFlag(team, p) {
  // Deduplicate: don't re-flag same item if already open
  const { data: existing } = await supabaseAdmin
    .from("flagged_items")
    .select("id")
    .eq("team_id", team.id)
    .eq("ref_url", p.ref_url)
    .eq("kind", p.kind)
    .eq("resolved", false)
    .limit(1);

  if (existing && existing.length > 0) return; // already flagged

  await supabaseAdmin.from("flagged_items").insert({
    team_id:    team.id,
    kind:       p.kind,
    ref_url:    p.ref_url,
    title:      p.title,
    detail:     p.detail || null,
    flagged_by: p.flagged_by,
  });
}

// ── Add discussion item ───────────────────────────────────────────────────────
async function addDiscussion(team, p) {
  await supabaseAdmin.from("discussion_items").insert({
    team_id:  team.id,
    title:    p.title,
    detail:   p.detail || null,
    ref_url:  p.ref_url || null,
    added_by: p.added_by,
    priority: p.priority || 0,
  });
}
