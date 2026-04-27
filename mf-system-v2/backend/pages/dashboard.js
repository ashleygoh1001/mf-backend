// pages/dashboard.js
// Main team dashboard. Requires GitHub OAuth sign-in.
// Realtime updates via Supabase subscription.

import { useState, useEffect, useCallback, useRef } from "react";
import { useSession, signIn, signOut } from "next-auth/react";
import { createClient } from "@supabase/supabase-js";
import Head from "next/head";
import styles from "../styles/dashboard.module.css";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
);

// ── Countdown component ───────────────────────────────────────────────────────
function Countdown({ deadline, overdue }) {
  const [display, setDisplay] = useState("");
  const [urgent, setUrgent] = useState(false);

  useEffect(() => {
    function tick() {
      const ms = new Date(deadline) - Date.now();
      if (ms <= 0) {
        setDisplay("OVERDUE");
        setUrgent(true);
        return;
      }
      const h = Math.floor(ms / 36e5);
      const m = Math.floor((ms % 36e5) / 6e4);
      const s = Math.floor((ms % 6e4) / 1e3);
      setDisplay(`${String(h).padStart(2,"0")}:${String(m).padStart(2,"0")}:${String(s).padStart(2,"0")}`);
      setUrgent(h < 4);
    }
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [deadline]);

  return (
    <span className={`${styles.countdown} ${overdue ? styles.overdue : urgent ? styles.urgent : styles.ok}`}>
      {display}
    </span>
  );
}

// ── PR card ───────────────────────────────────────────────────────────────────
function PRCard({ pr }) {
  const reviewerText = pr.review_events?.length
    ? pr.review_events.map(r => `${r.reviewer_login} (${r.state.toLowerCase()})`).join(", ")
    : "No reviews yet";

  return (
    <div className={`${styles.prCard} ${pr.overdue ? styles.prCardOverdue : ""}`}>
      <div className={styles.prMeta}>
        <span className={styles.prRepo}>{pr.owner}/{pr.repo}</span>
        <span className={styles.prNum}>#{pr.pr_number}</span>
      </div>
      <a href={pr.prUrl} target="_blank" rel="noopener" className={styles.prTitle}>
        {pr.title}
      </a>
      <div className={styles.prAuthor}>by {pr.author_login}</div>
      <div className={styles.prFooter}>
        <div className={styles.prReviewers}>
          {pr.vagueOnly
            ? <span className={styles.vagueTag}>⚠ vague review only</span>
            : pr.hasReview
            ? <span className={styles.reviewedTag}>✓ reviewed</span>
            : <span className={styles.pendingTag}>◌ awaiting review</span>
          }
          <span className={styles.reviewerList}>{reviewerText}</span>
        </div>
        <div className={styles.countdownWrap}>
          <span className={styles.countdownLabel}>deadline</span>
          <Countdown deadline={pr.review_deadline} overdue={pr.overdue} />
        </div>
      </div>
    </div>
  );
}

// ── Flag card ─────────────────────────────────────────────────────────────────
const FLAG_ICONS = {
  stalled_pr:          "⏱",
  vague_review:        "💬",
  design_no_response:  "🗺",
  stalled_issue:       "📋",
};

function FlagCard({ flag, teamId, onResolved }) {
  const [resolving, setResolving] = useState(false);

  async function resolve() {
    setResolving(true);
    await fetch("/api/resolve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ table: "flagged_items", id: flag.id, team_id: teamId }),
    });
    onResolved(flag.id);
  }

  return (
    <div className={styles.flagCard}>
      <span className={styles.flagIcon}>{FLAG_ICONS[flag.kind] || "⚑"}</span>
      <div className={styles.flagBody}>
        <a href={flag.ref_url} target="_blank" rel="noopener" className={styles.flagTitle}>
          {flag.title}
        </a>
        {flag.detail && <span className={styles.flagDetail}>{flag.detail}</span>}
        <span className={styles.flagMeta}>
          flagged by {flag.flagged_by} · {timeAgo(flag.flagged_at)}
        </span>
      </div>
      <button
        className={styles.resolveBtn}
        onClick={resolve}
        disabled={resolving}
        title="Mark resolved"
      >
        {resolving ? "…" : "✓"}
      </button>
    </div>
  );
}

