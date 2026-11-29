import { connect } from "cloudflare:sockets";

const TIMEOUT_MS = 12000;
const PORT_TIMEOUT_MS = 5000;
const BODY_LIMIT = 500000;
const EXCHANGE_BODY = 8000;

export async function probe(job) {
  try {
    if (cleanKind(job.kind) === "port") return await probePort(job);
    return await probeHttp(job);
  } catch {
    return row(job, "down", null, null, "no response");
  }
}

function cleanKind(value) {
  if (value === "api" || value === "keyword" || value === "website" || value === "port") return value;
  return "website";
}

function row(job, state, code, ms, note) {
  return {
    id: String(job.id || ""),
    state,
    code,
    ms,
    note: note || "",
  };
}

function blockedHost(hostname) {
  const host = String(hostname || "").toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return true;
  if (host === "0.0.0.0" || host === "::" || host === "::1") return true;
  if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(host)) return true;
  if (host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80:")) return true;
  return false;
}

function allowedUrl(value) {
  if (!value || (value.protocol !== "http:" && value.protocol !== "https:")) return false;
  if (!value.hostname || blockedHost(value.hostname)) return false;
  return true;
}

async function probePort(job) {
  let parsed;
  try {
    parsed = new URL(job.url);
  } catch {
    return row(job, "down", null, null, "closed");
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, "");
  const port = Math.round(Number(job.port));
  if (!host || blockedHost(host) || port < 1 || port > 65535) {
    return portRow(job, host || String(job.url || ""), port, "down", null, "closed");
  }

  const started = Date.now();
  let socket;
  try {
    socket = connect({ hostname: host, port }, { secureTransport: "off", allowHalfOpen: false });
    const opened = socket.opened.then(() => "open");
    const timeout = scheduler.wait(PORT_TIMEOUT_MS).then(() => "timeout");
    const winner = await Promise.race([opened, timeout]);
    if (winner !== "open") return portRow(job, host, port, "down", Date.now() - started, "closed");
    return row(job, "up", null, Date.now() - started, "");
  } catch {
    return portRow(job, host, port, "down", Date.now() - started, "closed");
  } finally {
    if (socket) {
      try { await socket.close(); } catch { /* already closed */ }
    }
  }
}

