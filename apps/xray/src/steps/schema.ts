import { z } from "zod";

/** zod → JSON Schema for the provider; the Claude Code CLI's validator rejects the external $schema meta-ref. */
export function jsonSchema(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _, ...rest } = z.toJSONSchema(schema, { target: "draft-2020-12" }) as Record<string, unknown> & { $schema?: string };
  return rest;
}
