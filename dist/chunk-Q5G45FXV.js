#!/usr/bin/env node

// src/openapi/fetchSpec.ts
import yaml from "js-yaml";
var DEFAULT_TIMEOUT_MS = 2e4;
function isLikelyJsonUrl(url) {
  return /(\.json)(\?|#|$)/i.test(url) || /\/(openapi\.json|swagger\.json|v3\/api-docs)(\?|#|$)/i.test(url);
}
function looksLikeHtml(text) {
  const t = text.trimStart().slice(0, 200).toLowerCase();
  return t.startsWith("<!doctype html") || t.startsWith("<html") || t.includes("<head") || t.includes("<body");
}
function tryParseJsonOrYaml(bodyText) {
  const trimmed = bodyText.trim();
  if (!trimmed) throw new Error("Empty response body");
  try {
    return JSON.parse(trimmed);
  } catch {
    try {
      return yaml.load(trimmed);
    } catch (e) {
      throw new Error(`Response is neither valid JSON nor YAML: ${e.message}`);
    }
  }
}
function makeAbsoluteUrl(baseUrl, maybeRelative) {
  try {
    return new URL(maybeRelative, baseUrl).toString();
  } catch {
    return maybeRelative;
  }
}
function extractCandidateSpecUrlsFromText(text) {
  const candidates = [];
  const patterns = [
    /\bconfigUrl\s*:\s*["']([^"']+)["']/g,
    /\burl\s*:\s*["']([^"']+)["']/g
  ];
  for (const re of patterns) {
    let m;
    while (m = re.exec(text)) candidates.push(m[1]);
  }
  const urlsBlockRe = /\burls\s*:\s*\[([\s\S]*?)\]/g;
  let block;
  while (block = urlsBlockRe.exec(text)) {
    const inner = block[1];
    const urlRe = /\burl\s*:\s*["']([^"']+)["']/g;
    let m;
    while (m = urlRe.exec(inner)) candidates.push(m[1]);
  }
  const hrefRe = /\bhref\s*=\s*["']([^"']+\.(json|ya?ml))["']/gi;
  let h;
  while (h = hrefRe.exec(text)) candidates.push(h[1]);
  return [...new Set(candidates)].filter(Boolean);
}
async function fetchText(url, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "GET",
      headers: { "accept": "application/json, application/yaml, text/yaml, */*" },
      redirect: "follow",
      signal: controller.signal
    });
    const text = await res.text();
    return { status: res.status, ok: res.ok, headers: res.headers, text };
  } finally {
    clearTimeout(t);
  }
}
function getOpenApiVersion(spec) {
  if (spec?.openapi) return String(spec.openapi);
  if (spec?.swagger) return String(spec.swagger);
  return "unknown";
}
async function resolveSpecUrlFromSwaggerUi(inputUrl) {
  try {
    const u = new URL(inputUrl);
    const urlParam = u.searchParams.get("url");
    if (urlParam) return makeAbsoluteUrl(inputUrl, urlParam);
    const configUrlParam = u.searchParams.get("configUrl");
    if (configUrlParam) return makeAbsoluteUrl(inputUrl, configUrlParam);
  } catch {
  }
  const html = await fetchText(inputUrl);
  if (!html.ok) return null;
  const candidatesInHtml = extractCandidateSpecUrlsFromText(html.text).map((c) => makeAbsoluteUrl(inputUrl, c));
  if (candidatesInHtml.length > 0) return candidatesInHtml[0];
  const initRe = /src\s*=\s*["']([^"']*swagger-initializer\.js[^"']*)["']/i;
  const m = initRe.exec(html.text);
  if (m?.[1]) {
    const initUrl = makeAbsoluteUrl(inputUrl, m[1]);
    const js = await fetchText(initUrl);
    if (js.ok) {
      const candidatesInJs = extractCandidateSpecUrlsFromText(js.text).map((c) => makeAbsoluteUrl(inputUrl, c));
      if (candidatesInJs.length > 0) return candidatesInJs[0];
    }
  }
  try {
    const u = new URL(inputUrl);
    const origin = u.origin;
    const fallbacks = [
      `${origin}/v3/api-docs`,
      `${origin}/v3/api-docs/swagger-config`,
      `${origin}/api/v3/openapi.json`,
      `${origin}/api/v3/openapi.yaml`,
      `${origin}/api/v3/openapi.yml`,
      `${origin}/openapi.json`,
      `${origin}/openapi.yaml`,
      `${origin}/openapi.yml`,
      `${origin}/swagger.json`
    ];
    for (const fb of fallbacks) {
      const res = await fetchText(fb);
      if (res.ok && !looksLikeHtml(res.text)) return fb;
    }
  } catch {
  }
  return null;
}
async function fetchAndResolveOpenApiSpec(inputUrl) {
  const direct = await fetchText(inputUrl);
  if (direct.ok && !looksLikeHtml(direct.text) && (isLikelyJsonUrl(inputUrl) || direct.headers.get("content-type")?.includes("json"))) {
    const spec = tryParseJsonOrYaml(direct.text);
    return {
      resolvedSpecUrl: inputUrl,
      openapiVersion: getOpenApiVersion(spec),
      spec
    };
  }
  if (direct.ok && looksLikeHtml(direct.text)) {
    const resolvedSpecUrl = await resolveSpecUrlFromSwaggerUi(inputUrl);
    if (!resolvedSpecUrl) {
      throw new Error("Failed to discover spec URL from Swagger UI page");
    }
    const specRes = await fetchText(resolvedSpecUrl);
    if (!specRes.ok) {
      throw new Error(`Failed to fetch spec: ${specRes.status}`);
    }
    const spec = tryParseJsonOrYaml(specRes.text);
    return {
      resolvedSpecUrl,
      openapiVersion: getOpenApiVersion(spec),
      spec
    };
  }
  if (direct.ok && !looksLikeHtml(direct.text)) {
    const spec = tryParseJsonOrYaml(direct.text);
    return {
      resolvedSpecUrl: inputUrl,
      openapiVersion: getOpenApiVersion(spec),
      spec
    };
  }
  throw new Error(`Failed to fetch URL: ${direct.status}`);
}

// src/openapi/extractEndpoints.ts
var HTTP_METHODS = ["get", "post", "put", "patch", "delete", "head", "options", "trace"];
function normalizeTags(tags) {
  if (!Array.isArray(tags)) return void 0;
  const out = tags.filter((t) => typeof t === "string");
  return out.length ? out : void 0;
}
function asString(v) {
  return typeof v === "string" && v.trim() ? v : void 0;
}
function extractEndpointsSummary(spec) {
  if (!spec || typeof spec !== "object") throw new Error("Invalid spec: not an object");
  const paths = spec.paths;
  if (!paths || typeof paths !== "object") throw new Error("Invalid spec: missing paths");
  const endpoints = [];
  for (const [path, pathItem] of Object.entries(paths)) {
    if (!pathItem || typeof pathItem !== "object") continue;
    for (const m of HTTP_METHODS) {
      const op = pathItem[m];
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

export {
  fetchAndResolveOpenApiSpec,
  extractEndpointsSummary
};
//# sourceMappingURL=chunk-Q5G45FXV.js.map