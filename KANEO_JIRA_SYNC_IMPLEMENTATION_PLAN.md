# Kaneo Jira Sync v1: Technical Design and Phase Checklists

**Status:** Draft for engineering review. Phase 0 requires live Jira verification of OAuth webhooks, board scope, and bulk create before implementation.

## 1. Goals and non-goals

**Goals**

- Jira Cloud Connect and Sync uses OAuth 2.0 (3LO). Configure a connection in Workspace Integration Settings, then pair an existing Kaneo project board with one Jira board in Project Settings → Integrations.
- Bootstrap imports all eligible existing issues on the selected Jira board and bulk-creates Jira issues for existing unlinked Kaneo tasks. Then the pair stays in two-way sync.
- Two-way task create. Two-way sync of title, description, priority, assignee, labels, due date. Jira wins observed same-field conflicts.
- Jira controls status. Kaneo moves request a Jira transition and show the real result.
- Two-way comment create. Jira-authored comments are read-only in Kaneo.
- Deletes never hard-delete the counterpart. Tombstones prevent resurrection.
- Works on hosted and self-hosted Kaneo with a public HTTPS endpoint. PostgreSQL is the only required coordination service.
- One active issue-sync provider (Jira, GitHub, GitLab, Gitea) per Kaneo project.

**Non-goals for v1**

- Hierarchy, arbitrary issue links, attachments, JSM, sprints, releases, worklogs, custom-field mapping.
- Scheduled polling for Jira changes, LAN-only sync, and changes to the Data Center importer.

## 2. Design principles

1. **Postgres only.** One job table is both queue and outbox. Stateless workers claim with `FOR UPDATE SKIP LOCKED`. Scale by adding API replicas.
2. **Webhooks are hints.** The worker reads current Jira state after an authenticated event. Duplicate and reordered deliveries are safe. A permanently missed event can leave a board stale until an administrator runs a repair.
3. **Transactional outbox.** The Kaneo change and its Jira job commit together or not at all.
4. **One merge rule.** Three-way merge against the last-synced snapshot. Kaneo-only change pushes, Jira-only change pulls, both changed means Jira wins.
5. **Never auto-repeat an ambiguous create.** Duplicate issues in a customer Jira are costly.
6. **Fail closed on visibility.** If safety cannot be proven, hide.
7. **No DB transaction or row lock held during Jira HTTP.**

## 3. Architecture

```
Jira Cloud --webhook--> /api/jira/webhooks/:binding --> jira_job (insert, dedupe)
Kaneo domain fn (task/comment write) --same tx--> jira_job (outbox)
Scheduler (webhook renewal and local visibility expiry) --> jira_job

Worker pool (in API process, N replicas)
  claim job -> generation check -> fetch Jira -> visibility check
  -> merge -> write Kaneo (short tx) / write Jira (no tx)
  -> re-fetch -> settle snapshot (fenced tx) -> publishEvent() after commit
```

- Realtime and activity stay on the existing `publishEvent()` path after commit. Redis stays optional.
- Worker runs inside the API process. A single instance without Redis must work.

## 4. Data model

Use Kaneo native ID types and migration conventions. Generate with `pnpm --filter @kaneo/api db:generate`.

