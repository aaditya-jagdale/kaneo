import { responseTimestamp, z } from "../../openapi";

export const documentsQuery = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
});

export const projectDocumentsSchema = z.object({
  documents: z.array(
    z.object({
      id: z.string(),
      filename: z.string(),
      mimeType: z.string(),
      size: z.number(),
      createdAt: responseTimestamp,
      taskId: z.string().nullable(),
      taskTitle: z.string().nullable(),
    }),
  ),
  nextPage: z.number().nullable(),
});

export const documentParam = z.object({
  id: z.string(),
  documentId: z
    .string()
    .regex(/^[a-z0-9_-]+$/i)
    .max(128),
});
export const createDocumentBody = z.object({
  filename: z
    .string()
    .trim()
    .min(1)
    .max(240)
    .regex(/^[^/\\\p{Cc}]+$/u),
});
export const updateDocumentBody = z.object({
  content: z.string().max(10 * 1024 * 1024),
  version: z.string().min(1).max(256),
});
export const documentContentSchema = z.object({
  content: z.string(),
  version: z.string(),
});
export const documentIdSchema = z.object({ id: z.string() });
export const linkedTasksSchema = z.object({
  tasks: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      number: z.number().nullable(),
      status: z.string(),
      projectId: z.string(),
      workspaceId: z.string(),
    }),
  ),
  nextPage: z.number().nullable(),
});
