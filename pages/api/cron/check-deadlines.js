// pages/api/cron/check-deadlines.js
// Vercel Cron calls this every 30 minutes.
// Finds PRs past their review_deadline with no review,
// then: posts GitHub comment + sends emails + creates flag.

import { supabaseAdmin } from "../../../lib/supabase";
import { postGitHubComment } from "../../../lib/github";

export default async function handler(req, res) {
  // Vercel Cron sends Authorization header
  if (req.headers.authorization !== `Bearer ${process.env.CRON_SECRET}`) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const now = new Date().toISOString();

  // Find open, non-draft PRs past deadline with no review yet
  const { data: stalledPRs, error } = await supabaseAdmin
    .from("pull_requests")
    .select(`
      *,
      teams(id, name, stall_hours, api_key),
      review_events(id)
    `)
    .eq("state", "open")
    .eq("draft", false)
    .is("first_review_at", null)
    .lt("review_deadline", now);

  if (error) {
    console.error("cron fetch error:", error);
    return res.status(500).json({ error: error.message });
  }

  const results = [];

  for (const pr of stalledPRs || []) {
    if ((pr.review_events || []).length > 0) continue; // has review, skip

    const team = pr.teams;
    const prUrl = `https://github.com/${pr.owner}/${pr.repo}/pull/${pr.pr_number}`;

    try {
      // 1. Check if we already notified (avoid repeat spam — once per PR)
      const { data: prevLog } = await supabaseAdmin
        .from("notifications_log")
        .select("id")
        .eq("pr_id", pr.id)
        .limit(1);

      if (prevLog && prevLog.length > 0) continue;

      // 2. Get reviewer emails from team_members
      const { data: members } = await supabaseAdmin
        .from("team_members")
        .select("github_login")
        .eq("team_id", team.id);

      const reviewerLogins = (members || [])
        .map(m => m.github_login)
        .filter(l => l !== pr.author_login);

      // 3. Post GitHub comment (uses bot token from env)
      const botToken = process.env.GITHUB_BOT_TOKEN;
      let ghOk = false;
      if (botToken) {
        const stalledHours = Math.round(
          (Date.now() - new Date(pr.opened_at)) / 36e5
        );
        const comment =
          `> ⏱ **Review overdue** — team norm: reviews within ${team.stall_hours}h\n\n` +
          `This PR has been open **${stalledHours}h** with no review. ` +
          `Requested reviewers: ${reviewerLogins.map(l => `@${l}`).join(", ") || "_none assigned_"}.\n\n` +
          `Specific, actionable feedback is the norm — not just "LGTM". ` +
          `[View team dashboard](${process.env.NEXT_PUBLIC_APP_URL}/dashboard)`;

        await postGitHubComment({
          owner: pr.owner,
          repo: pr.repo,
          issueNumber: pr.pr_number,
          body: comment,
          token: botToken,
        });
        ghOk = true;
      }

      // 4. Create flag record
      await supabaseAdmin.from("flagged_items").upsert({
        team_id:    team.id,
        kind:       "stalled_pr",
        ref_url:    prUrl,
        title:      `Stalled PR: ${pr.title} (#${pr.pr_number})`,
        detail:     `No review after ${team.stall_hours}h. Author: ${pr.author_login}.`,
        flagged_by: "system",
      }, { onConflict: "team_id,ref_url,kind" });

      // 6. Log notification
      await supabaseAdmin.from("notifications_log").insert({
        pr_id:    pr.id,
        team_id:  team.id,
        kind:     ghOk ? "github_comment" : "flag_only",
        sent_to:  reviewerLogins,
        success:  true,
      });

      results.push({ pr: pr.pr_number, repo: pr.repo, github: ghOk });
    } catch (e) {
      console.error(`Cron error for PR ${pr.pr_number}:`, e);
      await supabaseAdmin.from("notifications_log").insert({
        pr_id:   pr.id,
        team_id: pr.teams?.id,
        kind:    "error",
        sent_to: [],
        success: false,
        error:   e.message,
      });
    }
  }

  return res.status(200).json({ processed: results.length, results });
}
