ALTER TABLE "jira_project_sync" ADD COLUMN "reserved_at" timestamp;--> statement-breakpoint
ALTER TABLE "jira_project_sync" ADD COLUMN "disconnected_at" timestamp;--> statement-breakpoint
UPDATE "jira_project_sync" AS pairing
SET "disconnected_at" = history.disconnected_at
FROM (
  SELECT "metadata"->>'pairingId' AS pairing_id, max("created_at") AS disconnected_at
  FROM "admin_audit_log"
  WHERE "action" = 'jira.pairing_disconnected'
  GROUP BY "metadata"->>'pairingId'
) AS history
WHERE pairing."id" = history.pairing_id AND pairing."state" = 'disconnected';