async function probeHttp(job) {
  const kind = cleanKind(job.kind);
  let current;
  try {
    current = new URL(job.url);
  } catch {
    return httpRow(job, String(job.url || ""), "down", null, null, "no response", null, "");
  }
  if (!allowedUrl(current)) return httpRow(job, current.href, "down", null, null, "no response", null, "");

  const started = Date.now();
  let response;
  try {
    for (let hop = 0; hop < 5; hop += 1) {
      response = await fetch(current.href, {
        method: "GET",
        redirect: "manual",
        cache: "no-store",
        headers: { "User-Agent": "Atalaya", Accept: "*/*" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (response.status < 300 || response.status >= 400) break;
      const location = response.headers.get("Location");
      if (!location) return httpRow(job, current.href, "down", response.status, Date.now() - started, "no response", response);
      const next = new URL(location, current);
      if (!allowedUrl(next)) return httpRow(job, current.href, "down", null, Date.now() - started, "no response", response);
      if (response.body) await response.body.cancel();
      current = next;
      response = null;
    }
  } catch (error) {
    const timedOut = error && (error.name === "TimeoutError" || error.name === "AbortError");
    return httpRow(job, current.href, "down", null, null, timedOut ? "timed out" : "no response", null, "");
  }

  if (!response) return httpRow(job, current.href, "down", null, Date.now() - started, "no response", null, "");
  const ms = Date.now() - started;
  if ((kind === "website" || kind === "api") && codeExcluded(job, response.status)) {
    return httpRow(job, current.href, "down", response.status, ms, "excluded", response);
  }
  if ((kind === "website" || kind === "api") && !codeAllowed(job, response.status)) {
    return httpRow(job, current.href, "down", response.status, ms, "unexpected status", response);
  }
  if (!response.ok) {
    return httpRow(job, current.href, "down", response.status, ms, "", response);
  }

  if (kind === "api") {
    const answered = !looksLikeApi(response.headers.get("content-type"));
    if (answered) return httpRow(job, current.href, "answered", response.status, ms, "html page", response);
    return httpRow(job, current.href, "up", response.status, ms, "", response);
  }

  if (kind === "keyword") {
    const phrase = String(job.phrase || "").trim().toLowerCase();
    if (!phrase) return httpRow(job, current.href, "down", response.status, ms, "phrase missing", response, "");
    const raw = await readLimited(response);
    const missing = !raw.toLowerCase().includes(phrase);
    return httpRow(job, current.href, missing ? "down" : "up", response.status, ms, missing ? "phrase missing" : "", response, raw);
  }

  return httpRow(job, current.href, "up", response.status, ms, "", response);
}

function portRow(job, host, port, state, ms, note) {
  const result = row(job, state, null, ms, note);
  if (state !== "down") return result;
  const where = port >= 1 && port <= 65535 ? host + ":" + port : host;
  result.request = { method: "TCP", url: where, headers: {} };
  result.response = { status: null, headers: {}, body: "" };
  return result;
}

async function httpRow(job, url, state, code, ms, note, response, body) {
  const result = row(job, state, code, ms, note);
  const keep = state === "down" || state === "answered" || (state === "up" && ms != null && ms >= 2000);
  let text = body;
  if (response && text === undefined && keep && textLike(response.headers.get("content-type"))) {
    text = await readLimited(response, EXCHANGE_BODY);
  } else if (response && text === undefined) {
    await dropBody(response);
    text = "";
  }
  if (!keep) return result;
  result.request = {
    method: "GET",
    url: String(url || job.url || ""),
    headers: { "User-Agent": "Atalaya", Accept: "*/*" },
  };
  result.response = {
    status: code,
    headers: response ? headerMap(response) : {},
    body: String(text || "").slice(0, EXCHANGE_BODY),
  };
  return result;
}

function textLike(type) {
  type = String(type || "").toLowerCase();
  if (!type) return true;
  return type.includes("json") || type.includes("text") || type.includes("xml") || type.includes("javascript") || type.includes("svg") || type.includes("html");
}

function headerMap(response) {
  const headers = {};
  let count = 0;
  response.headers.forEach((value, key) => {
    if (count >= 40) return;
    const name = String(key || "").slice(0, 80);
    if (!name || headers[name]) return;
    headers[name] = String(value || "").slice(0, 300);
    count += 1;
  });
  return headers;
}

async function dropBody(response) {
  if (response.body) {
    try { await response.body.cancel(); } catch { /* already consumed */ }
  }
}

function codeExcluded(job, status) {
  const list = Array.isArray(job.exclude) ? job.exclude : [];
  return list.some((code) => Number(code) === status);
}

function codeAllowed(job, status) {
  const list = Array.isArray(job.success) ? job.success : [];
  const picked = list.filter((code) => Number.isInteger(Number(code)) && Number(code) >= 100 && Number(code) <= 599);
  if (!picked.length) return status >= 200 && status < 300;
  return picked.some((code) => Number(code) === status);
}

function looksLikeApi(type) {
  type = String(type || "").toLowerCase();
  if (!type) return true;
  if (type.includes("json") || type.includes("xml") || type.includes("text/plain")) return true;
  if (type.includes("text/csv") || type.includes("grpc") || type.includes("octet-stream")) return true;
  return false;
}

async function readLimited(response, limit) {
  const cap = limit || BODY_LIMIT;
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (size < cap) {
      const step = await reader.read();
      if (step.done) break;
      size += step.value.byteLength;
      chunks.push(step.value);
    }
  } finally {
    try { await reader.cancel(); } catch { /* already done */ }
  }
  const bytes = new Uint8Array(Math.min(size, cap));
  let offset = 0;
  for (const chunk of chunks) {
    const take = Math.min(chunk.byteLength, bytes.length - offset);
    if (take <= 0) break;
    bytes.set(chunk.subarray(0, take), offset);
    offset += take;
  }
  return new TextDecoder().decode(bytes);
}
