import postgres from "postgres";

const REGIONS = [
  ["frankfurt", "FRANKFURT_URL"],
  ["capetown", "CAPETOWN_URL"],
  ["singapore", "SINGAPORE_URL"],
  ["sydney", "SYDNEY_URL"],
];

export default {
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(runTick(env));
    ctx.waitUntil(runAgain(env));
  },

  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method !== "POST" || url.pathname !== "/tick") {
      return new Response("Not found", { status: 404 });
    }
    if (!bearerOk(request, env.PROBE_TOKEN)) {
      return new Response("Unauthorized", { status: 401 });
    }
    ctx.waitUntil(runTick(env));
    return Response.json({ ok: true });
  },
};

// Cloudflare cron cannot fire faster than once a minute.
// The second pass is what makes a 30 second monitor possible. A 60 second monitor stays quiet on the in between pass.
async function runAgain(env) {
  await scheduler.wait(30000);
  await runTick(env);
}

async function runTick(env) {
  if (!env.HYPERDRIVE || !env.HYPERDRIVE.connectionString) {
    console.error("Hyperdrive is not configured.");
    return;
  }

  const sql = openDb(env);

  let due = [];
  try {
    const locked = await sql`
      UPDATE observer_lock
      SET locked_until = NOW() + INTERVAL '25 seconds'
      WHERE id = 1
        AND locked_until < NOW()
      RETURNING id
    `;
    if (!locked.length) return;
    try {
      due = await selectDue(sql, true);
    } catch (error) {
      if (!missingExclude(error)) throw error;
      due = await selectDue(sql, false);
    }
  } catch (error) {
    if (missingTable(error)) {
      console.error("monitors table is missing. The check schema has not been applied.");
      return;
    }
    console.error(error);
    return;
  } finally {
    await sql.end({ timeout: 5 });
  }

  const rows = await collect(env, due);
  if (!rows.length) return;

  const write = openDb(env);
  try {
    const ids = [...new Set(rows.map((row) => row.monitor_id))];
    const previousRows = await write`
      SELECT DISTINCT ON (monitor_id)
        monitor_id::text AS monitor_id, state, ms
      FROM check_results
      WHERE monitor_id::text IN ${write(ids)}
      ORDER BY monitor_id, checked_at DESC
    `;
    await write`
      INSERT INTO check_results ${write(rows, "monitor_id", "region", "state", "http_code", "ms", "note")}
    `;
    await recordActivity(env, write, rows, previousRows);
  } catch (error) {
    console.error(error);
  } finally {
    await write.end({ timeout: 5 });
  }
}

function openDb(env) {
  return postgres(env.HYPERDRIVE.connectionString, {
    max: 1,
    fetch_types: false,
  });
}

function selectDue(sql, withExclude) {
  const exclude = withExclude ? sql`m.exclude` : sql`NULL`;
  const successCodes = withExclude ? sql`m.success_codes` : sql`NULL`;
  return sql`
    SELECT m.id, m.url, m.kind, m.phrase, m.port, ${exclude} AS exclude, ${successCodes} AS success_codes, u.region
    FROM monitors m
    CROSS JOIN LATERAL unnest(m.regions) AS u(region)
    WHERE m.paused = FALSE
      AND u.region IN ('frankfurt', 'capetown', 'singapore', 'sydney')
      AND NOT EXISTS (
        SELECT 1
        FROM check_results c
        WHERE c.monitor_id = m.id
          AND c.region = u.region
          AND c.checked_at > NOW() - (m.interval_ms * INTERVAL '1 millisecond')
      )
    ORDER BY (
      SELECT COALESCE(MAX(c.checked_at), TIMESTAMPTZ 'epoch')
      FROM check_results c
      WHERE c.monitor_id = m.id
        AND c.region = u.region
    ) ASC
    LIMIT 80
  `;
}

