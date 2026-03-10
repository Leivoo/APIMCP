type EndpointSummary = {
  method: string;
  path: string;
  operationId?: string;
  summary?: string;
  tags?: string[];
};

const HTTP_METHODS = ["get", "post", "put", "patch", "delete", "head", "options", "trace"] as const;

function normalizeTags(tags: unknown): string[] | undefined {
  if (!Array.isArray(tags)) return undefined;
  const out = tags.filter((t) => typeof t === "string") as string[];
  return out.length ? out : undefined;
}

function asString(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v : undefined;
}

export function extractEndpointsSummary(spec: any): EndpointSummary[] {
  if (!spec || typeof spec !== "object") throw new Error("Invalid spec: not an object");

  const paths = spec.paths;
  if (!paths || typeof paths !== "object") throw new Error("Invalid spec: missing paths");

  const endpoints: EndpointSummary[] = [];

  for (const [path, pathItem] of Object.entries(paths)) {
    if (!pathItem || typeof pathItem !== "object") continue;

    for (const m of HTTP_METHODS) {
      const op = (pathItem as any)[m];
      if (!op || typeof op !== "object") continue;

      endpoints.push({
        method: m.toUpperCase(),
        path,
        operationId: asString(op.operationId),
        summary: asString(op.summary) ?? asString(op.description),
        tags: normalizeTags(op.tags)
      });
    }
  }

  return endpoints;
}