```sql
-- Workspace OAuth connection and connected Atlassian account
create table jira_connection (
  id text primary key,
  workspace_id text not null,
  cloud_id text not null,
  site_url text not null,
  connected_account_id text not null,
  credentials_enc bytea not null,        -- access+refresh, encrypted
  token_expires_at timestamptz,
  cred_generation int not null default 0, -- fence for refresh-token rotation
  state text not null default 'active',   -- active | reauth_required | paused
  unique (workspace_id, cloud_id)
);

create table jira_project_sync (
  id text primary key,
  workspace_id text not null,
  connection_id text not null references jira_connection(id),
  cloud_id text not null,
  kaneo_project_id text not null,
  jira_board_id text not null,
  jira_project_id text not null,          -- destination for outbound creates
  issue_type_id text not null,
  field_mapping jsonb not null,
  status_mapping jsonb not null,
  generation int not null default 1,      -- bump on disable/reconfigure/reauth
  state text not null default 'bootstrapping', -- bootstrapping | active | paused | disconnected
  bootstrap_checkpoint jsonb,
  webhook_id text, webhook_expires_at timestamptz,
  webhook_generation int not null default 1, -- rotate callback binding on replacement
  approved_by text, approved_at timestamptz,   -- audience confirmation
  visibility_gate text not null default 'quarantined'  -- open | quarantined
);
create unique index jira_project_sync_kaneo_board
  on jira_project_sync (kaneo_project_id) where state <> 'disconnected';
create unique index jira_project_sync_jira_board
  on jira_project_sync (cloud_id, jira_board_id) where state <> 'disconnected';

create table jira_issue_link (
  id text primary key,
  project_sync_id text not null references jira_project_sync(id),
  task_id text not null,
  jira_issue_id text not null,            -- immutable; keys are display only
  snapshot jsonb not null,                -- last settled canonical state
  revision bigint not null default 0,     -- bumped on local intent
  settled_revision bigint not null default 0,
  tombstoned_at timestamptz,
  visibility text not null default 'ok',  -- ok | hidden | unknown
  verified_at timestamptz,
  unique (project_sync_id, task_id),
  unique (project_sync_id, jira_issue_id)
);

create table jira_comment_link (
  id text primary key,
  issue_link_id text not null references jira_issue_link(id),
  comment_id text not null,               -- Kaneo comment backing row
  jira_comment_id text,
  origin text not null,                   -- jira | kaneo
  tombstoned_at timestamptz,
  visibility text not null default 'ok',
  unique (issue_link_id, comment_id),
  unique (issue_link_id, jira_comment_id)
);

create table jira_job (
  id text primary key,
  type text not null,                     -- see section 6
  aggregate_key text not null,            -- canonical task or issue work key, or project-sync key
  project_sync_id text not null,
  generation int not null,
  payload jsonb not null default '{}',    -- ids and revisions only, no content where avoidable
  dedupe_key text unique,
  run_at timestamptz not null default now(),
  attempts int not null default 0,
  state text not null default 'pending',  -- pending | running | done | failed | needs_review
  claimed_by text, claim_expires timestamptz, fence bigint not null default 0,
  op_state text,                          -- prepared | in_flight | confirmed | failed | outcome_unknown
  correlation_id text,                    -- for creates
  last_error_code text
);
create index on jira_job (state, run_at);
create unique index jira_job_one_running_per_aggregate
  on jira_job (aggregate_key) where state = 'running';

-- Provider exclusivity across ALL providers
create table project_issue_provider (
  project_id text primary key,
  provider text not null                  -- jira | github | gitlab | gitea
);
```

**Rules**

- Every provider activation path inserts into `project_issue_provider`. Jira reserves ownership before bootstrap sends anything to Jira. A duplicate insert fails. Central dispatcher and Jira worker also check ownership. Disconnect releases provider ownership in the same transaction as the pairing reservation.
- Enforce the board pairing in both directions across the Kaneo instance. Jira board IDs are site-scoped and stable across renames. Bind the mapping's workspace and cloud ID to its connection and the Kaneo project's workspace with database constraints. A paused pair retains its reservation. Disconnect releases the reservation and retains history. Reconnecting the same pair checks for intervening mappings and reuses its links. Report a pairing conflict without revealing another workspace or project.
- Jira board scope governs eligibility. A board may span projects. Validate webhook coverage and permissions for the full board scope, including the configured outbound project's create fields and issue type. Reject a scope when coverage cannot be verified. Serialize link assignment by site and immutable Jira issue ID and send overlaps between board pairings to review before a second mapping can write to the same issue.
- Before migration, inventory projects with more than one provider. Resolve manually. Never silently disable an incumbent.
- Tombstones and `jira_issue_id` survive local row deletion. Do not cascade-delete link rows.
- The worker prunes completed issue and comment refresh receipts and routine verification, field update, and transition jobs after 30 days. Cleanup works in bounded PostgreSQL batches. Links, unresolved operations, and create and lifecycle evidence are retained.

## 5. Job claim (concurrency)

One activity per claim. Each claim transaction takes at most one job. The partial unique index enforces one running job per work key across replicas. Comment, transition, push, and refresh jobs for an identified Jira issue share its site-and-issue key. A pending outbound create uses its Kaneo task ID. Hold matching Jira events until the outbound operation is resolved, then route them using the Jira issue key. Unrelated issues run in parallel.

```sql
with next as (
  select j.id from jira_job j
  where j.state = 'pending' and j.run_at <= now()
    and not exists (
      select 1 from jira_job r
      where r.aggregate_key = j.aggregate_key
        and r.state = 'running')
  order by j.run_at
  limit 1
  for update skip locked)
update jira_job set state='running', claimed_by=$1, attempts=attempts+1,
  claim_expires=now()+interval '60 seconds', fence=fence+1
from next where jira_job.id = next.id
returning *;
```

