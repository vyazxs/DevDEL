const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

function loadDotEnv(filePath) {
  let contents;
  try {
    contents = fs.readFileSync(filePath, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }

  for (const [index, rawLine] of contents.split(/\r?\n/).entries()) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const assignment = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!assignment) throw new Error(`Invalid .env entry on line ${index + 1}.`);

    const [, key] = assignment;
    let value = assignment[2].trim();
    const quote = value[0];
    if (quote === '"' || quote === "'" || quote === "`") {
      if (value.at(-1) !== quote) throw new Error(`Unclosed quote in .env entry on line ${index + 1}.`);
      value = value.slice(1, -1);
      if (quote === '"') value = value.replace(/\\n/g, "\n").replace(/\\r/g, "\r").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
    } else {
      value = value.replace(/\s+#.*$/, "").trim();
    }

    if (process.env[key] === undefined) process.env[key] = value;
  }
}

loadDotEnv(path.join(__dirname, ".env"));

const PORT = Number(process.env.PORT || 3000);
const CLIENT_ID = process.env.DISCORD_CLIENT_ID;
const CLIENT_SECRET = process.env.DISCORD_CLIENT_SECRET;
const OWNER_ID = process.env.DISCORD_OWNER_ID;
const PUBLIC_ORIGIN = process.env.PUBLIC_ORIGIN ||
  process.env.RENDER_EXTERNAL_URL ||
  (process.env.RENDER_EXTERNAL_HOSTNAME ? `https://${process.env.RENDER_EXTERNAL_HOSTNAME}` : `http://localhost:${PORT}`);
const CALLBACK_URL = `${PUBLIC_ORIGIN.replace(/\/$/, "")}/auth/callback`;
const COOKIE_SECURE = PUBLIC_ORIGIN.startsWith("https://");
const PUBLIC_DIR = path.join(__dirname, "public");
const WEBHOOK_STORE = process.env.WEBHOOK_STORE_PATH || path.join(__dirname, ".devdel-webhooks.json");
const sessions = new Map();
const oauthStates = new Map();
const BROADCAST_COOLDOWN_MS = 60_000;
let lastBroadcastAt = 0;

function loadWebhooks() {
  try {
    const saved = JSON.parse(fs.readFileSync(WEBHOOK_STORE, "utf8"));
    if (!Array.isArray(saved) ||
      saved.some((entry) => !entry || typeof entry.id !== "string" ||
        typeof entry.name !== "string" || typeof entry.url !== "string" ||
        !/^https:\/\/discord\.com\/api\/webhooks\/\d+\/[A-Za-z0-9._-]+\/?$/.test(entry.url))) {
      throw new Error("Webhook store has an invalid format.");
    }
    fs.chmodSync(WEBHOOK_STORE, 0o600);
    return new Map(saved.map((entry) => [entry.id, entry]));
  } catch (error) {
    if (error.code === "ENOENT") return new Map();
    throw new Error(`Could not load the webhook store: ${error.message}`);
  }
}

const webhooks = loadWebhooks();

function persistWebhooks() {
  const temporaryPath = `${WEBHOOK_STORE}.${process.pid}.tmp`;
  fs.writeFileSync(temporaryPath, JSON.stringify(Array.from(webhooks.values())), { mode: 0o600 });
  fs.chmodSync(temporaryPath, 0o600);
  fs.renameSync(temporaryPath, WEBHOOK_STORE);
}

const mimeTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
};

function sendJson(res, status, data) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(JSON.stringify(data));
}

function cookieOptions(maxAge) {
  return `Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${COOKIE_SECURE ? "; Secure" : ""}`;
}

function readCookie(req, name) {
  const cookies = req.headers.cookie || "";
  const entry = cookies.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  return entry ? decodeURIComponent(entry.slice(name.length + 1)) : null;
}

function getSession(req) {
  const id = readCookie(req, "devdel_session");
  return id ? sessions.get(id) : null;
}

function sessionCookie(res, id) {
  res.setHeader("Set-Cookie", `devdel_session=${encodeURIComponent(id)}; ${cookieOptions(60 * 60 * 24 * 7)}`);
}

