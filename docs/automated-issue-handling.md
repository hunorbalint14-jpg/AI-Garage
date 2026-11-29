# Automated issue handling (Dependabot + Sentry → Claude)

Every alert becomes a GitHub issue. Claude investigates it read-only and posts a
fix plan, then **waits for your approval**. Only when you add the `fix-approved`
label does Claude write code, and it delivers a PR for review. It never merges.

```
Dependabot security alert ─┐  alert-intake.yml (hourly)
Dependabot PR failing CI ──┤  creates issue + `auto-triage`
Sentry error (via API) ────┘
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
| `.github/workflows/alert-intake.yml` | Scheduled poller. One issue per vulnerable package (deduped by a hidden `intake-key` marker; new advisories update the table instead of opening a new issue). One issue per failing Dependabot PR. Closes its issues when the alerts clear or the PR closes. One issue per Sentry issue (unresolved, level error/fatal, seen within `SENTRY_LOOKBACK`) with the latest exception and in-app stack; a closed issue is reopened if Sentry sees the error again afterwards. Creates the labels on first run. |
| `.github/workflows/claude-triage.yml` | Runs on the `auto-triage` label. Read-only investigation. |
| `.github/workflows/claude-fix.yml` | Runs on `fix-approved`, **only when the repo owner adds it**. Implements the fix and opens a PR. |
| `.github/workflows/approve-command.yml` | A repo-owner comment starting with `/approve` on an `awaiting-approval` issue adds `fix-approved` (with the intake token, so it counts as the owner). Lets you approve from an email reply, Slack, or the phone. |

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

2. **Create `ALERTS_INTAKE_TOKEN`.** A fine-grained personal access token,
   **this repo only**. This link pre-fills name, 90-day expiry and permissions;
   you still pick *Only select repositories → AI-Garage*:

   <https://github.com/settings/personal-access-tokens/new?name=AI-Garage+alert+intake&description=alert-intake.yml%3A+Dependabot+alerts+and+failing+Dependabot+PRs+to+issues&target_name=hunorbalint14-jpg&expires_in=90&vulnerability_alerts=read&issues=write&pull_requests=read&actions=read&metadata=read>

   | Permission | Access | Used for |
   |---|---|---|
   | Dependabot alerts | Read | listing open alerts |
   | Issues | Read and write | opening/updating/closing intake issues, labels |
   | Pull requests | Read | listing open Dependabot PRs |
   | Actions | Read | CI run results for those PRs (fine-grained tokens have no Checks permission) |
   | Metadata | Read | required |

   Save it as a repo Actions secret named `ALERTS_INTAKE_TOKEN`. It's used only by
   the intake job; Claude never sees it. Set a calendar reminder for the expiry:
   when it lapses, intake fails loudly in Actions.

3. **Dependabot security updates** are on (verified Nov 2026). Note: Dependabot
   doesn't open a separate security PR while an open PR already bumps that
   package, so a grouped minor-and-patch PR that fails CI silently blocks every
   security fix in it. That's what the `dependabot-ci` intake issues catch.

4. **Sentry → GitHub issues (polled).** Sentry's own "Create GitHub issue"
   alert action needs its Business plan; org `ai-garage-dy` is on the free
   Developer plan, so the intake reads Sentry's API instead.
   - Create a Sentry **personal token**: Sentry → User settings → Personal
     Tokens (<https://ai-garage-dy.sentry.io/settings/account/api/auth-tokens/>)
     → *Create New Token*, scopes **`event:read`, `org:read`, `project:read`**
     only.
   - Save it as repo secret `SENTRY_AUTH_TOKEN`. Until it's set, the intake skips
     Sentry and logs a notice.
   - The org is in Sentry's **EU** region, so the API host is
     `https://de.sentry.io` (the default). Override with `SENTRY_API_BASE` if
     that changes.
   - `TRIAGE_ALLOWED_BOTS=sentry[bot]` only matters if you later upgrade and let
     Sentry create issues itself; polled issues are created by the intake token.

5. **Slack notifications.** In `#github-notifications`:
   `/github subscribe hunorbalint14-jpg/AI-Garage issues comments`
   so new alert issues and Claude's plans reach Slack.

6. **Optional repo variables** (Settings → Secrets and variables → Actions → Variables):

   | Variable | Default | Effect |
   |---|---|---|
   | `ALERT_MIN_SEVERITY` | `medium` | Ignore Dependabot alerts below this (`low`/`medium`/`high`/`critical`). |
   | `ALERT_MAX_NEW_ISSUES` | `5` | New issues per intake run. Caps the first run (and cost); the rest follow on later runs, highest severity first. |
   | `TRIAGE_ALLOWED_BOTS` | none | Sentry bot login, see step 4. |
   | `SENTRY_LOOKBACK` | `2h` | Pick up unresolved Sentry errors last seen within this window. Keep it above the hourly interval. |
   | `SENTRY_ORG` / `SENTRY_PROJECT` | `ai-garage-dy` / `ai-garage` | Which Sentry project to poll. |
   | `SENTRY_API_BASE` | `https://de.sentry.io` | Sentry region API host. |

7. **Test it.** Actions → *Alert intake* → *Run workflow*. To pull in older Sentry
   errors once, set *sentry_lookback* to e.g. `30d` on that manual run. Or open
   any issue and add `auto-triage`.

## Day-to-day

- An `awaiting-approval` issue has Claude's plan in its comment.
  - Agree → reply `/approve`, or add the `fix-approved` label.
  - Want changes → `/approve` followed by your instructions on the same comment
    (e.g. `/approve but only add the Sentry filter`). Your comment overrides the
    plan.
  - No action → close the issue.
- Where you can approve:

  | Where | How |
  |---|---|
  | Email | Reply to the GitHub notification with `/approve` as the **first line**. |
  | GitHub mobile app | Comment `/approve`, or Labels → `fix-approved`. |
  | Slack | Comment `/approve` on the issue if your GitHub Slack app setup allows commenting; otherwise use email or the app. |
  | Web | Either. |

  Only comments by the repo owner count. You get a 👍 reaction on the comment
  when it's accepted; if there's no plan waiting, or it's already approved, a
  short reply says so.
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

- Alerts arrive with up to ~1h delay (hourly poll). Each run makes a few cheap
  API calls; Claude only runs when an issue is opened.
- Sentry issues carry production error text (exception message, culprit). Sentry
  data collection is off for bodies/headers/users (`sentry.data-collection.ts`),
  but a message can still contain customer details, and it's posted into the
  (private) GitHub issue. Mentions are neutralised so titles can't ping users.
- Triage sees the issue plus the repo; it doesn't call the Sentry API itself.
  The intake includes the latest exception and the top 8 in-app frames.
- The intake doesn't close Sentry-sourced issues; merging the fix PR does
  (`Fixes #N`). Resolve the issue in Sentry too, or it reopens when the error
  recurs.
- `claude-fix.yml` relies on `npm run build` working with placeholder Supabase
  env, as CI's e2e job does.