// ── Discussion card ───────────────────────────────────────────────────────────
function DiscussionCard({ item, teamId, onResolved }) {
  const [resolving, setResolving] = useState(false);

  async function resolve() {
    setResolving(true);
    await fetch("/api/resolve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ table: "discussion_items", id: item.id, team_id: teamId }),
    });
    onResolved(item.id);
  }

  return (
    <div className={styles.discussionCard}>
      <div className={styles.discussionBody}>
        <span className={styles.discussionTitle}>{item.title}</span>
        {item.detail && <span className={styles.discussionDetail}>{item.detail}</span>}
        {item.ref_url && (
          <a href={item.ref_url} target="_blank" rel="noopener" className={styles.discussionLink}>
            View thread →
          </a>
        )}
        <span className={styles.discussionMeta}>
          added by {item.added_by} · {timeAgo(item.added_at)}
        </span>
      </div>
      <button
        className={styles.resolveBtn}
        onClick={resolve}
        disabled={resolving}
        title="Mark discussed"
      >
        {resolving ? "…" : "✓"}
      </button>
    </div>
  );
}

// ── Compliance gauge ──────────────────────────────────────────────────────────
function ComplianceGauge({ score }) {
  if (score === null) return <span className={styles.gaugeEmpty}>no data yet</span>;
  const color = score >= 80 ? "#34d399" : score >= 50 ? "#fbbf24" : "#f87171";
  return (
    <div className={styles.gauge}>
      <svg viewBox="0 0 100 54" className={styles.gaugeSvg}>
        <path d="M10,50 A40,40 0 0,1 90,50" fill="none" stroke="#1e293b" strokeWidth="10" strokeLinecap="round"/>
        <path
          d="M10,50 A40,40 0 0,1 90,50"
          fill="none"
          stroke={color}
          strokeWidth="10"
          strokeLinecap="round"
          strokeDasharray={`${score * 1.257} 999`}
        />
      </svg>
      <span className={styles.gaugeVal} style={{ color }}>{score}%</span>
      <span className={styles.gaugeLabel}>on-time reviews (14d)</span>
    </div>
  );
}

