// content.js — v2
// Posts flags and discussion items to the shared backend in addition
// to showing local overlays. All overlay logic is unchanged from v1.

(function () {
  "use strict";

  let settings   = { token: "", enabledRepos: [], stallHours: 24 };
  let currentPath = location.pathname;

  init();

  async function init() {
    settings = await getSettings();
    runPage();
    watchNavigation();
  }

  function watchNavigation() {
    const pushState = history.pushState.bind(history);
    history.pushState = function (...args) {
      pushState(...args);
      onNavigate();
    };
    window.addEventListener("popstate", onNavigate);

    new MutationObserver(debounce(() => {
      if (location.pathname !== currentPath) onNavigate();
    }, 300)).observe(document.body, { childList: true, subtree: true });
  }

  function onNavigate() {
    currentPath = location.pathname;
    document.querySelectorAll(".mf-overlay,.mf-banner,.mf-review-nudge,.mf-stale-badge")
      .forEach(el => el.remove());
    setTimeout(runPage, 800);
  }

  function runPage() {
    const { owner, repo, type, number } = parsePath(location.pathname);
    if (!owner || !repo) return;
    if (!isEnabledRepo(owner, repo)) return;
    if (type === "pull" && number)   initPROverlay(owner, repo, number);
    if (type === "issues" && number) initIssueOverlay(owner, repo, number);
    if (type === "pull")             watchReviewTextarea(owner, repo);
  }

  function parsePath(path) {
    const m = path.match(/^\/([^/]+)\/([^/]+)\/(pull|issues)\/(\d+)/);
    if (m) return { owner: m[1], repo: m[2], type: m[3], number: parseInt(m[4], 10) };
    const m2 = path.match(/^\/([^/]+)\/([^/]+)\/(pull|issues)/);
    if (m2) return { owner: m2[1], repo: m2[2], type: m2[3], number: null };
    return {};
  }

  function isEnabledRepo(owner, repo) {
    if (!settings.enabledRepos?.length) return true;
    return settings.enabledRepos.some(r =>
      r.toLowerCase() === `${owner}/${repo}`.toLowerCase()
    );
  }

  // ── PR overlay ──────────────────────────────────────────────────────────────
  async function initPROverlay(owner, repo, prNumber) {
    const dismissId = `pr_${owner}_${repo}_${prNumber}`;
    if (await checkDismissed(dismissId)) return;

    const data = await sendMsg("FETCH_PR_DATA", { owner, repo, prNumber, token: settings.token });
    if (data.error || !data.pr) return;

    const { pr, vagueReviewCount, hasReview, hasSubstantiveReview, stalledHours } = data;
    const threshold = settings.stallHours || 24;
    const prUrl     = `https://github.com/${owner}/${repo}/pull/${prNumber}`;

    // Stalled: no review after threshold
    if (!hasReview && !pr.draft && stalledHours >= threshold) {
      injectStalledPRBanner(pr, stalledHours, dismissId);

      // Post flag to backend
      sendMsg("POST_EVENT", {
        kind: "flag",
        data: {
          kind:       "stalled_pr",
          ref_url:    prUrl,
          title:      `Stalled PR: ${pr.title} (#${prNumber})`,
          detail:     `No review after ${Math.round(stalledHours)}h. Author: ${pr.author}.`,
          flagged_by: getCurrentUserLogin(),
        },
      });
    }

    // Vague reviews
    if (vagueReviewCount > 0) {
      injectVagueReviewWarning(vagueReviewCount, dismissId + "_vague");
    }
  }

  // ── Issue overlay ───────────────────────────────────────────────────────────
  async function initIssueOverlay(owner, repo, issueNumber) {
    const dismissId = `issue_${owner}_${repo}_${issueNumber}`;
    if (await checkDismissed(dismissId)) return;

    const data = await sendMsg("FETCH_ISSUE_DATA", { owner, repo, issueNumber, token: settings.token });
    if (data.error || !data.issue) return;

    const { issue, isDesignProposal, commentCount, stalledHours } = data;
    const threshold = settings.stallHours || 24;
    const issueUrl  = `https://github.com/${owner}/${repo}/issues/${issueNumber}`;

    if (isDesignProposal && commentCount === 0) {
      injectDesignProposalNudge(issue, dismissId);
      sendMsg("POST_EVENT", {
        kind: "flag",
        data: {
          kind:       "design_no_response",
          ref_url:    issueUrl,
          title:      `Design proposal with no response: ${issue.title}`,
          flagged_by: getCurrentUserLogin(),
        },
      });
    } else if (isDesignProposal && stalledHours >= threshold) {
      injectStalledIssueNudge(issue, stalledHours, dismissId);
      sendMsg("POST_EVENT", {
        kind: "flag",
        data: {
          kind:       "stalled_issue",
          ref_url:    issueUrl,
          title:      `Stalled design proposal: ${issue.title} (${Math.round(stalledHours)}h)`,
          flagged_by: getCurrentUserLogin(),
        },
      });
    }
  }

  // ── Review textarea watcher ─────────────────────────────────────────────────
  function watchReviewTextarea(owner, repo) {
    const VAGUE = /^(lgtm|looks good|ok|okay|good|nice|👍|✓|✔|ship it|shipit|\+1|great|approved?)\.?\s*$/i;
    let nudgeEl = null;

    function checkTextarea(ta) {
      const val    = ta.value.trim();
      const isVague = VAGUE.test(val) && val.length > 0;
      const isShort = val.length > 0 && val.length < 30 && !isVague;

      if (nudgeEl) { nudgeEl.remove(); nudgeEl = null; }

      if (isVague) {
        nudgeEl = createInlineNudge(
          "⚡ Your team's norm: be specific",
          "What did you check? What would make this stronger?",
          "nudge-vague"
        );
        ta.parentNode?.insertBefore(nudgeEl, ta.nextSibling);
      } else if (isShort) {
        nudgeEl = createInlineNudge(
          "💬 Quick check",
          "Make sure there's something actionable the author can act on.",
          "nudge-short"
        );
        ta.parentNode?.insertBefore(nudgeEl, ta.nextSibling);
      }
    }

    function attachListeners() {
      document.querySelectorAll(
        "textarea#pull_request_review_body," +
        "textarea.js-comment-field," +
        "textarea[name='pull_request_review[body]']"
      ).forEach(ta => {
        if (ta.dataset.mfWatched) return;
        ta.dataset.mfWatched = "1";
        ta.addEventListener("input", debounce(() => checkTextarea(ta), 400));
        ta.addEventListener("blur", () => checkTextarea(ta));
      });
    }

    attachListeners();
    new MutationObserver(debounce(attachListeners, 500))
      .observe(document.body, { childList: true, subtree: true });
  }

  // ── "Add to discussion" button ──────────────────────────────────────────────
  // Inject an "Add to team discussion list" button on issues
  function injectDiscussionButton(issueTitle, issueUrl) {
    const actionsBar = document.querySelector(".gh-header-actions");
    if (!actionsBar || document.getElementById("mf-discuss-btn")) return;

    const btn = el("button", "mf-discuss-btn");
    btn.id = "mf-discuss-btn";
    btn.textContent = "+ Discuss";
    btn.title = "Add to team's discussion list";
    btn.style.cssText = `
      font-size: 12px; padding: 4px 10px; border-radius: 5px;
      background: #1a1d27; border: 1px solid #2a3f5f; color: #c8d8f0;
      cursor: pointer; font-family: monospace; margin-left: 8px;
    `;
    btn.addEventListener("click", async () => {
      btn.textContent = "✓ Added";
      btn.disabled = true;
      await sendMsg("POST_EVENT", {
        kind: "discussion_add",
        data: {
          title:    issueTitle,
          ref_url:  issueUrl,
          added_by: getCurrentUserLogin(),
        },
      });
    });
    actionsBar.appendChild(btn);
  }

  // ── UI builders ─────────────────────────────────────────────────────────────
  function injectStalledPRBanner(pr, stalledHours, dismissId) {
    const hours  = Math.round(stalledHours);
    const banner = el("div", "mf-banner mf-banner--stalled");
    banner.innerHTML = `
      <div class="mf-banner__icon">⏱</div>
      <div class="mf-banner__body">
        <strong>This PR has been waiting ${hours}h with no review.</strong>
        <span>Team norm: reviews within ${Math.round(settings.stallHours || 24)}h with specific, actionable comments — not just "LGTM".</span>
      </div>
      <button class="mf-banner__dismiss" data-dismiss="${dismissId}" aria-label="Dismiss">×</button>
    `;
    insertBanner(banner, dismissId);
  }

  function injectVagueReviewWarning(count, dismissId) {
    const banner = el("div", "mf-banner mf-banner--vague");
    banner.innerHTML = `
      <div class="mf-banner__icon">💬</div>
      <div class="mf-banner__body">
        <strong>${count === 1 ? "A review" : `${count} reviews`} on this PR ${count === 1 ? "is" : "are"} vague.</strong>
        <span>Specific feedback helps the author understand what was checked and what could be improved.</span>
      </div>
      <button class="mf-banner__dismiss" data-dismiss="${dismissId}" aria-label="Dismiss">×</button>
    `;
    insertBanner(banner, dismissId);
  }

  function injectDesignProposalNudge(issue, dismissId) {
    const banner = el("div", "mf-banner mf-banner--design");
    banner.innerHTML = `
      <div class="mf-banner__icon">🗺</div>
      <div class="mf-banner__body">
        <strong>This design proposal has no responses yet.</strong>
        <span>Team norm: design proposals get discussed in the same session, with a decision or next step recorded.</span>
      </div>
      <button class="mf-banner__dismiss" data-dismiss="${dismissId}" aria-label="Dismiss">×</button>
    `;
    insertBanner(banner, dismissId);
    injectDiscussionButton(issue.title, `https://github.com${location.pathname}`);
  }

  function injectStalledIssueNudge(issue, stalledHours, dismissId) {
    const hours  = Math.round(stalledHours);
    const banner = el("div", "mf-banner mf-banner--design");
    banner.innerHTML = `
      <div class="mf-banner__icon">📋</div>
      <div class="mf-banner__body">
        <strong>This proposal has been inactive for ${hours}h.</strong>
        <span>Team norm: open design questions get a decision or an explicit "revisit later" recorded.</span>
      </div>
      <button class="mf-banner__dismiss" data-dismiss="${dismissId}" aria-label="Dismiss">×</button>
    `;
    insertBanner(banner, dismissId);
    injectDiscussionButton(issue.title, `https://github.com${location.pathname}`);
  }

  function createInlineNudge(title, body, cls) {
    const n = el("div", `mf-review-nudge ${cls}`);
    n.innerHTML = `<strong>${title}</strong><span>${body}</span>`;
    return n;
  }

  function insertBanner(banner, dismissId) {
    const targets = [
      document.querySelector(".gh-header-meta"),
      document.querySelector(".js-issue-header"),
      document.querySelector("#partial-discussion-header"),
      document.querySelector(".pull-request-tab-content"),
      document.querySelector("main"),
    ];
    const target = targets.find(Boolean);
    if (!target) return;
    if (document.querySelector(`[data-dismiss="${dismissId}"]`)) return;

    target.parentNode?.insertBefore(banner, target.nextSibling) ?? target.prepend(banner);

    banner.querySelector("[data-dismiss]")?.addEventListener("click", async (e) => {
      const id = e.currentTarget.dataset.dismiss;
      await sendMsg("DISMISS", { id });
      banner.classList.add("mf-banner--dismissed");
      setTimeout(() => banner.remove(), 300);
    });

    requestAnimationFrame(() => banner.classList.add("mf-banner--visible"));
  }

  // ── Utilities ────────────────────────────────────────────────────────────────
  function el(tag, cls) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    return e;
  }

  function debounce(fn, ms) {
    let t;
    return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
  }

  function sendMsg(type, payload) {
    return new Promise(resolve => chrome.runtime.sendMessage({ type, payload }, resolve));
  }

  function getSettings() { return sendMsg("GET_SETTINGS", {}); }
  function checkDismissed(id) {
    return sendMsg("CHECK_DISMISSED", { id }).then(r => r?.dismissed ?? false);
  }

  function getCurrentUserLogin() {
    // GitHub puts the current user's login in the DOM
    return document.querySelector("meta[name='user-login']")?.content || "unknown";
  }

})();