function clearSessionCookie(res) {
  res.setHeader("Set-Cookie", `devdel_session=; ${cookieOptions(0)}`);
}

function requestBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 32_768) {
        reject(new Error("Request body is too large."));
        req.destroy();
      }
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(body || "{}"));
      } catch {
        reject(new Error("Invalid JSON request."));
      }
    });
    req.on("error", reject);
  });
}

function sameOrigin(req) {
  const origin = req.headers.origin;
  return !origin || origin === new URL(PUBLIC_ORIGIN).origin;
}

function sessionApi(req, res) {
  if (!sameOrigin(req)) {
    sendJson(res, 403, { error: "Request origin was not accepted." });
    return null;
  }
  const session = getSession(req);
  if (!session) {
    sendJson(res, 401, { error: "Please log in with Discord first." });
    return null;
  }
  if (session.user.id !== OWNER_ID) {
    sendJson(res, 403, { error: "Only the configured dashboard owner can use this panel." });
    return null;
  }
  const csrf = req.headers["x-csrf-token"];
  if (req.method !== "GET" && csrf !== session.csrfToken) {
    sendJson(res, 403, { error: "Your session expired. Refresh and try again." });
    return null;
  }
  return session;
}

function safeWebhookUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      url.hostname === "discord.com" &&
      /^\/api\/webhooks\/\d+\/[A-Za-z0-9._-]+\/?$/.test(url.pathname);
  } catch {
    return false;
  }
}

function normalizeWebhookUrl(value) {
  const url = new URL(value);
  return `${url.origin}${url.pathname.replace(/\/$/, "")}`;
}

function cleanText(value, maxLength) {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

function validHttpsUrl(value) {
  if (!value) return true;
  try {
    const url = new URL(value);
    return url.protocol === "https:";
  } catch {
    return false;
  }
}

async function handleSend(req, res, session) {
  const data = await requestBody(req);
  const content = cleanText(data.content, 2000);
  const author = cleanText(data.author, 256);
  const title = cleanText(data.title, 256);
  const source = cleanText(data.source, 2048);
  const description = cleanText(data.description, 4096);
  const image = cleanText(data.image, 2048);
  const footer = cleanText(data.footer, 2048);
  const colorInput = cleanText(data.color, 7);
  const color = /^#[\da-fA-F]{6}$/.test(colorInput) ? Number.parseInt(colorInput.slice(1), 16) : 0xffffff;
  const configured = Array.from(webhooks.values());
  const embedTextLength = author.length + title.length + description.length + footer.length;

  if (!configured.length) {
    sendJson(res, 400, { error: "Connect at least one webhook in Setup before sending." });
    return;
  }
  if (source && !title) {
    sendJson(res, 400, { error: "Add a title to make the source link clickable." });
    return;
  }
  if (!content && !author && !title && !description && !image && !footer) {
    sendJson(res, 400, { error: "Add a message or at least one embed detail before sending." });
    return;
  }
  if (embedTextLength > 6000) {
    sendJson(res, 400, { error: "The combined embed text must be 6,000 characters or fewer." });
    return;
  }
  if (!validHttpsUrl(image) || !validHttpsUrl(source)) {
    sendJson(res, 400, { error: "Image and source URLs must use HTTPS." });
    return;
  }
  if (Date.now() - lastBroadcastAt < BROADCAST_COOLDOWN_MS) {
    const seconds = Math.ceil((BROADCAST_COOLDOWN_MS - (Date.now() - lastBroadcastAt)) / 1000);
    sendJson(res, 429, { error: `Please wait ${seconds} seconds before sending another broadcast.` });
    return;
  }

  lastBroadcastAt = Date.now();
  const payload = { allowed_mentions: { parse: [] } };
  if (content) payload.content = content;
  if (author || title || description || image || footer) {
    const embed = { color, timestamp: new Date().toISOString() };
    if (author) embed.author = { name: author };
    if (title) embed.title = title;
    if (source) embed.url = source;
    if (description) embed.description = description;
    if (image) embed.image = { url: image };
    if (footer) embed.footer = { text: footer };
    payload.embeds = [embed];
  }

  const results = new Array(configured.length);
  let nextWebhook = 0;
  const workerCount = Math.min(10, configured.length);
  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (nextWebhook < configured.length) {
      const index = nextWebhook++;
      const webhook = configured[index];
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10_000);
      try {
        const response = await fetch(webhook.url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
        results[index] = { id: webhook.id, name: webhook.name, ok: response.ok };
      } catch {
        results[index] = { id: webhook.id, name: webhook.name, ok: false };
      } finally {
        clearTimeout(timeout);
      }
    }
  }));
  sendJson(res, 200, { results, user: session.user.username });
}

