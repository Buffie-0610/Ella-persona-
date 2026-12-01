// Front-end logic for the AI Persona demo.
//
// This file runs in the browser. Its main jobs are:
// 1. find and update HTML elements,
// 2. load Persona data from the server,
// 3. send interview questions to the server,
// 4. display the conversation and interface states.

// querySelector() finds an element in index.html using a CSS selector.
// Keeping these references here makes it easy to update the interface later.
const form = document.querySelector("#chatForm");
const input = document.querySelector("#promptInput");
const sendButton = document.querySelector("#sendButton");
const conversation = document.querySelector("#conversation");
const portrait = document.querySelector("#personaPortrait");
const status = document.querySelector("#personaStatus");
const statusText = document.querySelector("#statusText");
const personaName = document.querySelector("#persona-name");
const personaMeta = document.querySelector("#personaMeta");
const personaSummary = document.querySelector("#personaSummary");
const initialAvatar = document.querySelector("#initialAvatar");
const initialAuthor = document.querySelector("#initialAuthor");
const initialMessage = document.querySelector("#initialMessage");

const newChatButton = document.querySelector("#newChatButton");

// These variables hold data that is loaded after the page starts.
// "let" is used because their values will change later.
let persona = null;
let personaImage = "";

// Each conversation has its own id. The server stores that conversation's
// memory in data/sessions/<id>.json. The id is kept in localStorage so the
// same conversation continues after a page reload.
const SESSION_KEY = "ai-persona-session-id";

