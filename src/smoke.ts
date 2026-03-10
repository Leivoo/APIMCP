import { fetchAndResolveOpenApiSpec } from "./openapi/fetchSpec.js";
import { extractEndpointsSummary } from "./openapi/extractEndpoints.js";

const inputUrl = process.argv[2];
if (!inputUrl) {
  console.error("Usage: node dist/smoke.js <openapi_json_or_swagger_ui_url>");
  process.exit(2);
}

const resolved = await fetchAndResolveOpenApiSpec(inputUrl);
const endpoints = extractEndpointsSummary(resolved.spec);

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

