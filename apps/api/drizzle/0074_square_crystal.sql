CREATE TABLE "jira_connection" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"cloud_id" text NOT NULL,
	"site_url" text NOT NULL,
	"connected_account_id" text NOT NULL,
	"credentials_encrypted" text NOT NULL,
	"token_expires_at" timestamp,
	"credential_generation" integer DEFAULT 0 NOT NULL,
	"state" text DEFAULT 'active' NOT NULL,
	CONSTRAINT "jira_connection_workspace_id_cloud_id_unique" UNIQUE("workspace_id","cloud_id"),
	CONSTRAINT "jira_connection_id_workspace_id_cloud_id_unique" UNIQUE("id","workspace_id","cloud_id")
);
--> statement-breakpoint
CREATE TABLE "jira_job" (
	"id" text PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"aggregate_key" text NOT NULL,
	"project_sync_id" text NOT NULL,
	"generation" integer NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"dedupe_key" text,
	"run_at" timestamp DEFAULT (now() AT TIME ZONE 'utc') NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"claimed_by" text,
	"claim_expires" timestamp,
	"fence" bigint DEFAULT 0 NOT NULL,
	"op_state" text,
	"correlation_id" text,
	"last_error_code" text,
	CONSTRAINT "jira_job_dedupe_key_unique" UNIQUE("dedupe_key"),
	CONSTRAINT "jira_job_state_check" CHECK ("jira_job"."state" in ('pending', 'running', 'done', 'failed', 'needs_review'))
);
--> statement-breakpoint
CREATE TABLE "jira_project_sync" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"connection_id" text NOT NULL,
	"cloud_id" text NOT NULL,
	"kaneo_project_id" text NOT NULL,
	"jira_board_id" text NOT NULL,
	"jira_project_id" text NOT NULL,
	"issue_type_id" text NOT NULL,
	"field_mapping" jsonb NOT NULL,
	"status_mapping" jsonb NOT NULL,
	"generation" integer DEFAULT 1 NOT NULL,
	"state" text DEFAULT 'bootstrapping' NOT NULL,
	"bootstrap_checkpoint" jsonb,
	"webhook_id" text,
	"webhook_expires_at" timestamp,
	"webhook_generation" integer DEFAULT 1 NOT NULL,
	"approved_by" text,
	"approved_at" timestamp,
	"visibility_gate" text DEFAULT 'quarantined' NOT NULL,
	CONSTRAINT "jira_project_sync_state_check" CHECK ("jira_project_sync"."state" in ('bootstrapping', 'active', 'paused', 'disconnected'))
);
--> statement-breakpoint
ALTER TABLE "jira_connection" ADD CONSTRAINT "jira_connection_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jira_job" ADD CONSTRAINT "jira_job_project_sync_id_jira_project_sync_id_fk" FOREIGN KEY ("project_sync_id") REFERENCES "public"."jira_project_sync"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jira_project_sync" ADD CONSTRAINT "jira_project_sync_connection_fk" FOREIGN KEY ("connection_id","workspace_id","cloud_id") REFERENCES "public"."jira_connection"("id","workspace_id","cloud_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jira_project_sync" ADD CONSTRAINT "jira_project_sync_project_fk" FOREIGN KEY ("workspace_id","kaneo_project_id") REFERENCES "public"."project"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "jira_job_state_run_at_idx" ON "jira_job" USING btree ("state","run_at");--> statement-breakpoint
CREATE INDEX "jira_job_project_sync_idx" ON "jira_job" USING btree ("project_sync_id");--> statement-breakpoint
CREATE UNIQUE INDEX "jira_job_one_running_per_aggregate" ON "jira_job" USING btree ("aggregate_key") WHERE "jira_job"."state" = 'running';--> statement-breakpoint
CREATE UNIQUE INDEX "jira_project_sync_kaneo_board" ON "jira_project_sync" USING btree ("kaneo_project_id") WHERE "jira_project_sync"."state" <> 'disconnected';--> statement-breakpoint
CREATE UNIQUE INDEX "jira_project_sync_jira_board" ON "jira_project_sync" USING btree ("cloud_id","jira_board_id") WHERE "jira_project_sync"."state" <> 'disconnected';