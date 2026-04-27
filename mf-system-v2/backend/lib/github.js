// lib/github.js
// Shared GitHub REST API helpers used by API routes.

const GITHUB_API = "https://api.github.com";

export async function githubFetch(path, token) {
  const res = await fetch(`${GITHUB_API}${path}`, {
    headers: {
      Accept: "application/vnd.github+json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    next: { revalidate: 0 }, // never cache in Next.js fetch
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`GitHub ${res.status} ${path}: ${body}`);
  }
  return res.json();
}

// ── Vague review detection ────────────────────────────────────────────────────
const VAGUE_RE = /^(lgtm|looks good|ok|okay|good|nice|👍|✓|✔|ship it|shipit|\+1|great|approved?)\.?\s*$/i;

export function isVagueReview(body) {
  return VAGUE_RE.test((body || "").trim());
}

// ── Design label detection ────────────────────────────────────────────────────
const DESIGN_LABELS = ["design", "proposal", "rfc", "discussion", "architecture", "spec"];

export function isDesignIssue(labels) {
  return (labels || []).some(l => DESIGN_LABELS.includes(l.name?.toLowerCase()));
}

// ── Full PR fetch ─────────────────────────────────────────────────────────────
export async function fetchPRData({ owner, repo, prNumber, token }) {
  const base = `/repos/${owner}/${repo}`;
  const [pr, reviews, comments, reviewComments] = await Promise.all([
    githubFetch(`${base}/pulls/${prNumber}`, token),
    githubFetch(`${base}/pulls/${prNumber}/reviews`, token),
    githubFetch(`${base}/issues/${prNumber}/comments`, token),
    githubFetch(`${base}/pulls/${prNumber}/comments`, token),
  ]);

  const now        = Date.now();
  const openedAt   = new Date(pr.created_at);
  const updatedAt  = new Date(pr.updated_at);
  const ageHours   = (now - openedAt) / 36e5;
  const stalledHours = (now - updatedAt) / 36e5;

  const vagueReviews = reviews.filter(
    r => ["APPROVED", "COMMENTED"].includes(r.state) && isVagueReview(r.body)
  );

  const hasSubstantiveReview = reviews.some(
    r => ["APPROVED", "CHANGES_REQUESTED", "COMMENTED"].includes(r.state) &&
         !isVagueReview(r.body)
  );

  const firstReview = reviews.sort(
    (a, b) => new Date(a.submitted_at) - new Date(b.submitted_at)
  )[0];

  return {
    pr,
    openedAt,
    ageHours,
    stalledHours,
    reviews,
    vagueReviews,
    hasSubstantiveReview,
    firstReviewAt: firstReview ? new Date(firstReview.submitted_at) : null,
    commentCount: comments.length + reviewComments.length,
    requestedReviewers: (pr.requested_reviewers || []).map(r => r.login),
  };
}

// ── Post a GitHub comment ─────────────────────────────────────────────────────
export async function postGitHubComment({ owner, repo, issueNumber, body, token }) {
  const res = await fetch(
    `${GITHUB_API}/repos/${owner}/${repo}/issues/${issueNumber}/comments`,
    {
      method: "POST",
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ body }),
    }
  );
  if (!res.ok) {
    const err = await res.text().catch(() => "");
    throw new Error(`GitHub comment failed ${res.status}: ${err}`);
  }
  return res.json();
}
