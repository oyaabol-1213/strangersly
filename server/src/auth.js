import jwt from "jsonwebtoken";
import db from "./db.js";

const secret = process.env.JWT_SECRET;
if (process.env.NODE_ENV === "production" && (!secret || secret.length < 32)) {
  throw new Error("JWT_SECRET must be set to a random value of at least 32 characters in production.");
}
const signingSecret = secret || "local-development-only-secret-change-before-deploy-123456789";
export function makeToken(user) {
  return jwt.sign({ id: user.id, username: user.username }, signingSecret, { expiresIn: "2h" });
}
export function makeAdminToken() {
  return jwt.sign({ role: "admin" }, signingSecret, { expiresIn: "2h" });
}
export function adminTokenRequired(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  try {
    const payload = jwt.verify(token, signingSecret);
    if (payload.role !== "admin") return res.status(403).json({ error: "Administrator access required." });
    next();
  } catch {
    return res.status(401).json({ error: "Administrator session expired. Open the admin login again." });
  }
}
export function authRequired(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  try {
    const payload = jwt.verify(token, signingSecret);
    const user = db.prepare("SELECT id, username, email, country, interests, language, suspended_until FROM users WHERE id = ?").get(payload.id);
    if (!user) return res.status(401).json({ error: "Account not found." });
    if (user.suspended_until && new Date(user.suspended_until).getTime() > Date.now()) return res.status(403).json({ error: "This account is restricted pending safety review." });
    req.user = { ...user, interests: JSON.parse(user.interests || "[]") };
    next();
  } catch {
    return res.status(401).json({ error: "Please sign in again." });
  }
}
export function socketUser(token) {
  try {
    const payload = jwt.verify(token, signingSecret);
    return db.prepare("SELECT id, username, email, country, interests, language, suspended_until FROM users WHERE id = ?").get(payload.id) || null;
  } catch { return null; }
}
