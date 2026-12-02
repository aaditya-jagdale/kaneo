import { createDocument } from "./create-document";
import { updateDocument } from "./update-document";
import { deleteDocument } from "./delete-document";
import { findDocument } from "./find-document";
import { getLinkedTasks } from "./get-linked-tasks";
import { readDocumentContent } from "./read-document-content";
import {
  documentParam,
  createDocumentBody,
  updateDocumentBody,
  documentContentSchema,
  documentIdSchema,
  linkedTasksSchema,
} from "./schema";
import {
  apiRouter,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../../openapi";
import { requireWorkspacePermission } from "../../utils/require-workspace-permission";
import { workspaceAccess } from "../../utils/workspace-access-middleware";
import { projectParam } from "../schema";
import { listProjectDocuments } from "./list-project-documents";
import { documentsQuery, projectDocumentsSchema } from "./schema";

const route = createRoute({
  method: "get",
  path: "/{id}/documents",
  operationId: "listProjectDocuments",
  tags: ["Projects"],
  summary: "List project documents",
  description:
    "List visible finalized task description and comment attachments in this project, newest first, in pages of 100. General project documents are included. Private staged uploads and storage keys are excluded. Downloads use the authenticated asset endpoint.",
  middleware: [
    workspaceAccess.fromProject(),
    requireWorkspacePermission({ project: ["read"], task: ["read"] }),
  ] as const,
  request: { params: projectParam, query: documentsQuery },
  responses: {
    200: jsonResponse("Project task attachments", projectDocumentsSchema),
    400: errorResponse("Invalid page"),
    401: errorResponse("Unauthorized"),
    403: errorResponse("Missing project or task read permission"),
    404: errorResponse("Project not found"),
  },
});

const documents = apiRouter().openapi(route, async (c) =>
  c.json(
    await listProjectDocuments(
      c.req.valid("param").id,
      c.req.valid("query").page,
    ),
    200,
  ),
);

const mutationMiddleware = [
  workspaceAccess.fromProject(),
  requireWorkspacePermission({ project: ["update"], task: ["update"] }),
] as const;
const readMiddleware = [
  workspaceAccess.fromProject(),
  requireWorkspacePermission({ project: ["read"], task: ["read"] }),
] as const;
const errors = {
  400: errorResponse("Invalid document or body"),
  401: errorResponse("Unauthorized"),
  403: errorResponse("Missing project or task permissions"),
  404: errorResponse("Document or project not found"),
  413: errorResponse("Text exceeds 10 MB"),
  503: errorResponse("Document storage unavailable"),
};
const create = createRoute({
  method: "post",
  path: "/{id}/documents",
  tags: ["Projects"],
  operationId: "createProjectDocument",
  summary: "Create a Markdown document",
  middleware: [...mutationMiddleware] as const,
  request: {
    params: projectParam,
    body: {
      required: true,
      content: { "application/json": { schema: createDocumentBody } },
    },
  },
  responses: {
    200: jsonResponse("Created document", documentIdSchema),
    ...errors,
  },
});
const content = createRoute({
  method: "get",
  path: "/{id}/documents/{documentId}/content",
  tags: ["Projects"],
  operationId: "getProjectDocumentContent",
  summary: "Read document text and its edit version",
  middleware: [...readMiddleware] as const,
  request: { params: documentParam },
  responses: {
    200: jsonResponse("Document text", documentContentSchema),
    ...errors,
  },
});
const update = createRoute({
  method: "put",
  path: "/{id}/documents/{documentId}",
  tags: ["Projects"],
  operationId: "updateProjectDocument",
  summary: "Save document text",
  description:
    "Edits the shared file using the version returned by the content endpoint. A stale version is rejected without overwriting the current file.",
  middleware: [...mutationMiddleware] as const,
  request: {
    params: documentParam,
    body: {
      required: true,
      content: { "application/json": { schema: updateDocumentBody } },
    },
  },
  responses: {
    200: jsonResponse("Saved document", documentIdSchema),
    409: errorResponse("Document changed since it was read"),
    ...errors,
  },
});
const remove = createRoute({
  method: "delete",
  path: "/{id}/documents/{documentId}",
  tags: ["Projects"],
  operationId: "deleteProjectDocument",
  summary: "Delete a document",
  description:
    "Delete the shared file and queue durable storage cleanup. Existing task links will become unavailable.",
  middleware: [...mutationMiddleware] as const,
  request: { params: documentParam },
  responses: { 204: { description: "Document deleted" }, ...errors },
});
const tasks = createRoute({
  method: "get",
  path: "/{id}/documents/{documentId}/tasks",
  tags: ["Projects"],
  operationId: "getProjectDocumentTasks",
  summary: "List tasks linked to a document",
  description:
    "Find the original attachment task and task descriptions linking to this document in the same project. Only project-visible tasks are returned, in pages of 100.",
  middleware: [...readMiddleware] as const,
  request: { params: documentParam, query: documentsQuery },
  responses: {
    200: jsonResponse("Linked tasks", linkedTasksSchema),
    ...errors,
  },
});
export const projectDocuments = documents
  .openapi(create, async (c) =>
    c.json(
      await createDocument(
        c.req.valid("param").id,
        c.get("userId"),
        c.req.valid("json").filename,
      ),
      200,
    ),
  )
  .openapi(content, async (c) => {
    const { id, documentId } = c.req.valid("param");
    c.header("Cache-Control", "private, no-store");
    return c.json(
      await readDocumentContent(await findDocument(id, documentId)),
      200,
    );
  })
  .openapi(update, async (c) => {
    const { id, documentId } = c.req.valid("param");
    const { content, version } = c.req.valid("json");
    return c.json(await updateDocument(id, documentId, content, version), 200);
  })
  .openapi(remove, async (c) => {
    const { id, documentId } = c.req.valid("param");
    await deleteDocument(id, documentId);
    return c.body(null, 204);
  })
  .openapi(tasks, async (c) => {
    const { id, documentId } = c.req.valid("param");
    return c.json(
      await getLinkedTasks(id, documentId, c.req.valid("query").page),
      200,
    );
  });
