CREATE TABLE "project_issue_provider" (
	"project_id" text PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	CONSTRAINT "project_issue_provider_type_check" CHECK ("project_issue_provider"."provider" in ('jira', 'github', 'gitlab', 'gitea'))
);
--> statement-breakpoint
ALTER TABLE "project_issue_provider" ADD CONSTRAINT "project_issue_provider_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
INSERT INTO "project_issue_provider" ("project_id", "provider")
SELECT "project_id", min("type")
FROM "integration"
WHERE "is_active" = true AND "type" IN ('github', 'gitlab', 'gitea')
GROUP BY "project_id"
HAVING count(*) = 1;