// ── Utility ───────────────────────────────────────────────────────────────────
function timeAgo(iso) {
  const ms = Date.now() - new Date(iso);
  const h  = Math.floor(ms / 36e5);
  if (h < 1) return `${Math.floor(ms / 6e4)}m ago`;
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

// ── Main page ─────────────────────────────────────────────────────────────────
export default function Dashboard() {
  const { data: session, status } = useSession();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [activeTeamId, setActiveTeamId] = useState(null);
  const channelRef = useRef(null);

  const teamId = activeTeamId || session?.teams?.[0]?.team_id;

  const fetchData = useCallback(async () => {
    if (!teamId) return;
    try {
      const res = await fetch(`/api/dashboard?team_id=${teamId}`);
      if (!res.ok) throw new Error(await res.text());
      setData(await res.json());
      setError(null);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [teamId]);

  // Initial load + polling every 60s
  useEffect(() => {
    if (status !== "authenticated" || !teamId) return;
    fetchData();
    const id = setInterval(fetchData, 60000);
    return () => clearInterval(id);
  }, [fetchData, status, teamId]);

  // Supabase realtime for instant updates
  useEffect(() => {
    if (!teamId) return;
    if (channelRef.current) supabase.removeChannel(channelRef.current);

    channelRef.current = supabase
      .channel(`team-${teamId}`)
      .on("postgres_changes", {
        event: "*",
        schema: "public",
        filter: `team_id=eq.${teamId}`,
      }, () => fetchData())
      .subscribe();

    return () => {
      if (channelRef.current) supabase.removeChannel(channelRef.current);
    };
  }, [teamId, fetchData]);

  function removeFlag(id) {
    setData(d => ({ ...d, flags: d.flags.filter(f => f.id !== id) }));
  }
  function removeDiscussion(id) {
    setData(d => ({ ...d, discussions: d.discussions.filter(f => f.id !== id) }));
  }

  // ── Auth gate ───────────────────────────────────────────────────────────────
  if (status === "loading") {
    return <div className={styles.loading}><span className={styles.spinner}/> loading</div>;
  }

  if (status === "unauthenticated") {
    return (
      <div className={styles.authGate}>
        <div className={styles.authCard}>
          <div className={styles.authIcon}>⚡</div>
          <h1 className={styles.authTitle}>meaningful-feedback</h1>
          <p className={styles.authSub}>team norm dashboard</p>
          <button className={styles.btnGithub} onClick={() => signIn("github")}>
            <svg viewBox="0 0 16 16" width="18" height="18" fill="currentColor">
              <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/>
            </svg>
            Sign in with GitHub
          </button>
        </div>
      </div>
    );
  }

  if (!session.teams?.length) {
    return (
      <div className={styles.authGate}>
        <div className={styles.authCard}>
          <div className={styles.authIcon}>🔍</div>
          <h1 className={styles.authTitle}>No team found</h1>
          <p className={styles.authSub}>
            Ask your team lead to create a team and add your GitHub org,
            or have the extension add you automatically.
          </p>
          <button className={styles.btnSecondary} onClick={() => signOut()}>Sign out</button>
        </div>
      </div>
    );
  }

  const teams = session.teams;
  const currentTeam = teams.find(t => t.team_id === teamId) || teams[0];
  const openPRs       = data?.prs?.filter(p => !p.hasReview) || [];
  const reviewedPRs   = data?.prs?.filter(p => p.hasReview)  || [];

  return (
    <>
      <Head>
        <title>meaningful-feedback · {currentTeam?.teams?.name || "dashboard"}</title>
        <link rel="preconnect" href="https://fonts.googleapis.com"/>
        <link href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;600;700&family=Syne:wght@400;600;700;800&display=swap" rel="stylesheet"/>
      </Head>

      <div className={styles.root}>
        {/* ── Sidebar ── */}
        <aside className={styles.sidebar}>
          <div className={styles.sidebarLogo}>
            <span className={styles.logoIcon}>⚡</span>
            <span className={styles.logoText}>mf</span>
          </div>

          <nav className={styles.sideNav}>
            {teams.map(t => (
              <button
                key={t.team_id}
                className={`${styles.teamBtn} ${t.team_id === teamId ? styles.teamBtnActive : ""}`}
                onClick={() => { setActiveTeamId(t.team_id); setLoading(true); }}
              >
                {t.teams?.name || t.team_id.slice(0,8)}
              </button>
            ))}
          </nav>

          <div className={styles.sidebarBottom}>
            <img src={session.avatarUrl} alt="" className={styles.avatar}/>
            <span className={styles.avatarLogin}>{session.githubLogin}</span>
            <button className={styles.signOutBtn} onClick={() => signOut()}>sign out</button>
          </div>
        </aside>

        {/* ── Main ── */}
        <main className={styles.main}>
          {/* Header */}
          <header className={styles.header}>
            <div>
              <h1 className={styles.teamName}>{currentTeam?.teams?.name}</h1>
              <span className={styles.headerSub}>
                {data ? `${data.members?.length || 0} members · updated ${timeAgo(data.generatedAt)}` : "loading…"}
              </span>
            </div>
            <ComplianceGauge score={data?.complianceScore ?? null}/>
          </header>

          {error && <div className={styles.errorBanner}>⚠ {error}</div>}

          {loading ? (
            <div className={styles.loading}><span className={styles.spinner}/> fetching team data…</div>
          ) : (
            <div className={styles.columns}>

              {/* ── Column 1: Open PRs + countdowns ── */}
              <section className={styles.column}>
                <div className={styles.colHeader}>
                  <h2 className={styles.colTitle}>Open PRs</h2>
                  <span className={styles.colCount}>{openPRs.length} awaiting</span>
                </div>
                <div className={styles.cardList}>
                  {openPRs.length === 0 && (
                    <div className={styles.empty}>✓ All open PRs have been reviewed</div>
                  )}
                  {openPRs.map(pr => <PRCard key={pr.id} pr={pr}/>)}
                  {reviewedPRs.length > 0 && (
                    <>
                      <div className={styles.divider}>reviewed</div>
                      {reviewedPRs.map(pr => <PRCard key={pr.id} pr={pr}/>)}
                    </>
                  )}
                </div>
              </section>

              {/* ── Column 2: Flagged items ── */}
              <section className={styles.column}>
                <div className={styles.colHeader}>
                  <h2 className={styles.colTitle}>Flagged</h2>
                  <span className={styles.colCount}>{data?.flags?.length || 0} open</span>
                </div>
                <div className={styles.cardList}>
                  {(data?.flags?.length === 0) && (
                    <div className={styles.empty}>No flags — norms are holding</div>
                  )}
                  {(data?.flags || []).map(f => (
                    <FlagCard key={f.id} flag={f} teamId={teamId} onResolved={removeFlag}/>
                  ))}
                </div>
              </section>

              {/* ── Column 3: To discuss ── */}
              <section className={styles.column}>
                <div className={styles.colHeader}>
                  <h2 className={styles.colTitle}>To Discuss</h2>
                  <span className={styles.colCount}>{data?.discussions?.length || 0} items</span>
                </div>
                <div className={styles.cardList}>
                  {(data?.discussions?.length === 0) && (
                    <div className={styles.empty}>Nothing queued for discussion</div>
                  )}
                  {(data?.discussions || []).map(d => (
                    <DiscussionCard key={d.id} item={d} teamId={teamId} onResolved={removeDiscussion}/>
                  ))}
                </div>
              </section>

            </div>
          )}
        </main>
      </div>
    </>
  );
}