function createSessionId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return `s-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

function loadSessionId() {
  try {
    const saved = localStorage.getItem(SESSION_KEY);
    if (saved) return saved;
  } catch {
    // localStorage may be unavailable (for example in private mode).
  }
  return storeSessionId(createSessionId());
}

function storeSessionId(id) {
  try {
    localStorage.setItem(SESSION_KEY, id);
  } catch {
    // Without localStorage the conversation still works until the page reloads.
  }
  return id;
}

let sessionId = loadSessionId();

// Move the conversation window to the newest message.
function scrollToLatest() {
  conversation.scrollTop = conversation.scrollHeight;
}

// Automatically grow the textarea as the user types, up to 140 px.
function resizeInput() {
  input.style.height = "auto";
  input.style.height = `${Math.min(input.scrollHeight, 140)}px`;
}

// Create one chat message using DOM elements rather than inserting raw HTML.
// The function receives one object argument and uses destructuring to read it.
function createMessage({ author, text, type, thinking = false }) {
  const row = document.createElement("article");
  row.className = `message-row ${type}-message-row`;

  // Persona messages include an avatar. User messages do not.
  if (type === "persona") {
    const avatar = document.createElement("img");
    avatar.className = "message-avatar";
    avatar.src = personaImage;
    avatar.alt = "";
    row.appendChild(avatar);
  }

  const block = document.createElement("div");
  block.className = "message-block";

  const authorLabel = document.createElement("span");
  authorLabel.className = "message-author";
  authorLabel.textContent = author;

  const bubble = document.createElement("div");
  bubble.className = `message-bubble ${type === "persona" ? "persona-bubble" : "user-bubble"}`;
  if (thinking) bubble.classList.add("thinking-bubble");

  // textContent displays text safely without interpreting it as HTML.
  bubble.textContent = text;

  block.append(authorLabel, bubble);
  row.appendChild(block);
  conversation.appendChild(row);
  scrollToLatest();

  // Return references so the caller can update this message later.
  return { row, bubble };
}

// Update the interface while a request is waiting for the AI response.
function setThinking(isThinking) {
  status.classList.toggle("is-thinking", isThinking);
  statusText.textContent = isThinking
    ? `${persona?.name || "Persona"} is thinking...`
    : "Ready to chat";

  // Disable input while one request is being processed.
  input.disabled = isThinking;
  sendButton.disabled = isThinking;
  newChatButton.disabled = isThinking;
}

// Show the saved turns of this conversation again after a page reload.
async function loadHistory() {
  const response = await fetch(`/api/history?sessionId=${encodeURIComponent(sessionId)}`);
  if (!response.ok) return;

  const { turns } = await response.json();
  for (const turn of turns) {
    createMessage({
      author: turn.role === "user" ? "You" : persona.name,
      text: turn.text,
      type: turn.role === "user" ? "user" : "persona",
    });
  }
}

// Remove all messages except the greeting at the top.
function clearConversationView() {
  const rows = conversation.querySelectorAll(".message-row");
  rows.forEach((row, index) => {
    if (index > 0) row.remove();
  });
}

// Start a new conversation: erase this session's memory on the server,
// then switch to a fresh session id.
async function startNewChat() {
  if (sendButton.disabled && input.disabled) return;
  if (!confirm(`Start a new conversation? ${persona?.name || "The persona"} will forget this one.`)) return;

  try {
    await fetch(`/api/history?sessionId=${encodeURIComponent(sessionId)}`, { method: "DELETE" });
  } catch {
    // Even if deleting fails, the new session id below starts a clean memory.
  }

  sessionId = storeSessionId(createSessionId());
  clearConversationView();
  input.focus();
}

// Load the public Persona profile from our own Express server.
// fetch() is the browser API used for HTTP requests.
async function loadPersona() {
  const response = await fetch("/api/persona");

  if (!response.ok) {
    throw new Error("Could not load persona profile.");
  }

  // response.json() converts the JSON response into a JavaScript object.
  persona = await response.json();
  personaImage = persona.image;

  // Fill the interface with data received from the Persona JSON on the server.
  document.title = `AI Persona — ${persona.name}`;
  personaName.textContent = persona.name;
  personaMeta.textContent = `${persona.age} years old · ${persona.job}`;
  personaSummary.textContent = `${persona.personality}. Interests: ${persona.interests.join(", ")}.`;

  portrait.src = personaImage;
  portrait.alt = `Portrait of ${persona.name}`;
  initialAvatar.src = personaImage;
  initialAuthor.textContent = persona.name;
  // A persona can define its own greeting in its JSON file.
  initialMessage.textContent =
    persona.greeting || `Hi, I’m ${persona.name}. Nice to meet you. What would you like to ask me?`;

  input.placeholder = `Ask ${persona.name} something...`;

  // Restore earlier messages of this conversation, if any.
  try {
    await loadHistory();
  } catch {
    // If history cannot be loaded, the chat still works.
  }

  statusText.textContent = "Ready to chat";
  input.disabled = false;
  sendButton.disabled = false;
  newChatButton.disabled = false;
  input.focus();
}

// Send one interview question to the backend and display the response.
async function submitPrompt() {
  const prompt = input.value.trim();

  // Stop if the prompt is empty, a request is already running,
  // or Persona data has not finished loading.
  if (!prompt || sendButton.disabled || !persona) return;

  createMessage({ author: "You", text: prompt, type: "user" });

  input.value = "";
  resizeInput();
  setThinking(true);

  // Add a temporary message that will later be replaced by the AI response.
  const thinkingMessage = createMessage({
    author: persona.name,
    text: "Thinking...",
    type: "persona",
    thinking: true,
  });

  try {
    // POST sends data to the server. JSON.stringify() converts a JavaScript
    // object into JSON text for the HTTP request body.
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      // sessionId tells the server which conversation's memory to use.
      body: JSON.stringify({ prompt, sessionId }),
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || "Chat request failed.");
    }

    // Replace the temporary Thinking message with the real Agent response.
    thinkingMessage.bubble.classList.remove("thinking-bubble");
    thinkingMessage.bubble.textContent = data.response;
  } catch (error) {
    // Network errors and server errors are both handled here.
    thinkingMessage.bubble.classList.remove("thinking-bubble");
    thinkingMessage.bubble.textContent = `Sorry, I couldn’t respond just now. ${error.message}`;
  } finally {
    // finally runs whether the request succeeded or failed.
    setThinking(false);
    input.focus();
    scrollToLatest();
  }
}

// Prevent the browser's normal form submission and use our JavaScript function.
form.addEventListener("submit", (event) => {
  event.preventDefault();
  submitPrompt();
});

// Resize the textarea whenever its content changes.
input.addEventListener("input", resizeInput);

// Enter sends a message. Shift + Enter keeps the normal newline behavior.
input.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    form.requestSubmit();
  }
});

// The "New chat" button erases memory and starts a fresh conversation.
newChatButton.addEventListener("click", startNewChat);

// The interface starts disabled because Persona data has not loaded yet.
input.disabled = true;
sendButton.disabled = true;
newChatButton.disabled = true;

// Start loading Persona data as soon as this script runs.
// If loading fails, show the error in the interface instead of crashing silently.
loadPersona().catch((error) => {
  statusText.textContent = "Persona unavailable";
  initialMessage.textContent = error.message;
});