function missingExclude(error) {
  if (!error || error.code !== "42703") return false;
  const message = String(error.message || "");
  return message.includes("exclude") || message.includes("success_codes");
}

function missingTable(error) {
  if (!error) return false;
  if (error.code === "42P01") return true;
  const message = String(error.message || "");
  return message.includes("does not exist") && (message.includes("monitors") || message.includes("check_results") || message.includes("observer_lock"));
}

async function collect(env, due) {
  const grouped = new Map();
  for (const job of due) {
    const region = String(job.region || "");
    if (!grouped.has(region)) grouped.set(region, []);
    grouped.get(region).push(job);
  }

  const batches = REGIONS.map(async ([region, key]) => {
    const jobs = grouped.get(region) || [];
    const origin = workerOrigin(env[key]);
    if (!jobs.length || !origin || !env.PROBE_TOKEN) return [];
    try {
      return await askRegion(env, origin, region, jobs);
    } catch (error) {
      console.error(region, error && error.message ? error.message : error);
      return [];
    }
  });

  return (await Promise.all(batches)).flat();
}

function workerOrigin(value) {
  if (!value || String(value).includes(".example.workers.dev")) return "";
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return "";
    return url.origin;
  } catch {
    return "";
  }
}

async function askRegion(env, origin, region, jobs) {
  const response = await fetch(origin + "/check", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.PROBE_TOKEN}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      jobs: jobs.map((job) => ({
        id: job.id,
        url: job.url,
        kind: job.kind,
        phrase: job.phrase || "",
        port: Number(job.port) || 0,
        exclude: cleanExclude(job.exclude),
        success: cleanExclude(job.success_codes),
      })),
    }),
    signal: AbortSignal.timeout(25000),
  });
  if (!response.ok) throw new Error("region " + response.status);
  const payload = await response.json();
  const list = payload && Array.isArray(payload.results) ? payload.results : [];
  const wanted = new Map(jobs.map((job) => [String(job.id), true]));
  const rows = [];
  for (const item of list) {
    const id = String(item && item.id || "");
    if (!wanted.has(id)) continue;
    wanted.delete(id);
    rows.push({
      monitor_id: id,
      region,
      state: cleanState(item.state),
      http_code: cleanCode(item.code),
      ms: cleanMs(item.ms),
      note: String(item.note || "").slice(0, 120),
      probe_ip: cleanIp(payload && payload.ip),
      exchange: cleanExchange(item),
    });
  }
  return rows;
}

function cleanExclude(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const item of value) {
    const code = Number(item);
    if (!Number.isInteger(code) || code < 100 || code > 599) continue;
    if (!out.includes(code)) out.push(code);
  }
  return out;
}

function cleanState(value) {
  if (value === "up" || value === "down" || value === "answered") return value;
  return "down";
}

function cleanCode(value) {
  const code = Number(value);
  if (!Number.isInteger(code) || code < 100 || code > 599) return null;
  return code;
}

function cleanMs(value) {
  const ms = Number(value);
  if (!Number.isFinite(ms) || ms < 0) return null;
  return Math.min(120000, Math.round(ms));
}

const PLACES = {
  frankfurt: "Frankfurt, Germany",
  capetown: "Cape Town, South Africa",
  singapore: "Singapore",
  sydney: "Sydney, Australia",
};

const HTTP_REASON = {
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  408: "Request Timeout",
  409: "Conflict",
  410: "Gone",
  429: "Too Many Requests",
  500: "Internal Server Error",
  502: "Bad Gateway",
  503: "Service Unavailable",
  504: "Gateway Timeout",
};

