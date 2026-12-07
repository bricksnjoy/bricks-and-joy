# Working on Bricks & Joy

## Shipping every change (standing instruction from the owner)

Every change goes live without asking:

1. Commit on the working branch and push it.
2. Merge into `main` and push `main`
   (`git fetch origin main && git merge --no-edit FETCH_HEAD && git push origin HEAD:main`).
3. Start the Deploy workflow — it only runs when dispatched:
   `gh api -X POST repos/bricksnjoy/bricks-and-joy/actions/workflows/deploy.yml/dispatches -f ref=main -f 'inputs[confirm]=deploy'`
4. Watch the run until it completes and tell the owner whether it went live.

Run `CI=true npm run build` before merging; don't merge a failing build.
The deploy applies `db/schema.sql` itself, so schema changes need no extra step.
