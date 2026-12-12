import { z } from "zod";

export const createVersionBody = z.object({
  documentId: z.string().uuid(),
  // DEF-46: no client s3Key. The storage key is generated server-side (commands.versionCreate); an `s3Key` sent by a
  // client is stripped by zod (non-strict object) and never read.
  sizeBytes: z.number().int().min(0).optional(),
  changeNote: z.string().max(2000).default(""),
});
export type CreateVersionBody = z.infer<typeof createVersionBody>;

export const restoreVersionBody = z.object({
  documentId: z.string().uuid(),
  versionId: z.string().uuid(),
  changeNote: z.string().max(2000).default("Restored from previous version"),
});
export type RestoreVersionBody = z.infer<typeof restoreVersionBody>;