async function recordActivity(env, write, rows, previousRows) {
  try {
    const ids = [...new Set(rows.map((row) => row.monitor_id))];
    const people = await loadPeople(write, ids);
    const open = new Map(previousRows.map((row) => [String(row.monitor_id), isBad(row)]));
    const grouped = new Map();
    for (const row of rows) {
      const id = String(row.monitor_id);
      if (!grouped.has(id)) grouped.set(id, []);
      grouped.get(id).push(row);
    }

    const events = [];
    const notices = [];
    for (const [id, list] of grouped) {
      let incidentOpen = open.get(id) === true;
      for (const row of list) {
        const bad = isBad(row);
        if (!bad) {
          incidentOpen = false;
          continue;
        }
        const kind = incidentOpen ? "confirm" : "detect";
        incidentOpen = true;
        const title = activityTitle(row, kind);
        const exchange = row.exchange || emptyExchange();
        events.push({
          monitor_id: id,
          kind,
          title,
          status: "",
          region: row.region,
          probe_ip: row.probe_ip || "",
          request_url: exchange.request_url,
          request_headers: exchange.request_headers,
          response_status: exchange.response_status,
          response_headers: exchange.response_headers,
          response_body: exchange.response_body,
        });
        if (kind === "detect") notices.push({ id, title, person: people.get(id) });
      }
    }

    if (events.length) {
      try {
        await write`
          INSERT INTO incident_activity ${write(events, "monitor_id", "kind", "title", "status", "region", "probe_ip", "request_url", "request_headers", "response_status", "response_headers", "response_body")}
        `;
      } catch (error) {
        if (!missingColumn(error)) throw error;
        await write`
          INSERT INTO incident_activity ${write(events, "monitor_id", "kind", "title", "status", "region", "probe_ip")}
        `;
      }
    }

    const emails = [];
    for (const notice of notices) {
      const sent = await sendIncidentMail(env, notice);
      if (!sent.attempted) continue;
      emails.push({
        monitor_id: notice.id,
        kind: "email",
        title: "Email sent to " + sent.name,
        status: sent.ok ? "SUCCESS" : "FAILED",
        region: "",
        probe_ip: "",
      });
    }
    if (emails.length) {
      await write`
        INSERT INTO incident_activity ${write(emails, "monitor_id", "kind", "title", "status", "region", "probe_ip")}
      `;
    }
  } catch (error) {
    if (missingActivity(error)) return;
    console.error(error);
  }
}

async function loadPeople(write, ids) {
  try {
    const list = await write`
      SELECT m.id::text AS id, m.name, m.url, m.notify, u.email,
        COALESCE(u.given_name, '') AS given_name,
        COALESCE(u.family_name, '') AS family_name
      FROM monitors m
      INNER JOIN users u ON u.id = m.user_id
      WHERE m.id::text IN ${write(ids)}
    `;
    return new Map(list.map((row) => [String(row.id), row]));
  } catch (error) {
    if (!error || error.code !== "42703") throw error;
    const list = await write`
      SELECT m.id::text AS id, m.name, m.url, m.notify, u.email,
        '' AS given_name, '' AS family_name
      FROM monitors m
      INNER JOIN users u ON u.id = m.user_id
      WHERE m.id::text IN ${write(ids)}
    `;
    return new Map(list.map((row) => [String(row.id), row]));
  }
}

async function sendIncidentMail(env, notice) {
  const person = notice.person;
  const name = personName(person);
  if (!person || String(person.notify || "email") !== "email" || !person.email || !name) {
    return { attempted: false, ok: false, name };
  }
  if (!env.CF_ACCOUNT_ID || !env.CF_API_TOKEN || !env.CF_FROM_EMAIL) {
    return { attempted: false, ok: false, name };
  }
  try {
    const response = await fetch(
      "https://api.cloudflare.com/client/v4/accounts/" + encodeURIComponent(env.CF_ACCOUNT_ID) + "/email/sending/send",
      {
        method: "POST",
        headers: {
          Authorization: "Bearer " + env.CF_API_TOKEN,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          to: person.email,
          from: env.CF_FROM_EMAIL,
          subject: person.name + " is down",
          text: person.name + " is down.\n" + person.url + "\n" + notice.title,
        }),
        signal: AbortSignal.timeout(12000),
      }
    );
    const payload = await response.json().catch(() => null);
    const ok = response.ok && payload && payload.success === true;
    return { attempted: true, ok, name };
  } catch (error) {
    console.error(error);
    return { attempted: true, ok: false, name };
  }
}

