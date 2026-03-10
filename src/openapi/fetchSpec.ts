import yaml from "js-yaml";

export type FetchResolvedSpecResult = {
  resolvedSpecUrl: string;
  openapiVersion: string;
  spec: any;
};

const DEFAULT_TIMEOUT_MS = 20_000;

function isLikelyJsonUrl(url: string) {
  return /(\.json)(\?|#|$)/i.test(url) || /\/(openapi\.json|swagger\.json|v3\/api-docs)(\?|#|$)/i.test(url);
}

function looksLikeHtml(text: string) {
  const t = text.trimStart().slice(0, 200).toLowerCase();
  return t.startsWith("<!doctype html") || t.startsWith("<html") || t.includes("<head") || t.includes("<body");
}

function tryParseJsonOrYaml(bodyText: string) {
  const trimmed = bodyText.trim();
  if (!trimmed) throw new Error("Empty response body");
  try {
    return JSON.parse(trimmed);
  } catch {
    try {
      return yaml.load(trimmed);
    } catch (e) {
      throw new Error(`Response is neither valid JSON nor YAML: ${(e as Error).message}`);
    }
  }
}

function makeAbsoluteUrl(baseUrl: string, maybeRelative: string) {
  try {
    return new URL(maybeRelative, baseUrl).toString();
  } catch {
    return maybeRelative;
  }
}

function extractCandidateSpecUrlsFromText(text: string) {
  const candidates: string[] = [];

  // swagger-ui config patterns:
  //   url: "..."
  //   configUrl: "..."
  //   urls: [ { url: "...", name: "..." }, ... ]
  const patterns = [
    /\bconfigUrl\s*:\s*["']([^"']+)["']/g,
    /\burl\s*:\s*["']([^"']+)["']/g
  ];
  for (const re of patterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) candidates.push(m[1]);
  }

  // urls: [{url:"..."}, ...]
  const urlsBlockRe = /\burls\s*:\s*\[([\s\S]*?)\]/g;
  let block: RegExpExecArray | null;
  while ((block = urlsBlockRe.exec(text))) {
    const inner = block[1];
    const urlRe = /\burl\s*:\s*["']([^"']+)["']/g;
    let m: RegExpExecArray | null;
    while ((m = urlRe.exec(inner))) candidates.push(m[1]);
  }

  // common direct hints embedded in html attributes (less reliable)
  const hrefRe = /\bhref\s*=\s*["']([^"']+\.(json|ya?ml))["']/gi;
  let h: RegExpExecArray | null;
  while ((h = hrefRe.exec(text))) candidates.push(h[1]);

  return [...new Set(candidates)].filter(Boolean);
}

async function fetchText(url: string, timeoutMs = DEFAULT_TIMEOUT_MS) {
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

function getOpenApiVersion(spec: any): string {
  if (spec?.openapi) return String(spec.openapi);
  if (spec?.swagger) return String(spec.swagger);
  return "unknown";
}

async function resolveSpecUrlFromSwaggerUi(inputUrl: string): Promise<string | null> {
  // common swagger-ui pattern: ?url=<specUrl> or ?configUrl=<configUrl>
  try {
    const u = new URL(inputUrl);
    const urlParam = u.searchParams.get("url");
    if (urlParam) return makeAbsoluteUrl(inputUrl, urlParam);
    const configUrlParam = u.searchParams.get("configUrl");
    if (configUrlParam) return makeAbsoluteUrl(inputUrl, configUrlParam);
  } catch {
    // ignore
  }

  const html = await fetchText(inputUrl);
  if (!html.ok) return null;

  const candidatesInHtml = extractCandidateSpecUrlsFromText(html.text).map((c) => makeAbsoluteUrl(inputUrl, c));
  if (candidatesInHtml.length > 0) return candidatesInHtml[0];

  // try to find swagger-initializer.js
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

  // fallback common defaults (same origin)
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
    // ignore
  }

  return null;
}

export async function fetchAndResolveOpenApiSpec(inputUrl: string): Promise<FetchResolvedSpecResult> {
  const direct = await fetchText(inputUrl);

  // If it looks like JSON/YAML, parse directly
  if (direct.ok && !looksLikeHtml(direct.text) && (isLikelyJsonUrl(inputUrl) || direct.headers.get("content-type")?.includes("json"))) {
    const spec = tryParseJsonOrYaml(direct.text);
    return {
      resolvedSpecUrl: inputUrl,
      openapiVersion: getOpenApiVersion(spec),
      spec
    };
  }

  // If it is UI (html), discover spec url then fetch spec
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

  // Otherwise: attempt to parse response as spec anyway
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

