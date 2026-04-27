// pages/api/auth/[...nextauth].js
// GitHub OAuth via NextAuth. On sign-in, upserts the user into team_members
// for any team whose github_org matches the user's org memberships.

import NextAuth from "next-auth";
import GithubProvider from "next-auth/providers/github";
import { supabaseAdmin } from "../../../lib/supabase";

export const authOptions = {
  providers: [
    GithubProvider({
      clientId:     process.env.GITHUB_CLIENT_ID,
      clientSecret: process.env.GITHUB_CLIENT_SECRET,
      authorization: {
        params: { scope: "read:user user:email repo" },
      },
    }),
  ],

  callbacks: {
    async jwt({ token, account, profile }) {
      if (account) {
        token.accessToken  = account.access_token;
        token.githubLogin  = profile.login;
        token.avatarUrl    = profile.avatar_url;
      }
      return token;
    },

    async session({ session, token }) {
      session.accessToken = token.accessToken;
      session.githubLogin = token.githubLogin;
      session.avatarUrl   = token.avatarUrl;

      // Fetch user's team memberships from Supabase
      const { data: memberships } = await supabaseAdmin
        .from("team_members")
        .select("team_id, role, teams(id, name, stall_hours, repo_filter)")
        .eq("github_login", token.githubLogin);

      session.teams = memberships || [];
      return session;
    },

    async signIn({ profile, account }) {
      // Auto-join teams whose github_org the user belongs to
      // (org membership check via GitHub API)
      try {
        const orgsRes = await fetch("https://api.github.com/user/orgs", {
          headers: { Authorization: `Bearer ${account.access_token}` },
        });
        const orgs = orgsRes.ok ? await orgsRes.json() : [];
        const orgLogins = orgs.map(o => o.login);

        // Find teams with matching github_org
        const { data: matchingTeams } = await supabaseAdmin
          .from("teams")
          .select("id")
          .in("github_org", orgLogins.length ? orgLogins : ["__none__"]);

        // Get or create Supabase auth user by GitHub ID
        // We store the github_login as the identifier
        for (const team of matchingTeams || []) {
          await supabaseAdmin.from("team_members").upsert({
            team_id:      team.id,
            user_id:      profile.id.toString(), // use GitHub ID as placeholder
            github_login: profile.login,
            avatar_url:   profile.avatar_url,
          }, { onConflict: "team_id,github_login" });
        }
      } catch (e) {
        console.error("signIn auto-join error:", e);
      }
      return true;
    },
  },

  pages: {
    signIn: "/auth/signin",
    error:  "/auth/error",
  },

  secret: process.env.NEXTAUTH_SECRET,
};

export default NextAuth(authOptions);
