# AGENTS

- Creator cash overview and earnings history share a session-guarded, creator-keyed read hook; display service balances unchanged and hide values during reads or failures to prevent stale-account disclosure.

- Generation button costs are presentation-only and use the screen's existing effective estimate; shared UI preflight routes insufficient balances to Credits without changing server accounting.

- Recipe-driven templates (e.g. Hat Brand Film) keep pure planning in _shared/<recipe>-*.ts with node tests under tests/<recipe>/; the executor only calls them when a template opts in, so legacy templates stay untouched.
- Production graph backend is the one in supabase/config.toml (deployed by GitHub Actions); the workspace SQL backend lacks graph tables, so never seed or verify graph templates through workspace SQL — use the admin seed function on production. Why: the two backends diverged.
- First-run guidance is presentation-only: reuse loaded history and input state, guarded localStorage dismissal, and existing entry points; never submit generation or add onboarding queries. Why: onboarding must not alter execution or access.
- Creator template cards use the existing own-portfolio as an allowlist for existing analytics, with account-bound snapshots and no earnings calculations; this prevents cross-account display and fabricated money totals.
- Community leaderboard (src/lib/community/leaderboard.ts) ranks only public catalog fields and shows no usage numbers; roadmap votes live in `roadmap_votes` with own-row RLS and counts via the `roadmap_vote_counts()` definer function. Why: no public usage count exists and voter identities must stay private.
- Catalog discovery badges are derived in a pure frontend helper from returned catalog fields only; never infer popularity from tags or shelf placement, so discovery cannot fabricate trends or affect sorting/execution.