async function handleApi(req, res, url) {
  const session = sessionApi(req, res);
  if (!session) return;

  if (url.pathname === "/api/me" && req.method === "GET") {
    sendJson(res, 200, {
      user: session.user,
      csrfToken: session.csrfToken,
      webhooks: Array.from(webhooks.values()).map(({ id, name }) => ({ id, name })),
    });
    return;
  }

  if (url.pathname === "/api/webhooks" && req.method === "DELETE") {
    const previous = new Map(webhooks);
    webhooks.clear();
    try {
      persistWebhooks();
    } catch (error) {
      for (const [id, webhook] of previous) webhooks.set(id, webhook);
      throw error;
    }
    sendJson(res, 200, { webhooks: [] });
    return;
  }

  if (url.pathname === "/api/webhooks" && req.method === "POST") {
    const data = await requestBody(req);
    const submittedUrl = cleanText(data.url, 2048);
    if (!safeWebhookUrl(submittedUrl)) {
      sendJson(res, 400, { error: "Enter a valid Discord webhook URL (https://discord.com/api/webhooks/…)."});
      return;
    }
    const webhookUrl = normalizeWebhookUrl(submittedUrl);
    if (Array.from(webhooks.values()).some((webhook) => normalizeWebhookUrl(webhook.url) === webhookUrl)) {
      sendJson(res, 409, { error: "This webhook is already connected." });
      return;
    }
    const id = crypto.randomUUID();
    const connectedNames = new Set(Array.from(webhooks.values(), (webhook) => webhook.name));
    let number = webhooks.size + 1;
    while (connectedNames.has(`Discord webhook ${number}`)) number += 1;
    webhooks.set(id, { id, name: `Discord webhook ${number}`, url: webhookUrl });
    try {
      persistWebhooks();
    } catch (error) {
      webhooks.delete(id);
      throw error;
    }
    sendJson(res, 201, { webhooks: Array.from(webhooks.values()).map(({ id: key, name: label }) => ({ id: key, name: label })) });
    return;
  }

  const deleteMatch = url.pathname.match(/^\/api\/webhooks\/([0-9a-f-]+)$/i);
  if (deleteMatch && req.method === "DELETE") {
    if (!webhooks.has(deleteMatch[1])) {
      sendJson(res, 404, { error: "Webhook not found." });
      return;
    }
    const removed = webhooks.get(deleteMatch[1]);
    webhooks.delete(deleteMatch[1]);
    try {
      persistWebhooks();
    } catch (error) {
      webhooks.set(removed.id, removed);
      throw error;
    }
    sendJson(res, 200, { webhooks: Array.from(webhooks.values()).map(({ id, name }) => ({ id, name })) });
    return;
  }

  if (url.pathname === "/api/send" && req.method === "POST") {
    await handleSend(req, res, session);
    return;
  }

  sendJson(res, 404, { error: "Not found." });
}

function redirect(res, location, cookies = []) {
  res.writeHead(302, { Location: location, "Cache-Control": "no-store", "Set-Cookie": cookies });
  res.end();
}

