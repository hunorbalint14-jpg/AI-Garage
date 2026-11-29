# Automated issue handling (Dependabot + Sentry → Claude)

Every alert becomes a GitHub issue. Claude investigates it read-only and posts a
fix plan, then **waits for your approval**. Only when you add the `fix-approved`
label does Claude write code, and it delivers a PR for review. It never merges.

```
Dependabot security alert ─┐  alert-intake.yml (every 6h)
Dependabot PR failing CI ──┤  creates issue + `auto-triage`
Sentry alert ──────────────┘  Sentry alert rule creates issue + `auto-triage`
                                    │
                                    ▼
          claude-triage.yml: read-only investigation, posts
          Summary / Exposure / Root cause / Proposed fix / Risk
          → label flips to `awaiting-approval` → Slack ping
                                    │
                 you add `fix-approved` (comment first to change the plan)
                                    ▼
          claude-fix.yml: branch off main, implement, run typecheck + lint
          + tests + build, open PR "Fixes #N" → CI → your review → you merge
```

## Files

| File | Role |
|---|---|
| `.github/workflows/alert-intake.yml` | Scheduled poller. One issue per vulnerable package (deduped by a hidden `intake-key` marker; new advisories update the table instead of opening a new issue). One issue per failing Dependabot PR. Closes its issues when the alerts clear or the PR closes. Creates the labels on first run. |
| `.github/workflows/claude-triage.yml` | Runs on the `auto-triage` label. Read-only investigation. |
| `.github/workflows/claude-fix.yml` | Runs on `fix-approved`, **only when the repo owner adds it**. Implements the fix and opens a PR. |

## Labels

| Label | Meaning |
|---|---|
| `auto-triage` | Claude should investigate. Add it by hand to any issue to get a triage. |
| `awaiting-approval` | Plan posted; your move. |
| `fix-approved` | You approved; Claude implements. |
| `dependabot-alert` / `dependabot-ci` / `sentry` | Source. |

## One-time setup

1. **Install the Claude GitHub app and add a Claude credential.** In a terminal,
   run `claude` in this repo and type `/install-github-app`. It installs the app
   and saves a secret. Use **one** of:
   - `CLAUDE_CODE_OAUTH_TOKEN`: from `claude setup-token`; runs bill to your
     Claude subscription.
   - `ANTHROPIC_API_KEY`: an API key; runs bill to API usage.

   The app is required, not optional: `claude-fix.yml` pushes and opens the PR
   with the app's token so CI runs on it.

2. **Create `ALERTS_INTAKE_TOKEN`.** A fine-grained personal access token
   (GitHub → Settings → Developer settings → Fine-grained tokens), **this repo
   only**, with permissions:
   - Dependabot alerts: Read
   - Issues: Read and write
   - Pull requests: Read
   - Checks: Read (listed under "Commit statuses"/"Checks" depending on UI)
   - Metadata: Read (automatic)

   Save it as a repo Actions secret named `ALERTS_INTAKE_TOKEN`. It's used only by
   the intake job; Claude never sees it. Set an expiry and a calendar reminder.

3. **Turn on Dependabot security updates.** Repo Settings → Code security →
   *Dependabot security updates* → Enable. `.github/dependabot.yml` assumes it's
   on, but ~100 alerts built up without security PRs (Nov 2026).

4. **Sentry → GitHub issues.**
   - Sentry → Settings → Integrations → GitHub → install on this repo.
   - For each alert rule that matters (Alerts → edit rule → *Then perform these
     actions*): add **Create a new GitHub issue**, repo `AI-Garage`, labels
     `sentry, auto-triage`.
   - Find the login of the Sentry app's bot (open one Sentry-created issue; the
     author is shown as `something[bot]`) and set repo variable
     `TRIAGE_ALLOWED_BOTS` to it. Until it's set, triage won't start on Sentry
     issues; add `auto-triage` by hand to run it.

5. **Slack notifications.** In `#github-notifications`:
   `/github subscribe hunorbalint14-jpg/AI-Garage issues comments`
   so new alert issues and Claude's plans reach Slack.

6. **Optional repo variables** (Settings → Secrets and variables → Actions → Variables):

   | Variable | Default | Effect |
   |---|---|---|
   | `ALERT_MIN_SEVERITY` | `medium` | Ignore Dependabot alerts below this (`low`/`medium`/`high`/`critical`). |
   | `ALERT_MAX_NEW_ISSUES` | `5` | New issues per intake run. Caps the first run (and cost); the rest follow on later runs, highest severity first. |
   | `TRIAGE_ALLOWED_BOTS` | none | Sentry bot login, see step 4. |

7. **Test it.** Actions → *Alert intake* → *Run workflow*. Or open any issue and
   add `auto-triage`.

## Day-to-day

- An `awaiting-approval` issue has Claude's plan in its comment.
  - Agree → add `fix-approved`.
  - Want changes → comment with your instructions, then add `fix-approved`. Your
    comment overrides the plan.
  - No action → close the issue.
- Re-run triage: remove and re-add `auto-triage`.
- The fix PR links the issue with `Fixes #N`, so merging closes it.

## Safety model

- **Untrusted input.** Sentry errors and advisory text can carry text written by
  outsiders (prompt injection). Both prompts tell Claude to treat it as data.
  More importantly, permissions are enforced by GitHub rather than by the prompt:
  - **Triage** gets the job-scoped `GITHUB_TOKEN` with `contents: read`, a strict
    tool list, and `--permission-mode default` (anything unlisted is denied).
    Worst case, an injected issue yields a misleading comment.
  - **Fix** runs only when `sender == repository_owner` adds the label, so only
    you can start a run that writes code. Its output is a PR that still needs CI
    and your review.
- **Comment trust.** The fix prompt follows only the owner's comments.
- **No migrations, env, or infra changes** from the fix job. Claude stops and
  explains instead.
- **Costs.** Each triage is one Sonnet session; each fix is one Opus session.
  Keep `ALERT_MAX_NEW_ISSUES` small, and raise `ALERT_MIN_SEVERITY` if
  low-impact advisories get noisy.

## Known limits

- Dependabot alerts arrive with up to ~6h delay (poll interval). Lower the cron
  in `alert-intake.yml` if needed.
- Triage sees what's in the issue plus the repo. It doesn't call the Sentry API;
  if Sentry issues need event payloads, add a `SENTRY_AUTH_TOKEN` and allow a
  read-only `curl` to `sentry.io/api/0/` in the triage tool list.
- `claude-fix.yml` relies on `npm run build` working with placeholder Supabase
  env, as CI's e2e job does.
