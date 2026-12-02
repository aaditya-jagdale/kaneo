import { randomUUID } from "node:crypto";
import { runJiraBootstrapActivation } from "./activate-bootstrap";
import { runJiraBootstrapExport } from "./bootstrap-export-job";
import { runJiraBootstrapImport } from "./bootstrap-import-job";
import { runJiraBootstrapIssue } from "./bootstrap-issue-job";
import { runJiraIssueCreate } from "./create-issue-job";
import { expireJiraVisibility } from "./expire-visibility";
import { pruneJiraJobs } from "./prune-jobs";
import { runJiraIssuePush } from "./push-issue-job";
import { runJiraCommentPush } from "./push-comment-job";
import { adoptLateJiraResumeIntents } from "./resume-pairing-jobs";
import { recoverExpiredJiraJobs } from "./recover-expired-jobs";
import { runJiraCommentCreateRecovery } from "./recover-comment-create-job";
import { runJiraIssueCreateRecovery } from "./recover-issue-create-job";
import { runJiraCommentRefresh } from "./refresh-comment-job";
import { runJiraIssueRefresh } from "./refresh-issue-job";
import { runJiraWebhookCleanup } from "./webhook-cleanup-job";
import { runJiraWebhookRegistrationRecovery } from "./recover-webhook-registration-job";
import { runJiraWebhookRegistration } from "./register-webhook-job";
import { runJiraWebhookRenewal } from "./renew-webhook-job";
import { runJiraBoardRepair } from "./repair-board-job";
import { runJiraCommentScan } from "./scan-comments-job";
import { scheduleJiraWebhookRenewals } from "./schedule-webhook-renewals";
import { runJiraIssueTransition } from "./transition-issue-job";
import { runJiraCreatedIssueVerification } from "./verify-created-issue-job";
import { runJiraTaskAccessVerification } from "./verify-task-access-job";

export function startJiraWorker() {
  if (!process.env.JIRA_WEBHOOK_ORIGIN) return async () => {};

  const workerId = randomUUID();
  let running: Promise<void> | undefined;
  let recoverAfter = 0;
  let pruneAfter = 0;
  const tick = () => {
    if (running) return;
    running = (async () => {
      if (Date.now() >= recoverAfter) {
        await recoverExpiredJiraJobs();
        await adoptLateJiraResumeIntents();
        await expireJiraVisibility();
        await scheduleJiraWebhookRenewals();
        recoverAfter = Date.now() + 15_000;
      }
      if (Date.now() >= pruneAfter) {
        pruneAfter = Date.now() + 60_000;
        if (!(await pruneJiraJobs())) pruneAfter = Date.now() + 60 * 60_000;
      }
      if (await runJiraWebhookCleanup(workerId)) return;
      if (await runJiraWebhookRegistrationRecovery(workerId)) return;
      if (await runJiraWebhookRegistration(workerId)) return;
      if (await runJiraWebhookRenewal(workerId)) return;
      if (await runJiraIssueCreateRecovery(workerId)) return;
      if (await runJiraCommentCreateRecovery(workerId)) return;
      if (await runJiraBootstrapImport(workerId)) return;
      if (await runJiraBootstrapIssue(workerId)) return;
      if (await runJiraCreatedIssueVerification(workerId)) return;
      if (await runJiraBootstrapExport(workerId)) return;
      if (await runJiraTaskAccessVerification(workerId)) return;
      if (await runJiraIssueRefresh(workerId)) return;
      if (await runJiraCommentRefresh(workerId)) return;
      if (await runJiraCommentScan(workerId)) return;
      if (await runJiraIssuePush(workerId)) return;
      if (await runJiraCommentPush(workerId)) return;
      if (await runJiraIssueTransition(workerId)) return;
      if (await runJiraIssueCreate(workerId)) return;
      if (await runJiraBoardRepair(workerId)) return;
      await runJiraBootstrapActivation(workerId);
    })()
      .catch(() => {
        // Providers and database errors can contain credentials or callback URLs.
        console.error("Jira sync worker failed");
      })
      .finally(() => {
        running = undefined;
      });
  };
  const timer = setInterval(tick, 1_000);
  timer.unref();
  tick();
  return async () => {
    clearInterval(timer);
    await running;
  };
}
