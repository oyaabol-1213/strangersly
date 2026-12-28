import "dotenv/config";
import express from "express";
import http from "node:http";
import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import bcrypt from "bcryptjs";
import { Server } from "socket.io";
import db from "./db.js";
import { authRequired, makeAdminToken, makeToken, socketUser, adminTokenRequired } from "./auth.js";

const app = express();
const server = http.createServer(app);
const origin = process.env.CLIENT_ORIGIN || "http://localhost:5173";
const allowedOrigins = new Set(origin.split(",").map(v => v.trim()).filter(Boolean));
app.disable("x-powered-by");
app.set("trust proxy", Number(process.env.TRUST_PROXY_HOPS || (process.env.NODE_ENV === "production" ? 1 : 0)));
const adminIds = () => new Set((process.env.ADMIN_USER_IDS || "").split(",").map(Number).filter(Boolean));
const recent = new Map(); // userId -> Set of partner ids (reportable)
app.use(helmet({ crossOriginEmbedderPolicy: false, contentSecurityPolicy: { directives: { imgSrc: ["'self'","data:","blob:"], mediaSrc: ["'self'","blob:"], connectSrc: ["'self'"] } } }));
app.use(cors({ origin: (requestOrigin, callback) => {
  if (!requestOrigin || allowedOrigins.has(requestOrigin)) return callback(null, true);
  return callback(new Error("Origin not allowed"));
}, credentials: true, methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"], allowedHeaders: ["Content-Type", "Authorization"] }));
app.use(express.json({ limit: "600kb", strict: true }));
// Render sits behind Cloudflare, which sets cf-connecting-ip to the visitor's address.
const clientIp = (headers, fallback) => (process.env.RENDER && (headers["cf-connecting-ip"] || String(headers["x-forwarded-for"] || "").split(",")[0].trim())) || fallback || "unknown";
const ipHash = ip => crypto.createHmac("sha256", process.env.JWT_SECRET || "local-dev").update(ip).digest("hex");
const bannedUntil = hash => db.prepare("SELECT until FROM ip_bans WHERE ip_hash=? AND until > ?").get(hash, new Date().toISOString())?.until;
const byIp = req => ipHash(clientIp(req.headers, req.ip));
const guests = new Map(); // guest id -> { ip, name }, kept so a partner who left can still be reported
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: "draft-7", legacyHeaders: false, message: { error: "Too many attempts. Please wait 15 minutes and try again." } });
const apiLimiter = rateLimit({ windowMs: 60 * 1000, limit: 60, keyGenerator: byIp, standardHeaders: "draft-7", legacyHeaders: false, message: { error: "Too many requests. Please slow down." } });
const reportLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 5, keyGenerator: byIp, standardHeaders: "draft-7", legacyHeaders: false, message: { error: "Report limit reached. Please try again later." } });
app.use("/api", apiLimiter);

const cleanUser = (u) => ({
  id: u.id, username: u.username, email: u.email,
  country: u.country || "", interests: Array.isArray(u.interests) ? u.interests : JSON.parse(u.interests || "[]"),
  isAdmin: adminIds().has(u.id),
  isSuspended: !!u.suspended_until && new Date(u.suspended_until).getTime() > Date.now()
});
const validText = (v, max = 120) => typeof v === "string" && v.trim().length > 0 && v.trim().length <= max;
const LANGUAGES = new Set(['English','Filipino','Japanese','Korean','Chinese','Spanish','French','German','Portuguese','Hindi','Arabic','Indonesian','Thai','Vietnamese','Malay']);
const REGIONS = new Set(['Southeast Asia','East Asia','South Asia','Europe','North America','South America','Oceania','Africa','Middle East']);
const COUNTRY_REGION = { Philippines:'Southeast Asia',Singapore:'Southeast Asia',Malaysia:'Southeast Asia',Indonesia:'Southeast Asia',Thailand:'Southeast Asia',Vietnam:'Southeast Asia',Japan:'East Asia','South Korea':'East Asia',China:'East Asia',India:'South Asia',Canada:'North America','United States':'North America','United Kingdom':'Europe',Australia:'Oceania' };

// Signed-in accounts seen in the last 45 seconds (the page checks in every 15s).
const lastSeen = new Map();
app.get("/api/online", (_req, res) => {
  res.json({ online: io.engine.clientsCount });
});
app.get("/api/health", (_req, res) => res.json({ ok: true, name: "Strangersly API" }));

