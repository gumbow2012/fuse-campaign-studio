# Store Level — the push

Three commits are sitting on your local `main`, unpushed:

```
eb7c9026  the brain and the graph
ae4cd1c5  the player sheet lock and the frame gate
9ed8a8b2  the executor, webhook and run-start wiring
```

## Do this first — one line I cannot push myself

My token has no `workflow` scope, so `.github/workflows/**` edits have to be yours.

In `.github/workflows/deploy-brand-drop.yml`, on the `supabase functions deploy`
line, add **`retry-failed-run`** to the list of functions.

Why it matters: `retry-failed-run` imports `_shared/executor.ts`, so after this
push its deployed copy is stale. A stale executor has no Store Level knowledge
at all — it would skip the frame gate and submit clips for frames that never
passed their check. That is the exact stale-bundle class that cost paid runs on
Hat Brand Film. Eleven of the twelve affected functions are already on the list;
this is the twelfth.

## Then push

```bash
cd ~/Downloads/fuse-campaign-studio && git push origin main
```

## What that triggers, and what it does not

`deploy-brand-drop.yml` fires and redeploys its fixed list of 20 functions with
`--use-api`, which reapplies `verify_jwt` from `supabase/config.toml`.

Checked before writing this, not assumed:

| Worry | Finding |
|---|---|
| Does it break the paste-a-link feature shipped today? | No. `brand-import` is not on the deploy list. |
| Do the undeclared functions get locked? | No. `admin-template-audits`, `recover-campaign-outputs` and `run-results` already answer `UNAUTHORIZED_NO_AUTH_HEADER`; the config default keeps them exactly as they are. |
| Does `fal-webhook` get locked, killing every generation? | No. Its 401 is its own signature check, not the gateway. It is declared `verify_jwt = false` and stays open. |
| Does anything run a stale bundle? | Only `retry-failed-run`, which is why the workflow edit above comes first. |

Vercel will also build the frontend. No frontend files changed in these three
commits, so that build is a no-op.

## What is still NOT live after this push

The template is dormant on purpose. Nothing is reachable by a customer until:

1. the locked player sheet is uploaded to `fuse-assets` and its asset id passed
   to `buildStoreLevelGraph(characterAssetId, logoAssetId)`
2. a seed function inserts the template, version, 33 nodes and their edges
3. the version is flipped `is_active = true` and `review_status = Approved`

Steps 2 and 3 are deliberately not written yet. Step 3 is yours, after you have
watched one real run.

## The first real run will cost money

~100-120 credits: 20 stills on nano banana pro, 10 clips on Kling 3.0 Pro.
I will not start one without you naming a figure.
