// background.js — v2
// Handles GitHub API calls, posts events to the shared backend,
// and manages local settings + dismissal state.

const GITHUB_API = "https://api.github.com";

// ── Helpers ───────────────────────────────────────────────────────────────────

async function githubFetch(url, token) {
  const headers = { "Accept": "application/vnd.github+json" };
  if (token) headers["Authorization"] = `Bearer ${token}`;
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`GitHub API ${res.status}: ${url}`);
  return res.json();
}

async function postToBackend(kind, payload) {
  const { backendUrl, apiKey } = await getStoredSettings();
  if (!backendUrl || !apiKey) return; // backend not configured

  const url = `${backendUrl.replace(/\/$/, "")}/api/events`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-mf-api-key": apiKey,
    },
    body: JSON.stringify({ kind, payload }),
  });
  if (!res.ok) {
    const err = await res.text().catch(() => "");
    console.warn(`[mf] backend event failed (${kind}): ${res.status} ${err}`);
  }
}

function getStoredSettings() {
  return new Promise(resolve => {
    chrome.storage.sync.get(
      ["token", "enabledRepos", "stallHours", "backendUrl", "apiKey"],
      data => resolve({
        token:        data.token || "",
        enabledRepos: data.enabledRepos || [],
        stallHours:   data.stallHours || 24,
        backendUrl:   data.backendUrl || "",
        apiKey:       data.apiKey || "",
      })
    );
  });
}

// ── Message handler ───────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  switch (msg.type) {
    case "FETCH_PR_DATA":
      handleFetchPR(msg.payload).then(sendResponse).catch(e =>
        sendResponse({ error: e.message })
      );
      return true;

    case "FETCH_ISSUE_DATA":
      handleFetchIssue(msg.payload).then(sendResponse).catch(e =>
        sendResponse({ error: e.message })
      );
      return true;

    case "POST_EVENT":
      postToBackend(msg.payload.kind, msg.payload.data)
        .then(() => sendResponse({ ok: true }))
        .catch(e => sendResponse({ error: e.message }));
      return true;

    case "GET_SETTINGS":
      getStoredSettings().then(sendResponse);
      return true;

    case "SAVE_SETTINGS":
      chrome.storage.sync.set(msg.payload, () => sendResponse({ ok: true }));
      return true;

    case "DISMISS": {
      const key = `dismissed_${msg.payload.id}`;
      chrome.storage.local.set({ [key]: Date.now() }, () =>
        sendResponse({ ok: true })
      );
      return true;
    }

    case "CHECK_DISMISSED": {
      const key = `dismissed_${msg.payload.id}`;
      chrome.storage.local.get(key, data => {
        const ts      = data[key];
        const expired = !ts || Date.now() - ts > 4 * 60 * 60 * 1000;
        sendResponse({ dismissed: !expired });
      });
      return true;
    }
  }
});

// ── PR data fetch ─────────────────────────────────────────────────────────────

async function handleFetchPR({ owner, repo, prNumber, token }) {
  const base = `${GITHUB_API}/repos/${owner}/${repo}`;

  const [pr, reviews, comments, reviewComments] = await Promise.all([
    githubFetch(`${base}/pulls/${prNumber}`, token),
    githubFetch(`${base}/pulls/${prNumber}/reviews`, token),
    githubFetch(`${base}/issues/${prNumber}/comments`, token),
    githubFetch(`${base}/pulls/${prNumber}/comments`, token),
  ]);

  const now         = Date.now();
  const createdAt   = new Date(pr.created_at).getTime();
  const updatedAt   = new Date(pr.updated_at).getTime();
  const ageHours    = (now - createdAt) / 36e5;
  const stalledHours = (now - updatedAt) / 36e5;

  const vaguePatterns = /^(lgtm|looks good|ok|okay|good|nice|👍|✓|✔|ship it|shipit|\+1|great|approved?)\.?\s*$/i;
  const vagueReviews  = reviews.filter(r =>
    ["APPROVED", "COMMENTED"].includes(r.state) && vaguePatterns.test((r.body || "").trim())
  );
  const hasReview = reviews.some(r =>
    ["APPROVED", "CHANGES_REQUESTED", "COMMENTED"].includes(r.state)
  );
  const hasSubstantiveReview = reviews.some(r =>
    ["APPROVED", "CHANGES_REQUESTED", "COMMENTED"].includes(r.state) &&
    !vaguePatterns.test((r.body || "").trim())
  );

  // Sync PR to backend
  await postToBackend("pr_synced", {
    github_pr_id: pr.id,
    owner, repo,
    pr_number:    pr.number,
    title:        pr.title,
    author_login: pr.user?.login,
    state:        pr.state,
    draft:        pr.draft,
    opened_at:    pr.created_at,
    first_review_at: reviews.length
      ? reviews.sort((a,b) => new Date(a.submitted_at)-new Date(b.submitted_at))[0].submitted_at
      : null,
    merged_at: pr.merged_at || null,
    closed_at: pr.closed_at || null,
  });

  return {
    pr: {
      number:    pr.number,
      title:     pr.title,
      author:    pr.user?.login,
      state:     pr.state,
      draft:     pr.draft,
      ageHours:  Math.round(ageHours * 10) / 10,
      stalledHours: Math.round(stalledHours * 10) / 10,
      reviewers: (pr.requested_reviewers || []).map(r => r.login),
    },
    reviews: reviews.map(r => ({
      user: r.user?.login, state: r.state, body: r.body, submittedAt: r.submitted_at,
    })),
    vagueReviewCount:    vagueReviews.length,
    hasReview,
    hasSubstantiveReview,
    commentCount:        comments.length + reviewComments.length,
    stalledHours:        Math.round(stalledHours * 10) / 10,
  };
}

// ── Issue data fetch ──────────────────────────────────────────────────────────

async function handleFetchIssue({ owner, repo, issueNumber, token }) {
  const base = `${GITHUB_API}/repos/${owner}/${repo}`;

  const [issue, comments] = await Promise.all([
    githubFetch(`${base}/issues/${issueNumber}`, token),
    githubFetch(`${base}/issues/${issueNumber}/comments`, token),
  ]);

  const now          = Date.now();
  const updatedAt    = new Date(issue.updated_at).getTime();
  const stalledHours = (now - updatedAt) / 36e5;

  const designLabels  = ["design","proposal","rfc","discussion","architecture","spec"];
  const isDesignProposal = (issue.labels || []).some(l =>
    designLabels.includes(l.name.toLowerCase())
  );

  const lastComment = comments[comments.length - 1];

  return {
    issue: {
      number:       issue.number,
      title:        issue.title,
      author:       issue.user?.login,
      state:        issue.state,
      labels:       (issue.labels || []).map(l => l.name),
      assignees:    (issue.assignees || []).map(a => a.login),
      stalledHours: Math.round(stalledHours * 10) / 10,
    },
    isDesignProposal,
    commentCount:    comments.length,
    lastCommentUser: lastComment?.user?.login || null,
    stalledHours:    Math.round(stalledHours * 10) / 10,
  };
}