app.post("/api/admin/login", authLimiter, (req, res) => {
  const configuredKey = process.env.ADMIN_SECRET_KEY;
  if (process.env.NODE_ENV === "production" && (!configuredKey || configuredKey.length < 32)) {
    return res.status(503).json({ error: "Administrator access is not configured." });
  }
  const suppliedKey = typeof req.body?.secretKey === "string" ? req.body.secretKey : "";
  const expectedKey = configuredKey || "local-development-admin-key-change-me";
  const suppliedHash = crypto.createHash("sha256").update(suppliedKey).digest();
  const expectedHash = crypto.createHash("sha256").update(expectedKey).digest();
  const matches = crypto.timingSafeEqual(suppliedHash, expectedHash);
  if (!matches) return res.status(401).json({ error: "Invalid administrator secret key." });
  res.json({ token: makeAdminToken() });
});

app.post("/api/auth/register", authLimiter, async (req, res) => {
  const { username, email, password, country = "", interests = [], language = 'English', adultConfirmed } = req.body || {};
  if (adultConfirmed !== true) return res.status(400).json({ error: "You must confirm that you are 18 or older." });
  if (!validText(username, 24) || !/^[a-zA-Z0-9_]{3,24}$/.test(username.trim()))
    return res.status(400).json({ error: "Username must be 3–24 characters using letters, numbers or underscores." });
  if (!validText(email, 160) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return res.status(400).json({ error: "Enter a valid email address." });
  if (typeof password !== "string" || password.length < 12 || password.length > 100)
    return res.status(400).json({ error: "Password must be at least 12 characters." });
  if (!LANGUAGES.has(language)) return res.status(400).json({ error: 'Choose a supported language.' });
  const safeInterests = Array.isArray(interests) ? interests.filter(x => typeof x === "string").slice(0, 12) : [];
  try {
    const hash = await bcrypt.hash(password, 12);
    const info = db.prepare("INSERT INTO users (username,email,password_hash,country,interests,language) VALUES (?,?,?,?,?,?)")
      .run(username.trim(), email.trim().toLowerCase(), hash, String(country).slice(0,80), JSON.stringify(safeInterests), language);
    const user = db.prepare("SELECT * FROM users WHERE id = ?").get(info.lastInsertRowid);
    res.status(201).json({ token: makeToken(user), user: cleanUser(user) });
  } catch (e) {
    res.status(409).json({ error: e.code === "SQLITE_CONSTRAINT_UNIQUE" ? "Username or email is already registered." : "Could not create account." });
  }
});

app.post("/api/auth/login", authLimiter, async (req, res) => {
  const { email, password } = req.body || {};
  if (!validText(email, 160) || typeof password !== "string")
    return res.status(400).json({ error: "Enter your email and password." });
  const user = db.prepare("SELECT * FROM users WHERE email = ? COLLATE NOCASE").get(email.trim());
  if (!user || !(await bcrypt.compare(password, user.password_hash)))
    return res.status(401).json({ error: "Incorrect email or password." });
  if (user.suspended_until && new Date(user.suspended_until).getTime() > Date.now()) return res.status(403).json({ error: "This account is temporarily restricted while a safety report is reviewed." });
  res.json({ token: makeToken(user), user: cleanUser(user) });
});

app.get("/api/me", authRequired, (req, res) => res.json({ user: cleanUser(req.user) }));

app.get("/api/admin/overview", adminTokenRequired, (_req, res) => {
  const users = db.prepare("SELECT COUNT(*) AS count FROM users").get().count;
  const openReports = db.prepare("SELECT COUNT(*) AS count FROM reports WHERE status IN ('open','needs_confirmation')").get().count;
  const suspended = db.prepare("SELECT COUNT(*) AS count FROM ip_bans WHERE until > ?").get(new Date().toISOString()).count;
  res.json({ users, openReports, suspended });
});
app.get("/api/admin/reports", adminTokenRequired, (_req, res) => {
  const reports = db.prepare(`SELECT id,reporter_id,reported_id,reason,details,evidence_file,status,created_at,
    'Guest' AS reporter_username, COALESCE(reported_name,'Guest') AS reported_username FROM reports
    ORDER BY CASE status WHEN 'needs_confirmation' THEN 0 WHEN 'open' THEN 1 ELSE 2 END, created_at DESC LIMIT 200`).all();
  res.json({ reports: reports.map(({evidence_file,...r}) => ({...r, hasEvidence: !!evidence_file})) });
});
app.get("/api/admin/reports/:id/evidence", adminTokenRequired, (req, res) => {
  const report = db.prepare('SELECT evidence_file FROM reports WHERE id=?').get(Number(req.params.id));
  if (!report?.evidence_file) return res.status(404).json({ error: 'No evidence attached.' });
  const evidenceDir = path.resolve(process.env.DB_DIR || 'data', 'evidence');
  const file = path.resolve(evidenceDir, report.evidence_file);
  if (!file.startsWith(evidenceDir + path.sep) || !fs.existsSync(file)) return res.status(404).json({ error: 'Evidence unavailable.' });
  res.setHeader('Cache-Control','no-store'); res.type('jpg'); res.sendFile(file);
});
app.post("/api/admin/reports/:id/resolve", adminTokenRequired, (req, res) => {
  const id = Number(req.params.id); const action = req.body?.action;
  if (!Number.isSafeInteger(id) || !['dismiss','confirm-ban'].includes(action)) return res.status(400).json({error:'Invalid review action.'});
  const report = db.prepare('SELECT reported_id, reported_ip FROM reports WHERE id=?').get(id);
  if (!report) return res.status(404).json({error:'Report not found.'});
  db.prepare("UPDATE reports SET status=?, reviewed_at=CURRENT_TIMESTAMP WHERE id=?").run(action === 'confirm-ban' ? 'actioned' : 'dismissed', id);
  if (action === 'confirm-ban' && report.reported_ip) {
    const until = new Date(Date.now() + 7 * 86400000).toISOString(); // one week
    db.prepare("INSERT INTO ip_bans (ip_hash,until) VALUES (?,?) ON CONFLICT(ip_hash) DO UPDATE SET until=excluded.until").run(report.reported_ip, until);
    for (const [socketId, u] of online) if (u.ip === report.reported_ip) kick(u.id, 'You are banned for one week for breaking the rules.');
  }
  res.json({ok:true, action});
});
app.post("/api/admin/users/:id/unsuspend", adminTokenRequired, (req,res)=>{ const id=Number(req.params.id); if(!Number.isSafeInteger(id)) return res.status(400).json({error:'Invalid user.'}); db.prepare('UPDATE users SET suspended_until=NULL WHERE id=?').run(id); res.json({ok:true}); });


app.put("/api/me/preferences", authRequired, (req, res) => {
  const { country = "", interests = [], language = req.user.language || 'English' } = req.body || {};
  if (!LANGUAGES.has(language)) return res.status(400).json({ error: 'Choose a supported language.' });
  const safeInterests = Array.isArray(interests) ? [...new Set(interests.filter(x => typeof x === "string").map(x => x.slice(0,30)))].slice(0,12) : [];
  db.prepare("UPDATE users SET country=?, interests=?, language=? WHERE id=?")
    .run(String(country).slice(0,80), JSON.stringify(safeInterests), language, req.user.id);
  const user = db.prepare("SELECT id,username,email,country,interests,language FROM users WHERE id=?").get(req.user.id);
  res.json({ user: cleanUser(user) });
});

app.post("/api/safety/block", (req, res) => {
  const target = Number(req.body.userId);
  if (!Number.isInteger(target) || target >= 0) return res.status(400).json({ error: "Invalid guest user." });
  db.prepare("INSERT OR IGNORE INTO blocks (blocker_id,blocked_id) VALUES (?,?)").run(0, target);
  res.json({ ok: true });
});

app.post("/api/safety/report", reportLimiter, (req, res) => {
  const target = Number(req.body.userId);
  const reason = String(req.body.reason || "").slice(0,80);
  const details = String(req.body.details || "").slice(0,1000);
  if (!Number.isInteger(target) || target >= 0 || !validText(reason,80))
    return res.status(400).json({ error: "Choose a valid report reason." });
  const me = online.get(String(req.body.socketId || ""));
  if (!me || !recent.get(me.id)?.has(target) || !guests.has(target))
    return res.status(403).json({ error: "You can only report someone you were matched with." });
  const evidence = typeof req.body.evidence === "string" ? req.body.evidence : "";
  let evidenceFile = null;
  if (evidence) {
    const match = evidence.match(/^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/);
    if (!match || match[1].length > 500000) return res.status(400).json({error:"Invalid or oversized report evidence."});
    const buffer = Buffer.from(match[1], 'base64');
    if (buffer.length > 375000 || buffer.length < 100) return res.status(400).json({error:"Invalid evidence size."});
    const evidenceDir = path.resolve(process.env.DB_DIR || 'data', 'evidence'); fs.mkdirSync(evidenceDir,{recursive:true});
    evidenceFile = `${Date.now()}-${crypto.randomUUID()}.jpg`; fs.writeFileSync(path.join(evidenceDir,evidenceFile),buffer,{flag:'wx',mode:0o600});
  }
  const highRisk = /sexual|nudity|underage|threats/i.test(reason);
  const tx = db.transaction(() => {
    db.prepare("INSERT INTO reports (reporter_id,reported_id,reason,details,evidence_file,status,reported_ip,reported_name) VALUES (?,?,?,?,?,?,?,?)")
      .run(0, target, reason, details, evidenceFile, highRisk ? 'needs_confirmation' : 'open', guests.get(target).ip, guests.get(target).name);
  }); tx();
  if (highRisk) kick(target, 'Your account is temporarily restricted while a safety report is reviewed.');
  res.json({ ok: true, temporarySafetyHold: highRisk });
});

const io = new Server(server, { cors: { origin: [...allowedOrigins], credentials: true }, maxHttpBufferSize: 1e5, perMessageDeflate: false });
const waiting = new Map();
const pendingMatchTimers = new Map(); // socketId -> { user, filters }
const online = new Map();  // socketId -> user
const partners = new Map(); // socketId -> socketId

function blockedEitherWay(a, b) {
  return !!db.prepare("SELECT 1 FROM blocks WHERE (blocker_id=? AND blocked_id=?) OR (blocker_id=? AND blocked_id=?)")
    .get(a, b, b, a);
}
function leaveQueue(socketId) { clearTimeout(pendingMatchTimers.get(socketId)); pendingMatchTimers.delete(socketId); waiting.delete(socketId); }
function kick(userId, message) {
  for (const [id, u] of online) if (u.id === userId) { io.to(id).emit('safety-hold', { message }); io.sockets.sockets.get(id)?.disconnect(true); }
}
function remember(a, b) { const s = recent.get(a) || new Set(); s.add(b); if (s.size > 20) s.delete(s.values().next().value); recent.set(a, s); }
function endPair(socketId, notify = true) {
  const other = partners.get(socketId);
  partners.delete(socketId);
  if (other) {
    partners.delete(other);
    if (notify && io.sockets.sockets.has(other)) io.to(other).emit("partner-left");
  }
}
function matches(candidate, seeker, filters) {
  if (!candidate || candidate.id === seeker.id || blockedEitherWay(candidate.id, seeker.id)) return false;
  if (filters.country && candidate.country !== filters.country) return false;
  if (filters.region && COUNTRY_REGION[candidate.country] !== filters.region) return false;
  if (filters.language && candidate.language !== filters.language) return false;
  if (filters.interests?.length) {
    const theirs = JSON.parse(candidate.interests || "[]");
    if (!filters.interests.some(i => theirs.includes(i))) return false;
  }
  return true;
}
function findMatch(socket, filters = {}) {
  const seeker = online.get(socket.id);
  if (!seeker) return;
  leaveQueue(socket.id);
  endPair(socket.id, false);
  for (const [candidateSocketId, entry] of waiting.entries()) {
    if (entry.filters.mode === filters.mode && matches(entry.user, seeker, filters) && matches(seeker, entry.user, entry.filters) && io.sockets.sockets.has(candidateSocketId)) {
      waiting.delete(candidateSocketId);
      partners.set(socket.id, candidateSocketId);
      partners.set(candidateSocketId, socket.id);
      remember(seeker.id, entry.user.id); remember(entry.user.id, seeker.id);
      io.to(socket.id).emit("matched", { partner: { id: entry.user.id, username: entry.user.username, country: entry.user.country } , initiator: true });
      io.to(candidateSocketId).emit("matched", { partner: { id: seeker.id, username: seeker.username, country: seeker.country }, initiator: false });
      return;
    }
  }
  waiting.set(socket.id, { user: seeker, filters });
  socket.emit("searching");
}
// Free accounts get 5 instant skips per 24 hours; after that each search waits 5 seconds.
const FREE_SKIPS = 5;
const skips = new Map(); // userId -> { count, since }
function skipsUsed(userId) { const e = skips.get(userId); return e && Date.now() - e.since < 86400000 ? e.count : 0; }
function countSkip(socket) {
  if (!partners.has(socket.id)) return; // only leaving a live match counts
  const count = skipsUsed(socket.user.ip);
  skips.set(socket.user.ip, { count: count + 1, since: count ? skips.get(socket.user.ip).since : Date.now() });
}
function scheduleMatch(socket, filters) {
  leaveQueue(socket.id);
  endPair(socket.id);
  findMatch(socket, filters);
}

io.use((socket, next) => {
  const originHeader = socket.handshake.headers.origin;
  if (originHeader && !allowedOrigins.has(originHeader)) return next(new Error("Origin not allowed"));
  const token = socket.handshake.auth?.token;
  const accountUser = token ? socketUser(token) : null;
  const user = accountUser || {
    id: -crypto.randomInt(1, 1000000000),
    username: `Guest${crypto.randomInt(1000, 9999)}`,
    country: "",
    interests: [],
    language: "English",
    suspended_until: null
  };
  if (user.suspended_until && new Date(user.suspended_until).getTime() > Date.now()) return next(new Error("Account restricted"));
  user.ip = ipHash(clientIp(socket.handshake.headers, socket.handshake.address));
  const until = bannedUntil(user.ip);
  if (until) return next(new Error(`You are banned until ${new Date(until).toUTCString()} for breaking the rules.`));
  guests.set(user.id, { ip: user.ip, name: user.username });
  if (guests.size > 20000) guests.delete(guests.keys().next().value);
  socket.user = user;
  next();
});
io.on("connection", socket => {
  kick(socket.user.id, "Signed in from another tab."); // one live connection per account
  online.set(socket.id, socket.user);
  const eventTimes = new Map();
  const permit = (name, max, interval) => {
    const now = Date.now();
    const previous = eventTimes.get(name) || [];
    const recent = previous.filter(t => now - t < interval);
    if (recent.length >= max) return false;
    recent.push(now); eventTimes.set(name, recent); return true;
  };
  socket.on("find-partner", filters => { if (!permit("match", 30, 60000)) return; scheduleMatch(socket, {
    country: typeof filters?.country === "string" ? filters.country.slice(0,80) : "",
    region: REGIONS.has(filters?.region) ? filters.region : '',
    language: LANGUAGES.has(filters?.language) ? filters.language : '',
    mode: filters?.mode === "text" ? "text" : "video", interests: Array.isArray(filters?.interests) ? filters.interests.filter(x => typeof x === "string").slice(0,12) : []
  }); });
  socket.on("cancel-search", () => { const timer=pendingMatchTimers.get(socket.id); if(timer) clearTimeout(timer); pendingMatchTimers.delete(socket.id); leaveQueue(socket.id); });
  socket.on("leave-chat", () => { endPair(socket.id); });
  socket.on("next-partner", filters => { if (!permit("match", 30, 60000)) return; countSkip(socket); scheduleMatch(socket, { country: typeof filters?.country === "string" ? filters.country.slice(0,80) : "", region: REGIONS.has(filters?.region) ? filters.region : '', language: LANGUAGES.has(filters?.language) ? filters.language : '', mode: filters?.mode === "text" ? "text" : "video", interests: Array.isArray(filters?.interests) ? filters.interests.filter(x => typeof x === "string").slice(0,12) : [] }); });
  socket.on("chat-message", payload => {
    if (!permit("message", 20, 10000)) return;
    const other = partners.get(socket.id);
    if (!other || !io.sockets.sockets.has(other)) return;
    const message = typeof payload?.text === "string" ? payload.text.trim().slice(0,1000) : "";
    if (message) io.to(other).emit("chat-message", { text: message, from: socket.user.username, at: Date.now() });
  });
  for (const event of ["webrtc-offer","webrtc-answer","webrtc-ice"]) {
    socket.on(event, payload => {
      if (!permit("rtc", 30, 10000)) return;
      if (!payload || typeof payload !== "object" || JSON.stringify(payload).length > 50000) return;
      const other = partners.get(socket.id);
      if (other && io.sockets.sockets.has(other)) io.to(other).emit(event, payload);
    });
  }
  socket.on("disconnect", () => {
    countSkip(socket); // Stop, then Start again, also counts
    const pendingTimer=pendingMatchTimers.get(socket.id); if(pendingTimer) clearTimeout(pendingTimer); pendingMatchTimers.delete(socket.id);
    leaveQueue(socket.id);
    endPair(socket.id);
    online.delete(socket.id);
  });
});

// In production, serve the Vite build from this same origin.
const clientDist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../client/dist");
if (fs.existsSync(path.join(clientDist, "index.html"))) {
  app.use(express.static(clientDist));
  app.get("*", (_req, res) => res.sendFile(path.join(clientDist, "index.html")));
}

const port = Number(process.env.PORT || 4000);
app.use((err, _req, res, _next) => {
  if (res.headersSent) return;
  if (err.message === "Origin not allowed") return res.status(403).json({ error: "Request origin is not allowed." });
  console.error("Request failed:", process.env.NODE_ENV === "production" ? "Internal server error" : err.message);
  res.status(500).json({ error: "An unexpected server error occurred." });
});
server.listen(port, "0.0.0.0", () => console.log(`Strangersly listening on port ${port}`));
