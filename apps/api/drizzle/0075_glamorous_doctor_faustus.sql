CREATE TABLE "jira_comment_link" (
	"id" text PRIMARY KEY NOT NULL,
	"issue_link_id" text NOT NULL,
	"comment_id" text NOT NULL,
	"jira_comment_id" text,
	"origin" text NOT NULL,
	"tombstoned_at" timestamp,
	"visibility" text DEFAULT 'unknown' NOT NULL,
	CONSTRAINT "jira_comment_link_issue_link_id_comment_id_unique" UNIQUE("issue_link_id","comment_id"),
	CONSTRAINT "jira_comment_link_issue_link_id_jira_comment_id_unique" UNIQUE("issue_link_id","jira_comment_id")
);
--> statement-breakpoint
CREATE TABLE "jira_issue_link" (
	"id" text PRIMARY KEY NOT NULL,
	"project_sync_id" text NOT NULL,
	"task_id" text NOT NULL,
	"jira_issue_id" text NOT NULL,
	"snapshot" jsonb NOT NULL,
	"revision" bigint DEFAULT 0 NOT NULL,
	"settled_revision" bigint DEFAULT 0 NOT NULL,
	"tombstoned_at" timestamp,
	"visibility" text DEFAULT 'unknown' NOT NULL,
	"verified_at" timestamp,
	CONSTRAINT "jira_issue_link_project_sync_id_task_id_unique" UNIQUE("project_sync_id","task_id"),
	CONSTRAINT "jira_issue_link_project_sync_id_jira_issue_id_unique" UNIQUE("project_sync_id","jira_issue_id")
);
--> statement-breakpoint
ALTER TABLE "jira_comment_link" ADD CONSTRAINT "jira_comment_link_issue_link_id_jira_issue_link_id_fk" FOREIGN KEY ("issue_link_id") REFERENCES "public"."jira_issue_link"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jira_issue_link" ADD CONSTRAINT "jira_issue_link_project_sync_id_jira_project_sync_id_fk" FOREIGN KEY ("project_sync_id") REFERENCES "public"."jira_project_sync"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "jira_comment_link_comment_id_idx" ON "jira_comment_link" USING btree ("comment_id");--> statement-breakpoint
CREATE INDEX "jira_issue_link_task_id_idx" ON "jira_issue_link" USING btree ("task_id");