async function handleOAuthCallback(req, res, url) {
  const state = url.searchParams.get("state");
  const expectedState = readCookie(req, "devdel_oauth_state");
  const validState = Boolean(state && expectedState && state === expectedState && oauthStates.has(state));
  if (!validState || url.searchParams.has("error")) {
    redirect(res, "/?login=failed", [`devdel_oauth_state=; ${cookieOptions(0)}`]);
    return;
  }
  oauthStates.delete(state);
  try {
    const tokenResponse = await fetch("https://discord.com/api/oauth2/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: CLIENT_ID,
        client_secret: CLIENT_SECRET,
        grant_type: "authorization_code",
        code: url.searchParams.get("code") || "",
        redirect_uri: CALLBACK_URL,
      }),
    });
    if (!tokenResponse.ok) throw new Error("Discord token exchange failed.");
    const token = await tokenResponse.json();
    const userResponse = await fetch("https://discord.com/api/users/@me", {
      headers: { Authorization: `Bearer ${token.access_token}` },
    });
    if (!userResponse.ok) throw new Error("Discord user lookup failed.");
    const user = await userResponse.json();
    if (user.id !== OWNER_ID) {
      redirect(res, "/?login=denied", [
        `devdel_oauth_state=; ${cookieOptions(0)}`,
        `devdel_session=; ${cookieOptions(0)}`,
      ]);
      return;
    }
    const sessionId = crypto.randomBytes(32).toString("base64url");
    const csrfToken = crypto.randomBytes(32).toString("base64url");
    sessions.set(sessionId, {
      csrfToken,
      user: { id: user.id, username: user.global_name || user.username, avatar: user.avatar },
    });
    redirect(res, "/?loading=1", [
      `devdel_session=${encodeURIComponent(sessionId)}; ${cookieOptions(60 * 60 * 24 * 7)}`,
      `devdel_oauth_state=; ${cookieOptions(0)}`,
    ]);
  } catch (error) {
    console.error(error.message);
    redirect(res, "/?login=failed", [
      `devdel_oauth_state=; ${cookieOptions(0)}`,
      `devdel_session=; ${cookieOptions(0)}`,
    ]);
  }
}

function serveStatic(req, res, url) {
  const pathname = url.pathname === "/" ? "/index.html" : decodeURIComponent(url.pathname);
  const filePath = path.resolve(PUBLIC_DIR, `.${pathname}`);
  if (!filePath.startsWith(`${PUBLIC_DIR}${path.sep}`)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }
  fs.readFile(filePath, (error, content) => {
    if (error) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    res.writeHead(200, {
      "Content-Type": mimeTypes[path.extname(filePath)] || "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "Content-Security-Policy": "default-src 'self'; img-src 'self' https://files.catbox.moe https://cdn.discordapp.com https:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self' https://discord.com",
    });
    res.end(content);
  });
}

const server = http.createServer(async (req, res) => {
  let url;
  try {
    url = new URL(req.url, PUBLIC_ORIGIN);
    if (url.pathname === "/auth/login" && req.method === "GET") {
      if (!CLIENT_ID || !CLIENT_SECRET || !OWNER_ID) {
        redirect(res, "/?login=not-configured");
        return;
      }
      const state = crypto.randomBytes(24).toString("base64url");
      oauthStates.set(state, Date.now());
      const authorization = new URL("https://discord.com/oauth2/authorize");
      authorization.search = new URLSearchParams({
        client_id: CLIENT_ID,
        response_type: "code",
        redirect_uri: CALLBACK_URL,
        scope: "identify",
        state,
      }).toString();
      res.writeHead(302, {
        Location: authorization.toString(),
        "Set-Cookie": `devdel_oauth_state=${encodeURIComponent(state)}; ${cookieOptions(600)}`,
        "Cache-Control": "no-store",
      });
      res.end();
      return;
    }
    if (url.pathname === "/auth/callback" && req.method === "GET") {
      if (!CLIENT_ID || !CLIENT_SECRET || !OWNER_ID) {
        redirect(res, "/?login=not-configured");
        return;
      }
      await handleOAuthCallback(req, res, url);
      return;
    }
    if (url.pathname === "/auth/logout" && req.method === "POST") {
      const sessionId = readCookie(req, "devdel_session");
      if (sessionId) sessions.delete(sessionId);
      clearSessionCookie(res);
      res.writeHead(303, { Location: "/" });
      res.end();
      return;
    }
    if (url.pathname.startsWith("/api/")) {
      await handleApi(req, res, url);
      return;
    }
    serveStatic(req, res, url);
  } catch (error) {
    console.error(error.message);
    if (!res.headersSent) sendJson(res, 500, { error: "Something went wrong. Please try again." });
  }
});

server.listen(PORT, () => {
  console.log(`DevDEL dashboard running at ${PUBLIC_ORIGIN}`);
});
