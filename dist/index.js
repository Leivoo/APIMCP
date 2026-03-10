#!/usr/bin/env node
import {
  extractEndpointsSummary,
  fetchAndResolveOpenApiSpec
} from "./chunk-Q5G45FXV.js";

// src/index.ts
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
var cachedSourceUrl = process.env.OPENAPI_SOURCE_URL?.trim() || void 0;
function toTextContent(value) {
  return { type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) };
}
function errorPayload(stage, inputUrl, details) {
  return {
    ok: false,
    stage,
    inputUrl,
    details: details instanceof Error ? { name: details.name, message: details.message } : details
  };
}
var server = new McpServer({
  name: "mcp-openapi-swagger",
  version: "0.1.0"
});
server.registerTool(
  "openapi_setSource",
  {
    description: "Set OpenAPI/Swagger source URL for later calls.",
    inputSchema: z.object({
      sourceUrl: z.string().url().describe("OpenAPI JSON URL or Swagger UI URL")
    })
  },
  async ({ sourceUrl }) => {
    cachedSourceUrl = sourceUrl;
    return {
      content: [toTextContent({ ok: true, sourceUrl })]
    };
  }
);
server.registerTool(
  "openapi_listEndpoints",
  {
    description: "Fetch OpenAPI/Swagger spec and return endpoints summary (method/path/summary/tags).",
    inputSchema: z.object({
      sourceUrl: z.string().url().optional().describe("OpenAPI JSON URL or Swagger UI URL; if omitted uses cached source")
    })
  },
  async ({ sourceUrl }) => {
    const inputUrl = sourceUrl ?? cachedSourceUrl;
    if (!inputUrl) {
      return {
        content: [
          toTextContent(
            errorPayload(
              "input",
              inputUrl,
              "Missing sourceUrl. Provide it in this call or call openapi_setSource first."
            )
          )
        ]
      };
    }
    try {
      const resolved = await fetchAndResolveOpenApiSpec(inputUrl);
      const endpoints = extractEndpointsSummary(resolved.spec);
      const payload = {
        ok: true,
        source: {
          inputUrl,
          resolvedSpecUrl: resolved.resolvedSpecUrl,
          openapiVersion: resolved.openapiVersion
        },
        endpoints
      };
      return { content: [toTextContent(payload)] };
    } catch (err) {
      return { content: [toTextContent(errorPayload("fetch/parse/extract", inputUrl, err))] };
    }
  }
);
var transport = new StdioServerTransport();
await server.connect(transport);
//# sourceMappingURL=index.js.map