- Roll back on a running-key unique conflict and claim again with jitter. Reclaim expired jobs in a separate transaction before a new claim can take the key.
- The claim also checks pairing state, provider ownership, and unresolved write barriers. Bootstrap batches share the pairing key. While bootstrapping, claim matching batches and webhook maintenance only. Buffer issue and comment work until activation. Local visibility expiry remains eligible in any state.
- Verify the active claim, fence, and mapping generation in the same transaction as every worker-side state change. An expired claim can no longer settle results. Use bounded HTTP timeouts and renew the lease during long work. Fencing protects Kaneo commits and cannot recall a Jira request already sent.
- Recover expired read-only or unstarted work as pending. An expired in-flight mutation moves to outcome review and blocks competing writes for the affected issue or batch members until resolved (section 8).
- Throttling: on 429 set `run_at` from `Retry-After`, otherwise exponential backoff with jitter. One global pool; add per-tenant caps only if the spike shows need.
- Check `jira_job.generation = jira_project_sync.generation` at claim and again before every outbound request. Mismatch means drop.

## 6. Job types

| Type | Trigger | Action |
| --- | --- | --- |
| `refresh_issue` | webhook or explicit repair | Fetch, visibility check, merge, settle |
| `refresh_comment` | comment webhook, parent refresh | Fetch, visibility check, upsert or tombstone |
| `push_issue` | Kaneo edit (outbox) | Merge and write changed fields to Jira |
| `create_issue` | Kaneo task created in mapped project | Create with correlation property |
| `transition_issue` | Kaneo card move | Find transition, apply, read back |
| `push_comment` | Kaneo comment created | Create in Jira with correlation |
| `bootstrap_batch` | bootstrap | Import one board page or bulk-create one batch of Kaneo tasks |
| `repair_board` | explicit admin request | Reconcile selected board and existing links |
| `expire_visibility` | local verification deadline | Hide stale content and invalidate caches without Jira HTTP |
| `renew_webhook` | scheduler | Extend registration, verify |

## 7. Merge algorithm

For each mapped field, compare **Kaneo current**, **Jira current**, **snapshot**:

| Kaneo vs snapshot | Jira vs snapshot | Result |
| --- | --- | --- |
| same | same | nothing |
| changed | same | push to Jira |
| same | changed | pull to Kaneo |
| changed | changed | Jira wins, Kaneo value overwritten |

**Normalize before comparing:** compare by stable IDs (assignee account ID, priority ID), sorted label sets, date-only values, canonical rich text. Distinguish absent or inaccessible field from an explicit clear.

**Rules**

- Sync the Jira `kaneo-` label namespace with Kaneo task labels. For example, Kaneo `release` pairs with Jira `kaneo-release`. Names can use ASCII letters, digits, hyphens and underscores, up to 249 characters. Other Kaneo labels stay local, and other Jira labels stay in Jira. Use per-label add and remove operations for that namespace. An older link without a recorded label baseline imports matching Jira labels before it becomes eligible for automatic removals.
- ADF conversion keeps supported blocks, renders unknown nodes safely, and never creates unauthorized mentions, media fetches or notifications.
- Capture pending field revisions before any external read or write.
- After a Jira write, re-fetch. In a fenced transaction, apply the readback and settle only fields whose revision still matches. A newer local edit stays queued.
- Predecessor writes advance that field baseline so the echo of edit A is not read as a Jira conflict against edit B.
- **Known limit:** Jira has no field-level compare-and-swap. A Jira edit between our final read and write can be overwritten. Behavior is Jira-authoritative eventual convergence. Document this.

**Echo prevention:** Jira-originated writes carry `origin = jira`. They publish normal Kaneo events and skip outbox creation.

## 8. Ambiguous external writes

Operation lifecycle: `prepared` then `in_flight` (committed before sending) then `confirmed` or `failed`. Timeout, ambiguous 5xx or abandoned `in_flight` becomes `outcome_unknown`.