function personName(person) {
  if (!person) return "";
  const name = [person.given_name, person.family_name].map((part) => String(part || "").trim()).filter(Boolean).join(" ");
  if (name) return name.slice(0, 120);
  const email = String(person.email || "").trim();
  const at = email.indexOf("@");
  return (at > 0 ? email.slice(0, at) : email).slice(0, 120);
}

function isBad(row) {
  if (!row) return false;
  if (row.state === "down" || row.state === "answered") return true;
  return row.state === "up" && row.ms != null && Number(row.ms) >= 2000;
}

function activityTitle(row, kind) {
  const place = PLACES[row.region] || row.region || "an unknown region";
  const tail = row.probe_ip ? ": " + row.probe_ip : "";
  if (kind === "recover") return "Up confirmed by " + place + tail;
  const verb = kind === "detect" ? "detected" : "confirmed";
  return reasonText(row) + " " + verb + " by " + place + tail;
}

function reasonText(row) {
  if (row.state === "answered" || (row.state === "up" && row.ms != null && Number(row.ms) >= 2000)) return "Slow response";
  const code = Number(row.http_code);
  if (HTTP_REASON[code]) return code + " " + HTTP_REASON[code];
  if (Number.isInteger(code) && code >= 100 && code <= 599) return String(code);
  if (row.note === "timed out") return "Request timed out";
  if (row.note === "closed") return "Port closed";
  if (row.note === "phrase missing") return "Keyword missing";
  if (row.note === "excluded") return "Excluded status";
  if (row.note === "unexpected status") return "Unexpected status";
  return "No response";
}

function cleanIp(value) {
  const ip = String(value || "").trim();
  if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(ip)) {
    const ok = ip.split(".").every((part) => Number(part) <= 255);
    return ok ? ip : "";
  }
  if (ip.includes(":") && /^[0-9a-f:]+$/i.test(ip) && ip.length <= 64) return ip;
  return "";
}

function emptyExchange() {
  return {
    request_url: "",
    request_headers: "",
    response_status: null,
    response_headers: "",
    response_body: "",
  };
}

function cleanExchange(item) {
  const request = item && item.request;
  const response = item && item.response;
  if (!request || typeof request !== "object") return emptyExchange();
  const method = request.method === "TCP" ? "TCP" : "GET";
  return {
    request_url: String(request.url || "").slice(0, 2000),
    request_headers: JSON.stringify({
      method,
      headers: cleanHeaders(request.headers),
    }),
    response_status: cleanCode(response && response.status),
    response_headers: JSON.stringify(cleanHeaders(response && response.headers)),
    response_body: String(response && response.body || "").slice(0, 8000),
  };
}

function cleanHeaders(value) {
  const headers = {};
  if (!value || typeof value !== "object") return headers;
  for (const [key, raw] of Object.entries(value)) {
    const name = String(key || "").slice(0, 80);
    if (!name || Object.prototype.hasOwnProperty.call(headers, name)) continue;
    if (Object.keys(headers).length >= 40) break;
    headers[name] = String(raw ?? "").slice(0, 300);
  }
  return headers;
}

function missingColumn(error) {
  return !!error && error.code === "42703";
}

function missingActivity(error) {
  if (!error) return false;
  if (error.code === "42P01") return true;
  const message = String(error.message || "");
  return message.includes("incident_activity") && message.includes("does not exist");
}

function bearerOk(request, token) {
  const expected = `Bearer ${token || ""}`;
  const header = request.headers.get("Authorization") || "";
  if (!token || header.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i += 1) {
    diff |= expected.charCodeAt(i) ^ header.charCodeAt(i);
  }
  return diff === 0;
}
