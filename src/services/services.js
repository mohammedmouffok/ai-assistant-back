// services.js — the ONLY file that talks to Gemini.
const { GoogleGenAI } = require("@google/genai");

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
const MODEL = "gemini-2.5-flash"; // free-tier model
const MAX_DOC_CHARS = 30000;      // keep prompts small (free quota)

const SYSTEM =
  "You are a friendly, accurate tutor. Use ONLY the provided document as your source of truth.";

// ---------- low-level helpers ----------
async function callGemini(prompt, json = false, retry = 1) {
  try {
    const res = await ai.models.generateContent({
      model: MODEL,
      contents: prompt,
      config: {
        systemInstruction: SYSTEM,
        ...(json && { responseMimeType: "application/json" }),
      },
    });
    return res.text;
  } catch (err) {
    // free tier rate-limit (429) -> wait and retry once
    if (retry > 0 && String(err.message).includes("429")) {
      await new Promise((r) => setTimeout(r, 5000));
      return callGemini(prompt, json, retry - 1);
    }
    throw err;
  }
}

async function askJSON(prompt) {
  const raw = await callGemini(prompt, true);
  return JSON.parse(raw.replace(/```json|```/g, "").trim());
}

const cut = (t) => t.slice(0, MAX_DOC_CHARS);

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

module.exports = {
  extractTopics,
  generateQuestions,
  generateRoadmap,
  explainStep,
  generateRecommendations,
};