- Jobs for an object with `outcome_unknown` are blocked until resolved.
- **Create correlation:** send an entity property with integration ID, operation ID, opaque correlation ID and an HMAC bound to operation type, tenant and project or parent issue. Treat it as a public, editable hint.
- **Recovery:** use the creation webhook, or a bounded search by project, creator and time window, then inspect the property. Verify HMAC, scope, creator and creation time against the pending operation. Reject expired or already-claimed markers. Enforce uniqueness in Postgres.
- Never attach a task based on a Jira-supplied Kaneo ID alone.
- Absence from search leaves the outcome unknown. Without positive evidence, state stays `needs_review`.
- Each [bulk-create](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/#api-rest-api-3-issue-bulk-post) entry has its own durable operation record and correlation property. Store the per-task records with the batch job, including each attempt ID, outcome, and confirmed Jira ID. Persist request membership and mark each entry in flight before sending. Record confirmed successes and explicit per-item failures independently. Correlate successes by verified property if the response cannot reliably identify the request entry. Reconcile unknown entries individually after a timeout, crash, or partial response. Never resend the batch. Retry only entries with a definitive retryable rejection or an audited manual decision.
- Admin options v1: confirm a candidate, or authorize one more attempt after seeing the duplicate warning. Audit it and keep earlier attempt IDs to detect late success.
- Ambiguous updates, transitions and comment deletes: reconcile against current Jira state before any further write.

## 9. Key flows

### Webhook receive

1. Verify the [Jira bearer JWT](https://developer.atlassian.com/cloud/jira/platform/webhooks/#webhooks-authentication-for-oauth-2-0-apps) with the OAuth app client secret and validate supported claims. Use a separate server-managed `JIRA_WEBHOOK_SECRET` to generate an opaque callback binding for the tenant, mapping, and registration generation. Verify content type and body size. Validate registration IDs where Jira supplies them. Keep both secrets and the callback binding out of logs.
2. Insert a receipt or job with a dedupe key made from the internal mapping ID, registration generation, and webhook identifier. Use `on conflict do nothing`. If no identifier is available, a fingerprint can reduce duplicate work. Workers stay idempotent.
3. Return 200. On persistence failure return 5xx. No raw payload retention.
4. Route only via canonical tenant-scoped lookup. A valid event for one registration must never reach another connection or an unmapped project.

### Bootstrap (existing Kaneo board)

1. OAuth, then pick the verified site, Jira board, destination project and issue type. Validate create and edit metadata, required fields, status and priority IDs, and board scope.
2. Preview eligible Jira issues and the Kaneo tasks that will be sent to Jira. An administrator confirms both audiences (section 10). Reuse existing links and verified legacy Jira issue IDs where available. On older imports that lack verifiable IDs, require explicit confirmation of a match or confirmation that the task should become a new issue. Titles and task numbers alone cannot identify an existing issue safely.
3. Register the webhook before enumeration. Verify delivery and durably buffer events for the pairing during bootstrap. Establish a checkpoint and record the pre-existing unlinked Kaneo task IDs before importing any Jira rows.
4. Enumerate the selected Jira board in checkpointed pages. Import all eligible issues with their immutable IDs. Commit each imported task, link, and snapshot together. An already-linked Jira issue updates its existing Kaneo task.
5. Export the remaining pre-existing unlinked Kaneo tasks with `POST /rest/api/3/issue/bulk`, up to 50 issues per request, with per-entry tracking (section 8). Use a single bootstrap activity at a time for the pair. Normal workers for that pair wait behind the bootstrap barrier while webhook receipts and local intents accumulate. Read back each created issue, verify board membership, and link it to its original task before processing its create event. An issue that lands outside the board goes to review with its known Jira ID and must never be recreated on retry.
6. Reconcile buffered events through a durable receipt watermark and do one bounded catch-up scan from the bootstrap checkpoint. Leave receipts arriving after the watermark queued for the active worker. Activate after eligible tasks are linked or visibly flagged for review. Preserve newer local intents on activation, and keep unresolved operations blocked. Bootstrap bulk creates are the only outbound creates allowed before activation.

### Status

- Jira status ID maps to Kaneo column ID. Unmapped Jira status keeps the last valid column.
- Kaneo move queues `transition_issue`. If Jira is already at target, settle. If Jira moved independently since baseline, accept Jira. Otherwise require exactly one available transition (or configured choice); else `needs_review`.
- Always read back the real status. Never write status as an ordinary field. Board ordering stays local.

### Comments

- Subscribe to created, updated, deleted independently.
- Jira-authored comments are read-only, enforced in server routes (comment and activity routes, all clients).
- Kaneo-originated comments are labeled as posted through the connected Jira account. Do not impersonate the author.

### Deletes

- Verified deletion event or equally strong evidence only. Set `tombstoned_at`. Never recreate or resurrect on a delayed event. Never hard-delete the counterpart.
- Single and bulk Kaneo task deletion tombstone the retained Jira link in the same transaction. After commit, an ID-only visibility event removes the deleted task from project caches. Jira-linked tasks stay in the paired Kaneo project.

### Webhook-only change delivery

- Incoming events trigger direct Jira reads to evaluate current content, access, and board membership. Proven scope exit pauses writes and retains the link. Ambiguous 403 or 404 hides the content. Search results alone cannot prove deletion.
- Use a supported broader webhook scope if a board filter can suppress issue exit, status changes, or deletions. Route through the selected board and linked issue IDs before applying changes. Treat uncovered board or permission changes as a Phase 0 finding.
- An explicit administrator repair after an outage or suspected gap can trigger a bounded board rescan and link revalidation. The health panel shows when delivery is known to be degraded and when the last event or repair was observed. Silence alone cannot distinguish a quiet board from lost events. No recurring discovery, revalidation, or repair requests to Jira.

### Webhook renewal

- Track webhook ID and expiry. Renew before documented expiry, verify persisted state, and surface degraded health. Renewal is webhook maintenance. Respect per-app, per-user, per-tenant registration limits.

## 10. Authorization and visibility

**Audience confirmation** (required before bootstrap publishes anything):

> Connecting these boards shares eligible Jira content with members of the selected Kaneo project and sends eligible Kaneo tasks to the configured Jira project. The administrator must confirm that both audiences are authorized to receive the content.

Revalidate approval if either board, the outbound destination, or the effective board scope changes.

**Single choke point:** `isVisible(link)` gates every read and publish path: task detail, boards, lists, search, exports, activity, notifications, webhooks, WebSocket, mobile, MCP, typed client.

- Exclude issues with any security level. Treat unevaluable security metadata as unknown (hidden). Suppress restricted comments and comments whose visibility cannot be established.
- On revocation or doubt: atomically block outbound writes, set hidden, emit ID-only cache invalidation. Keep mappings, audit history and Kaneo-owned data.
- Restore only after explicit successful revalidation of exact content and audience.
- Project-wide policy or credential loss sets `visibility_gate = quarantined`.
- **Maximum verification age:** hide content when its last verified access exceeds the Phase 0 deadline. Invalidate cached views at expiry using local state. A webhook, explicit repair, or an authorized on-demand access check can re-verify it. An access check requested by a user verifies access before exposing stored data. It does not run on a timer or refresh the board's issue inventory.
- Phase 0 must establish which revocations and board changes are observable by webhook, which checks can prove continued visibility, and how long stale content can remain visible. Quiet boards can become hidden at the deadline and require a user action to verify access again. Disable unsupported scopes if these signals cannot meet the privacy guarantee.
- Content already delivered outside Kaneo cannot be recalled. Document it.
- If the privacy guarantee cannot be met with verified signals, keep the scope disabled.

**Credentials:** encrypt with Kaneo secret management and support key rotation. Build Jira requests only against the configured Atlassian API origin with the discovered cloud ID. Never send credentials to a webhook- or user-supplied URL. Bound request size and timeouts. Logs contain no content or tokens. Rotating `JIRA_WEBHOOK_SECRET` replaces callback bindings and registrations.

## 11. API and UI

- Hono `createRoute`, Zod, existing workspace permission patterns. Run `pnpm openapi:check:fix` after route changes.
- Workspace admins configure OAuth and authorize the Atlassian account in Workspace Integration Settings. Any user-entered OAuth client secret is write-only. The app obtains the site and connected identity through OAuth.
- Project Settings → Integrations offers verified site and Jira board selection, destination project and issue type, mapping, audience approval, two-way bootstrap preview and progress, pause and disconnect, repair, and health.
- Task UI: Jira key and link, sync state, actual status, safe action hints. Static i18n keys from `i18n/en-US.json`.
- Health panel: webhook expiry and last observed delivery, bootstrap progress and per-task failures, oldest pending job, last repair, expired visibility, and `needs_review` items.
- Disconnect: stop work, bump generation, remove webhook where possible, retain mapping history.

---

## 12. Phase checklists

### Phase 0: OAuth, webhooks, board scope, and bulk-create feasibility (hard gate)

Run against a scratch Jira tenant with synthetic data. Use the intended release topology: app distribution model, account relationship, callback host, proxy or tunnel. Do not write to the Kaneo DB. Do not store credentials or private payloads.

The [local OAuth probe](scripts/probe-jira-oauth.mjs) exercises consent, accessible resources, board lookup, refresh rotation, and a board issue read. Register `http://127.0.0.1:4891/oauth/callback` and add the granular Jira API scopes `read:board-scope:jira-software` and `read:issue-details:jira` to the scratch app before running `node scripts/probe-jira-oauth.mjs`. The public webhook still needs verification in the release topology.

For the scratch write probe, also enable `read:jira-work`, `write:jira-work`, and `manage:jira-webhook`. Point an HTTPS tunnel at local port 4892 with request inspection disabled and set `JIRA_PROBE_WEBHOOK_ORIGIN` to its origin. This probe targets the scratch `SCRUM` project and deletes only the webhook and synthetic issues it creates.

The workspace connection and pairing endpoints additionally request `read:jira-user`, `read:project:jira`, and `read:board-scope.admin:jira-software` for account identification and board project scope. The application uses Jira's static board project list to validate the destination project before saving a pairing.

- [x] Live OAuth 3LO grant completes. Cloud ID verified via accessible resources. Board lookup and an issue page read succeed for the connected account.
- [x] The local OAuth probe rejects a mismatched state with synthetic inputs. Live refresh returns a distinct refresh token and the new access token reads the selected board.
- [x] Jira platform REST v3 calls succeeded as the connected account with the issue and webhook scopes used by the scratch probe.
- [x] A dynamic issue webhook registered through the Jira API. The probe checked the per-registration result and cleaned up the registration after the run.
- [ ] App-owner and registering-user relationship supports the intended distribution model (owner-match delivery restriction for non-public apps).
- [x] Real events observed: `jira:issue_created`, `jira:issue_updated`, `jira:issue_deleted`, `comment_created`, `comment_updated`, `comment_deleted`.
  - Signed issue and comment events arrived through the temporary HTTPS tunnel and passed HS256 signature verification. Webhook renewal returned a future expiry. Claim validation remains open.
- [ ] Events observed for changes by another authorized user, not just the connected identity.
- [ ] Bearer JWT signature verified with the OAuth client secret. Supported claims recorded. Callback bindings derived from `JIRA_WEBHOOK_SECRET` reject unrelated tenants and superseded registrations.
- [ ] Cross-routing test: valid event for registration A cannot route to registration B, another tenant, or an unmapped project.
- [ ] Forced retry yields one job (dedupe). Persistence failure returns retryable status. Malicious and misrouted fixtures rejected. Body size bounded.
  - After the scratch receiver recorded an issue update and returned HTTP 503, Jira retried with the same webhook identifier and a retry-count header. The receiver acknowledged the retry and retained one in-memory receipt. Database persistence and cross-routing checks remain open.
- [ ] Webhook refresh extends expiry. Delivery observed again. Replacement and disconnect cleanup verified.
- [ ] A selected board is enumerated through the board API. Verify eligibility and event coverage for issues entering or leaving board scope, status changes, deletes, and board filter or column changes. Record any unsupported board scopes.
- [x] Live bulk create returned one success and one indexed failure. The probe read back the correlation property for each successful issue, retried only the rejected entry, and confirmed both issues appeared on board 1. Both synthetic issues were deleted after the run.
- [ ] Access-loss, issue-level restriction and comment restriction behavior recorded for the 3LO connection. Verify local visibility expiry and on-demand access checks for signals missing from webhooks.
  - The scratch probe confirmed the Jira issue read exposes the requested security field. Access loss and restriction changes still require a controlled permission fixture.
- [ ] Shared app secret never distributed to untrusted instances.
- [ ] **Topology decision recorded.** If a shared app cannot reach independent self-hosted endpoints with its secret private, **stop and escalate**. A central relay is a deployment change needing approval.
- [ ] Evidence doc written: topology, scopes, events, claims, routing checks, renewal, board membership, bulk-create behavior, and proposed visibility deadline.

**Exit:** written live evidence for the release topology.

### Phase 1: Schema, exclusivity and transactional outbox

- [x] Initial PostgreSQL migration reserves both boards, binds each pairing to its workspace and Jira site, and adds persistent job deduplication. A focused integration test covers competing claims and stale generations. The claim primitive is available for active, visible pairings.
- [x] The API receiver verifies HS256 with the configured Jira app secret, checks the current pairing binding and registration, and stores an ID-only job once per delivery. Its jobs are hints. The future worker must fetch current Jira data and verify board membership before applying any change.
- Exclude the Jira webhook callback path from reverse-proxy access logs. The callback binding is a secret.
- [ ] Provider inventory script run. Existing multi-provider projects listed and resolved explicitly.
- [ ] Migration adds the tables and constraints in section 4, including both board reservation indexes, the running-claim index, and `project_issue_provider`. Generated and inspected.
- [ ] Existing providers (GitHub, GitLab, Gitea) switched to the shared ownership insert on activation. Central dispatcher checks ownership.
- [ ] Audit every write path and record: intent, remap, or detach with tombstone. Paths: task create, duplicate, import into mapped project, general and field-specific updates, bulk edits, board reorder and move, label assign and rename, assignee removal, delete, comment create, edit, delete.
- [ ] Outbox implemented in the shared domain functions so REST, web, mobile and MCP inherit it.
- [ ] `origin` flag threaded through domain functions. Jira-origin skips outbox.
- [ ] Field-level revisions recorded with each intent.
- [ ] Tests: rollback removes both domain change and job. No echo for Jira-origin writes. Newer acknowledged edit survives readback. Unrelated fields settle independently.

**Exit:** every local write path either enqueues atomically or is documented as excluded.

### Phase 2: Connect, bootstrap and visibility

- [ ] OAuth routes: one-time expiring state bound to admin, workspace and callback. Credentials encrypted. Refresh serialized with generation check. Permanent failure sets `reauth_required`.
- [ ] Settings UI: OAuth connection and verified site in workspace settings. Project integration selects a Jira board, outbound issue destination, and field and status mappings.
- [ ] Metadata validation: create and edit metadata, required fields, status and priority IDs.
- [ ] Audience confirmation stored (actor and time). Re-prompt on scope change.
- [ ] `isVisible` implemented and wired into every read path listed in section 10. Includes exclusion of security-level issues and restricted comments.
- [ ] Preview shows eligible Jira issues and marks which Kaneo tasks will be exported. Reuse verified prior Jira links and flag uncertain legacy matches for review.
- [ ] Implement the signed webhook receiver, durable receipts, and tenant routing. Register and verify the webhook before enumeration, then buffer deliveries and checkpoint import progress. Each imported task commits with its immutable issue ID, snapshot and link. Persist eligible comments with IDs and visibility.
- [ ] Keep the pairing in bootstrap until Phase 3 bulk export and catch-up are available.
- [ ] Preserve existing Data Center imports and past Cloud import results. Route new Cloud sync setup through the project integration.
- [ ] Tests: concurrent pairing attempts reserve each board once, restart during import creates no duplicate task, and restricted issues never appear in preview, bootstrap or payloads.

**Exit:** an existing project can authorize a board pairing, preview both directions, and stage its initial Jira import safely.

### Phase 3: Worker, merge and Kaneo-to-Jira create

- [ ] `jira_job` worker claims one activity per transaction and enforces one running activity per canonical work key. Add fences, expiry recovery, generation checks, `Retry-After` and jittered backoff.
- [ ] Route buffered and live webhook receipts to the same issue and comment workers with canonical issue keys.
- [ ] `refresh_issue` and `push_issue` with the three-way merge and normalization rules.
- [x] Fields: title, description, priority, assignee (account ID to workspace member), labels, due date.
- [ ] ADF to rich text conversion with safe unknown-node handling. Mentions and media cannot trigger unauthorized references.
- [ ] Jira-to-Kaneo create: one task per issue via unique constraint, mapping created in the same transaction.
- [ ] Kaneo-to-Jira create with correlation property, `prepared` then `in_flight` then outcome, `outcome_unknown` handling, `needs_review` state.
- [ ] Bootstrap bulk export with per-task operation records, partial-success handling, board-membership readback, and safe resume. Drain buffered events and complete the bounded catch-up before activation.
- [ ] No DB transaction open during Jira HTTP. Consistent lock order across API and worker.
- [ ] Tests (Postgres integration, competing workers): same-issue and comment jobs cannot run concurrently. Test crashes before request, after Jira accepts, and before local commit. A stale fence cannot commit. Test bulk partial success, unknown outcomes, outbound issues excluded by the board, and webhook echoes during bootstrap. Ambiguous creates are never auto-repeated. Duplicate receipts enqueue once. Jira wins same-field conflict. Key rename keeps mapping. Kaneo-only fields, date boundaries and relative labels are covered.

**Exit:** injected failures never produce duplicate issues or tasks.

### Phase 4: Status and comments

- [ ] Status mapping UI and `transition_issue`: already-at-target settles, independent Jira move accepted, unique or configured transition required, else `needs_review`. Real status read back and displayed.
- [ ] Unmapped Jira status keeps last valid column. Pending and blocked states shown.
- [ ] Comment sync: three events handled independently. Jira-authored comments created and edited in Kaneo as read-only. Kaneo comments pushed with correlation.
- [ ] Server-side read-only enforcement on comment and activity routes for all clients.
- [ ] Attribution label for Kaneo-originated comments. No impersonation.
- [ ] Comment tombstones. Ambiguous comment create recovery by scanning the parent issue.
- [ ] Tests: unavailable, ambiguous and already-complete transitions. Rollback to actual Jira state. Restricted comments never reach any payload (REST, WebSocket, MCP, mobile, export).

**Exit:** status and comments behave correctly under ambiguity and restriction.

### Phase 5: Reconcile, operations and release

- [ ] Implement explicit administrator repair with bounded pages and durable progress. Cover missed webhook delivery without periodic content requests.
- [ ] On webhook or repair, tombstone confirmed deletes, pause writes on proven scope exit, and hide on ambiguous 403 or 404. Retry transient failures within the freshness policy.
- [ ] `renew_webhook` before expiry with persisted verification. Degraded delivery surfaced.
- [ ] Verification age and revocation evidence
  - [x] Test local expiry and authorized on-demand verification of a linked issue and its known comments. Verify the approved board scope before restoring issue visibility.
  - [ ] Record live detection-to-invalidation delay.
- [ ] Revocation flow: block writes, hide, ID-only cache invalidation. Restore only on explicit revalidation.
- [x] Health panel shows bootstrap progress, queue age, webhook delivery and expiry, repair status, expired visibility and jobs needing review.
- [ ] Structured audit events (settings, access loss, conflicts, attempts, manual decisions).
- [x] Prune completed routine jobs and receipts. Preserve current work, review history, and recovery evidence.
- [x] Admin tools for `needs_review`
  - [x] List unresolved jobs and verify a numeric Jira issue or comment ID against its recorded create attempt. Record who requested verification.
  - [x] Authorize one more create attempt with an audit entry and an explicit duplicate warning. Retry a batch entry individually.
  - [x] Discard an operation while retaining its history. Detect and record late creation evidence on webhook and repair reads, and exclude detected duplicates from import.
- [x] Pairing lifecycle
  - [x] Manual pause and disconnect fence existing work, preserve history, and queue cleanup for recorded webhook registrations. Pause retains both board reservations.
  - [x] Paused pairings resume after renewed audience approval and webhook verification. Previously active pairings preserve links and revalidate content through a repair started by reapproval. Interrupted bootstrap preserves previous export attempts.
  - [x] Reconnecting a disconnected pair checks intervening mappings and reuses prior links. Conflicting or ambiguous histories return a conflict without identifying another project.
  - [x] Recover registration IDs lost to an ambiguous webhook create. Persist a callback fingerprint before sending, verify registration metadata for current attempts, and remove exact matches for obsolete attempts.
- [ ] Tests: duplicates recover automatically and explicit repair recovers a missed webhook. No timer fetches Jira issues or comments. Concurrent activation of two providers on one project fails in the DB. No cross-provider forwarding. Multi-instance on Postgres and single instance without Redis. Event to WebSocket to cache path. Mobile reads and setup flows. Upgrade with existing Jira imports and other providers.
- [x] [Self-hosted Jira setup and operations documentation](apps/docs/core/integrations/jira.mdx) covers OAuth deployment, callback secret, TLS and reverse proxy, permissions, board eligibility, bulk bootstrap, explicit repair, backup and restore of encrypted state, and the Jira write race.
- [ ] Run `pnpm openapi:check:fix`, tests, typecheck, lint, locale checks (verify script names first).
- [ ] Roll out to scratch tenant with opt-in activation. Rollback pauses processing and keeps mappings, queue and audit records.
  - Local Kaneo completed consent and connected to the scratch Jira site after the app granted `read:board-scope.admin:jira-software` and `read:project:jira`. The next live reservation returned the expected conflict on a Kaneo project that already had an issue provider. Reservation on a provider-free project and delivery of a signed Jira event remain open.

**Exit:** duplicate delivery and recoverable crashes resume safely. Explicit repair recovers missed changes, and visibility expiry hides content when access cannot be verified.

---

## 13. Deferred to v1.1 (needs product owner sign-off, since these are in approved scope)

- [ ] Dedicated bulk matching UI for ambiguous legacy imports and review of their historical comments. v1 provides per-task confirmation through the bootstrap review flow.
- [ ] Jira-side edit and delete of Kaneo-originated comments.
- [ ] Rich attribution UI beyond a "posted via Jira" label.
- [ ] Per-tenant capacity tuning.
- [ ] Admin workflow beyond confirm, retry-once and discard.

## 14. Risks

| Risk | Mitigation |
| --- | --- |
| Shared 3LO app cannot serve self-hosted endpoints | Phase 0 gate. Escalate before any build. |
| Duplicate Jira issue on ambiguous create | Correlation property, in-flight state, never auto-retry, admin review |
| Restricted Jira content leaks into Kaneo | Single `isVisible` choke point, fail-closed freshness, security-level exclusion |
| Lost Jira edit in write race | Jira-authoritative convergence, documented limit, post-write readback |
| Missed webhooks | Bootstrap catch-up, retries of persisted jobs, and explicit administrator repair. Silent losses can leave a board stale. |
| Bulk create partially succeeds or times out | Persist per-task outcomes and correlate accepted issues before considering retries |
| Jira issue falls outside the selected board | Verify board membership on readback and report the known issue ID for review |
| Stale jobs after reconfiguration | Generation on jobs, rechecked before every outbound request |
| Queue hot spot on one issue | One running job per aggregate key, coalesced refreshes |
