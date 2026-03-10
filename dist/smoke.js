#!/usr/bin/env node
import {
  extractEndpointsSummary,
  fetchAndResolveOpenApiSpec
} from "./chunk-Q5G45FXV.js";

// src/smoke.ts
var inputUrl = process.argv[2];
if (!inputUrl) {
  console.error("Usage: node dist/smoke.js <openapi_json_or_swagger_ui_url>");
  process.exit(2);
}
var resolved = await fetchAndResolveOpenApiSpec(inputUrl);
var endpoints = extractEndpointsSummary(resolved.spec);
console.log(
  JSON.stringify(
    {
      source: {
        inputUrl,
        resolvedSpecUrl: resolved.resolvedSpecUrl,
        openapiVersion: resolved.openapiVersion
      },
      endpointsCount: endpoints.length,
      sample: endpoints.slice(0, 5)
    },
    null,
    2
  )
);
//# sourceMappingURL=smoke.js.map