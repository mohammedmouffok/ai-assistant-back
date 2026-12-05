// services.js — the ONLY file that talks to Gemini.
const { GoogleGenAI } = require("@google/genai");

const MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite"; // current free-tier model
const MAX_DOC_CHARS = 30000;      // keep prompts small (free quota)

const SYSTEM =
  "You are a friendly, accurate tutor. Use ONLY the provided document as your source of truth.";

const CHAT_SYSTEM =
  "You are Learnwise, a friendly, concise AI study supervisor. Help the student understand concepts step by step. When course documents are provided, prioritize them as your source of truth.";

let cachedClient = null;
let cachedKey = null;

function getClient() {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    const err = new Error("GEMINI_API_KEY is missing in the backend .env file.");
    err.status = 503;
    throw err;
  }
  if (!cachedClient || cachedKey !== apiKey) {
    cachedClient = new GoogleGenAI({ apiKey });
    cachedKey = apiKey;
  }
  return cachedClient;
}

// ---------- low-level helpers ----------
async function callGemini(prompt, json = false, retry = 1, systemInstruction = SYSTEM) {
  const ai = getClient();
  try {
    const res = await ai.models.generateContent({
      model: MODEL,
      contents: prompt,
      config: {
        systemInstruction,
        ...(json && { responseMimeType: "application/json" }),
      },
    });
    return res.text || "";
  } catch (err) {
    // free tier rate-limit (429) -> wait and retry once
    const isRateLimit = err?.status === 429 || String(err?.message).includes("429");
    if (retry > 0 && isRateLimit) {
      await new Promise((r) => setTimeout(r, 5000));
      return callGemini(prompt, json, retry - 1, systemInstruction);
    }
    if (isRateLimit) err.status = 429;
    throw err;
  }
}

async function askJSON(prompt) {
  const raw = await callGemini(prompt, true);
  const cleaned = raw.replace(/```json|```/g, "").trim();
  return JSON.parse(cleaned);
}

const cut = (t) => String(t || "").slice(0, MAX_DOC_CHARS);

// ---------- Phase 2: evaluation ----------
async function extractTopics(docText) {
  return askJSON(`Document:
"""${cut(docText)}"""

Extract the basics of this document. Return JSON only:
{"title": string,
 "topics": [{"name": string, "summary": string}]}  // 4 to 8 main topics, summary = 1-2 simple sentences`);
}

async function generateQuestions(docText, topics, count, difficultyNote = "") {
  return askJSON(`Document:
"""${cut(docText)}"""

Create ${count} multiple-choice questions covering these topics: ${topics.join(", ")}.
${difficultyNote}
Return JSON only: an array of
{"topic": string (exactly one of the topics above),
 "question": string,
 "options": [4 strings],
 "correctIndex": number (0-3),
 "explanation": string (1-2 sentences)}`);
}

// ---------- Phase 3: learning ----------
async function generateRoadmap(docText, topics, weak, strong) {
  return askJSON(`Document:
"""${cut(docText)}"""

Topics: ${topics.join(", ")}
Weak topics: ${weak.join(", ") || "none"}
Strong topics: ${strong.join(", ") || "none"}

Build a study roadmap: weak topics first and in more detail, strong topics only as quick review.
Return JSON only: an array of
{"step": number, "topic": string, "goal": string, "estimatedMinutes": number}`);
}

async function explainStep(docText, step) {
  return callGemini(`Document:
"""${cut(docText)}"""

Explain this roadmap step to a student in simple language, with one example and a 2-line recap.
Topic: ${step.topic}
Goal: ${step.goal}`);
}

// ---------- Phase 5: recommendations ----------
async function generateRecommendations(docText, weakDetails) {
  return askJSON(`Document:
"""${cut(docText)}"""

The student is weak in: ${JSON.stringify(weakDetails)}
Give practical solutions for each weak topic.
Return JSON only: an array of
{"topic": string,
 "advice": [3 short actionable tips],
 "exercise": string,
 "searchKeywords": [2-3 strings useful to find extra material]}`);
}

// ---------- Chat ----------
async function chatReply(messages, combinedDocText = "") {
  const recent = messages
    .slice(-16)
    .map((m) => `${m.role === "user" ? "Student" : "Supervisor"}: ${m.text}`)
    .join("\n\n");

  const docBlock = combinedDocText.trim()
    ? `Attached student document(s) (truncated to ${MAX_DOC_CHARS} chars):\n"""${cut(combinedDocText)}"""\n\n`
    : "";

  const prompt = `${docBlock}Conversation so far:\n${recent}\n\nRespond to the student's latest message clearly and concisely.`;
  return callGemini(prompt, false, 1, CHAT_SYSTEM);
}

module.exports = {
  extractTopics,
  generateQuestions,
  generateRoadmap,
  explainStep,
  generateRecommendations,
  chatReply,
};
