// pages/api/dashboard.js
// Returns all data the dashboard needs in one call.
// Protected: user must be signed in via NextAuth.

import { getServerSession } from "next-auth/next";
import { authOptions } from "./auth/[...nextauth]";
import { supabaseAdmin } from "../../lib/supabase";

export default async function handler(req, res) {
  if (req.method !== "GET") return res.status(405).end();

  const session = await getServerSession(req, res, authOptions);
  if (!session) return res.status(401).json({ error: "Not signed in" });

  const teamId = req.query.team_id;
  if (!teamId) return res.status(400).json({ error: "Missing team_id" });

  // Verify user is a member of this team
  const isMember = session.teams?.some(t => t.team_id === teamId);
  if (!isMember) return res.status(403).json({ error: "Not a team member" });

  const now = new Date();

  const [prsRes, flagsRes, discussionsRes, membersRes] = await Promise.all([
    // Open PRs with review events
    supabaseAdmin
      .from("pull_requests")
      .select(`
        id, owner, repo, pr_number, title, author_login,
        state, draft, opened_at, review_deadline, first_review_at,
        review_events(reviewer_login, state, body, is_vague, submitted_at)
      `)
      .eq("team_id", teamId)
      .eq("state", "open")
      .eq("draft", false)
      .order("review_deadline", { ascending: true }),

    // Open flags
    supabaseAdmin
      .from("flagged_items")
      .select("*")
      .eq("team_id", teamId)
      .eq("resolved", false)
      .order("flagged_at", { ascending: false }),

    // Open discussion items
    supabaseAdmin
      .from("discussion_items")
      .select("*")
      .eq("team_id", teamId)
      .eq("resolved", false)
      .order("priority", { ascending: false })
      .order("added_at", { ascending: true }),

    // Team members
    supabaseAdmin
      .from("team_members")
      .select("github_login, avatar_url, role, joined_at")
      .eq("team_id", teamId),
  ]);

  const prs = (prsRes.data || []).map(pr => {
    const deadline    = new Date(pr.review_deadline);
    const msLeft      = deadline - now;
    const hoursLeft   = msLeft / 36e5;
    const overdue     = msLeft < 0;
    const hasReview   = (pr.review_events || []).some(r =>
      ["APPROVED", "CHANGES_REQUESTED", "COMMENTED"].includes(r.state) && !r.is_vague
    );
    const vagueOnly   = !hasReview && (pr.review_events || []).some(r => r.is_vague);

    return {
      ...pr,
      hoursLeft:    Math.round(hoursLeft * 10) / 10,
      overdue,
      hasReview,
      vagueOnly,
      prUrl: `https://github.com/${pr.owner}/${pr.repo}/pull/${pr.pr_number}`,
    };
  });

  // Norm compliance score: % of PRs reviewed within deadline
  const { data: recentPRs } = await supabaseAdmin
    .from("pull_requests")
    .select("opened_at, review_deadline, first_review_at")
    .eq("team_id", teamId)
    .not("first_review_at", "is", null)
    .gte("opened_at", new Date(now - 14 * 24 * 36e5).toISOString()); // last 2 weeks

  const complianceScore = recentPRs?.length
    ? Math.round(
        recentPRs.filter(p =>
          new Date(p.first_review_at) <= new Date(p.review_deadline)
        ).length / recentPRs.length * 100
      )
    : null;

  return res.status(200).json({
    prs,
    flags:       flagsRes.data  || [],
    discussions: discussionsRes.data || [],
    members:     membersRes.data || [],
    complianceScore,
    generatedAt: now.toISOString(),
  });
}
