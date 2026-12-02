ALTER TABLE "jira_job" ADD COLUMN "created_at" timestamp DEFAULT (now() AT TIME ZONE 'utc') NOT NULL;--> statement-breakpoint
UPDATE "jira_job" SET "created_at" = LEAST("created_at", "run_at");
