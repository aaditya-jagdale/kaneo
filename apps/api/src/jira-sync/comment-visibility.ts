import { type SQLWrapper, sql } from "drizzle-orm";
import { jiraCommentLinkTable } from "../database/schema";
import { jiraVisibilityCutoff } from "./task-visibility";

export function jiraCommentVisible(commentId: SQLWrapper) {
  return sql`not exists (
    select 1 from ${jiraCommentLinkTable} as comment_link
    where comment_link.comment_id = ${commentId}
      and comment_link.origin = 'jira'
      and (
        comment_link.visibility <> 'ok'
        or comment_link.tombstoned_at is not null
        or comment_link.verified_at is null
        or comment_link.verified_at <= ${jiraVisibilityCutoff}
      )
  )`;
}

export function jiraCommentWritable(commentId: SQLWrapper) {
  return sql`not exists (
    select 1 from ${jiraCommentLinkTable} as comment_link
    where comment_link.comment_id = ${commentId} and comment_link.origin = 'jira'
  )`;
}
