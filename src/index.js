// Express server for the AI Persona demo.
//
// This file connects the browser interface to the Persona Agent.
// It has three main responsibilities:
// 1. serve the files in /public,
// 2. provide Persona data through /api/persona,
// 3. receive interview questions through /api/chat and run the Agent.

// Load environment variables such as OPENAI_API_KEY and OPENAI_MODEL.
import "dotenv/config";

// path and fileURLToPath help us build reliable file-system paths in ES modules.
import path from "node:path";
import { fileURLToPath } from "node:url";

// Express is the web-server framework used in this demo.
import express from "express";

// run() executes an Agent from the OpenAI Agents SDK.
// user() and assistant() build conversation items in the format the SDK expects.
import { run, user, assistant } from "@openai/agents";

// Import both the Persona data and the Agent built from that data.
import { ellaAgent, persona } from "./agent.js";

// File-based memory: each conversation is stored in data/sessions/<id>.json.
import {
  clearTurns,
  isValidSessionId,
  loadTurns,
  recentTurns,
  saveTurns,
} from "./memory.js";

// The backend must have access to the API key before it can call OpenAI.
// Notice that the key stays on the server and is never sent to the browser.
if (!process.env.OPENAI_API_KEY) {
  console.error("Missing OPENAI_API_KEY.");
  console.error("Create a local .env file and add your OpenAI API key.");
  process.exit(1);
}

// Create the Express application.
const app = express();

// Hosting platforms often provide their own PORT environment variable.
// When running locally, this demo falls back to port 3000.
const port = process.env.PORT || 3000;

// ES modules do not provide __dirname automatically, so we derive it here.
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// publicDir points to the project's /public folder.
const publicDir = path.join(__dirname, "..", "public");

// express.json() allows Express to read JSON request bodies such as
// { "prompt": "What do you think about this product?" }.
app.use(express.json());

// express.static() makes index.html, app.js, style.css, and images available
// to the browser. Visiting http://localhost:3000 therefore opens the UI.
app.use(express.static(publicDir));

// GET /api/persona returns information that the browser is allowed to display.
app.get("/api/persona", (_req, res) => {
  // Object destructuring removes behavior_guidance before sending the profile.
  // This demonstrates that server-side data does not have to be fully exposed
  // to the front end.
  const { behavior_guidance, ...publicPersona } = persona;
  res.json(publicPersona);
});

// Requests for the same session are processed one at a time, so two quick
// messages (for example from two tabs) cannot overwrite each other's memory.
const sessionQueues = new Map();
function withSessionLock(sessionId, task) {
  const previous = sessionQueues.get(sessionId) || Promise.resolve();
  const current = previous.catch(() => {}).then(task);
  sessionQueues.set(sessionId, current);
  current.finally(() => {
    if (sessionQueues.get(sessionId) === current) sessionQueues.delete(sessionId);
  }).catch(() => {});
  return current;
}

// Read and validate the session id sent by the browser.
// The persona id is added in front, so each persona keeps its own memory
// (switching from Ella to another persona does not carry over Ella's chat).
function getSessionId(value) {
  return isValidSessionId(value) ? `${persona.id}-${value}` : null;
}

// GET /api/history?sessionId=... returns the saved turns of one conversation,
// so the browser can show them again after a page reload.
app.get("/api/history", async (req, res) => {
  const sessionId = getSessionId(req.query.sessionId);
  if (!sessionId) return res.status(400).json({ error: "Invalid session id." });

  try {
    const turns = await loadTurns(sessionId);
    return res.json({ turns: turns.map(({ role, text }) => ({ role, text })) });
  } catch (error) {
    console.error("Loading history failed:", error);
    return res.status(500).json({ error: "Could not load history." });
  }
});

// DELETE /api/history?sessionId=... erases the memory of one conversation.
app.delete("/api/history", async (req, res) => {
  const sessionId = getSessionId(req.query.sessionId);
  if (!sessionId) return res.status(400).json({ error: "Invalid session id." });

  try {
    await withSessionLock(sessionId, () => clearTurns(sessionId));
    return res.json({ ok: true });
  } catch (error) {
    console.error("Clearing history failed:", error);
    return res.status(500).json({ error: "Could not clear history." });
  }
});

// POST /api/chat receives one interview question from the browser,
// together with the id of the conversation it belongs to.
app.post("/api/chat", async (req, res) => {
  // Validate that req.body.prompt exists and is a string.
  // Optional chaining (?.) avoids an error if req.body is missing.
  const prompt = typeof req.body?.prompt === "string" ? req.body.prompt.trim() : "";
  const sessionId = getSessionId(req.body?.sessionId);

  if (!prompt) {
    return res.status(400).json({ error: "Prompt cannot be empty." });
  }
  if (!sessionId) {
    return res.status(400).json({ error: "Invalid session id." });
  }

  try {
    const reply = await withSessionLock(sessionId, async () => {
      // 1. Load what was said earlier in this conversation.
      const turns = await loadTurns(sessionId);

      // 2. Turn the saved turns plus the new question into Agent input.
      //    This is what gives Ella memory: earlier turns really reach the model.
      const input = [
        ...recentTurns(turns).map((turn) =>
          turn.role === "user" ? user(turn.text) : assistant(turn.text)
        ),
        user(prompt),
      ];

      // 3. Run the Persona Agent with the whole conversation.
      const result = await run(ellaAgent, input);
      const response = String(result.finalOutput ?? "");

      // 4. Save the new question and answer to this conversation's file.
      const time = new Date().toISOString();
      turns.push(
        { role: "user", text: prompt, time },
        { role: "assistant", text: response, time }
      );
      await saveTurns(sessionId, turns);

      return response;
    });

    // Send only the final text response back to the browser as JSON.
    return res.json({ response: reply });
  } catch (error) {
    // Log the detailed error on the server, but return a simple message to the UI.
    console.error("Agent run failed:", error);
    return res.status(500).json({ error: "Agent request failed." });
  }
});

// Start listening for browser requests.
app.listen(port, () => {
  console.log(`AI Persona web service running at http://localhost:${port}`);
});
