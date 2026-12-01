// File-based conversation memory for the AI Persona demo.
//
// Each conversation (session) gets its own JSON file inside data/sessions/.
// The file stores the turns of that conversation, so:
// 1. Ella can see earlier messages from the same conversation,
// 2. different browsers/users never share one global history,
// 3. memory survives a server restart because it lives on disk.
//
// data/ is listed in .gitignore because it may contain personal interview data.

import { mkdir, readFile, writeFile, rm, rename } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// The folder where the AI's memory is stored.
export const sessionsDir = path.join(__dirname, "..", "data", "sessions");

// Only the most recent turns are sent to the model, to control cost and
// stay inside the model's context window. Older turns remain in the file.
const MAX_TURNS_SENT = 40;

// Session IDs come from the browser, so we only accept a safe format.
// This prevents a request like "../../secret" from reading other files.
// (The server adds a short persona prefix, so the stored id may be longer.)
const SESSION_ID_PATTERN = /^[a-zA-Z0-9_-]{8,100}$/;

export function isValidSessionId(sessionId) {
  return typeof sessionId === "string" && SESSION_ID_PATTERN.test(sessionId);
}

function sessionFile(sessionId) {
  if (!isValidSessionId(sessionId)) {
    throw new Error("Invalid session id.");
  }
  return path.join(sessionsDir, `${sessionId}.json`);
}

// Load all saved turns for one session: [{ role, text, time }, ...].
// A session that has never been saved simply has no turns yet.
export async function loadTurns(sessionId) {
  try {
    const data = JSON.parse(await readFile(sessionFile(sessionId), "utf8"));
    return Array.isArray(data.turns) ? data.turns : [];
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

// Save turns for one session. We write to a temporary file first and then
// rename it, so a crash mid-write cannot leave a half-written memory file.
export async function saveTurns(sessionId, turns) {
  await mkdir(sessionsDir, { recursive: true });
  const file = sessionFile(sessionId);
  const tempFile = `${file}.tmp`;
  const data = { sessionId, updatedAt: new Date().toISOString(), turns };
  await writeFile(tempFile, JSON.stringify(data, null, 2), "utf8");
  await rename(tempFile, file);
}

// Forget one conversation completely.
export async function clearTurns(sessionId) {
  await rm(sessionFile(sessionId), { force: true });
}

// The most recent turns, which are the ones sent to the Agent.
export function recentTurns(turns) {
  return turns.slice(-MAX_TURNS_SENT);
}
