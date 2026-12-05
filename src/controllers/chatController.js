// chatController.js — manages conversational chat sessions (separate from quiz/evaluation sessions).
const crypto = require("crypto");
const pdfParse = require("pdf-parse");
const services = require("../services/services");

// In-memory store for chat sessions (lost on server restart)
const chats = new Map();

async function extractUploadedText(file) {
  const { mimetype = "", originalname = "", buffer } = file;
  const isPdf = mimetype === "application/pdf" || /\.pdf$/i.test(originalname);
  const isText =
    mimetype.startsWith("text/") ||
    /\.(txt|md|csv|json|js|ts|py|html|css|xml|log|yaml|yml)$/i.test(originalname);

  if (!isPdf && !isText) {
    const err = new Error("Only PDF or text files are supported");
    err.status = 400;
    throw err;
  }

  let text = "";
  try {
    text = isPdf ? (await pdfParse(buffer)).text : buffer.toString("utf-8");
  } catch {
    const err = new Error("File is empty or unreadable");
    err.status = 400;
    throw err;
  }

  if (!text || !text.trim()) {
    const err = new Error("File is empty or unreadable");
    err.status = 400;
    throw err;
  }

  return text.trim();
}

exports.sendMessage = async (req, res) => {
  try {
    const rawMessage = typeof req.body?.message === "string" ? req.body.message.trim() : "";
    const file = req.file || null;

    if (!rawMessage && !file) {
      return res.status(400).json({ error: "Send a message or a file" });
    }

    let uploadedName = null;
    let uploadedText = "";
    if (file) {
      uploadedText = await extractUploadedText(file);
      uploadedName = file.originalname || "document";
    }

    const incomingId = typeof req.body?.sessionId === "string" ? req.body.sessionId.trim() : "";
    const sessionId = incomingId && chats.has(incomingId) ? incomingId : crypto.randomUUID();

    if (!chats.has(sessionId)) {
      chats.set(sessionId, { documents: [], docTexts: [], messages: [] });
    }
    const chat = chats.get(sessionId);

    if (uploadedName) {
      chat.documents.push(uploadedName);
      chat.docTexts.push(`--- ${uploadedName} ---\n${uploadedText}`);
    }

    const userText =
      rawMessage || `I uploaded "${uploadedName}". Please summarize its main topics and ask how I want to study it.`;

    const pendingMessages = [...chat.messages, { role: "user", text: userText }];
    const combinedDocs = chat.docTexts.join("\n\n");

    const reply = await services.chatReply(pendingMessages, combinedDocs);

    chat.messages.push({ role: "user", text: userText });
    chat.messages.push({ role: "assistant", text: reply });

    return res.json({
      sessionId,
      reply,
      uploaded: uploadedName,
      documents: chat.documents,
    });
  } catch (err) {
    console.error(err);
    const status = err.status || 500;
    return res.status(status).json({
      error: err.status ? err.message : "Something went wrong",
      details: err.message,
    });
  }
};

exports.getHistory = (req, res) => {
  const { sessionId } = req.params;
  const chat = chats.get(sessionId);
  if (!chat) {
    return res.status(404).json({ error: "Chat not found" });
  }
  return res.json({
    documents: chat.documents,
    messages: chat.messages,
  });
};
