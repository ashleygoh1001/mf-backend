// pages/api/resolve.js
// Mark a flagged item or discussion item as resolved.

import { getServerSession } from "next-auth/next";
import { authOptions } from "./auth/[...nextauth]";
import { supabaseAdmin } from "../../lib/supabase";

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();

  const session = await getServerSession(req, res, authOptions);
  if (!session) return res.status(401).json({ error: "Not signed in" });

  const { table, id, team_id } = req.body;
  if (!table || !id || !team_id) return res.status(400).json({ error: "Missing fields" });
  if (!["flagged_items", "discussion_items"].includes(table))
    return res.status(400).json({ error: "Invalid table" });

  // Verify team membership
  const isMember = session.teams?.some(t => t.team_id === team_id);
  if (!isMember) return res.status(403).json({ error: "Not a team member" });

  const { error } = await supabaseAdmin
    .from(table)
    .update({
      resolved:    true,
      resolved_at: new Date().toISOString(),
      resolved_by: session.githubLogin,
    })
    .eq("id", id)
    .eq("team_id", team_id);

  if (error) return res.status(500).json({ error: error.message });
  return res.status(200).json({ ok: true });
}
