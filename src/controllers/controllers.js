// controllers.js — receives (req, res), calls services, returns JSON.
const crypto = require("crypto");
const pdfParse = require("pdf-parse");
const services = require("../services/services");

// In-memory storage (use MongoDB/Redis in production)
const sessions = new Map();

// ---------- helpers ----------
const getSession = (req, res) => {
  const id = req.body?.sessionId || req.params?.sessionId;
  const s = sessions.get(id);
  if (!s) {
    res.status(404).json({ error: "Session not found. Upload a document first." });
    return null;
  }
  return s;
};

const hideAnswers = (qs) =>
  qs.map(({ correctIndex, explanation, ...safe }) => safe);

// Grade MCQ locally (no API call) -> score per topic
function grade(questions, answers) {
  const perTopic = {};
  questions.forEach((q, i) => {
    perTopic[q.topic] ??= { correct: 0, total: 0 };
    perTopic[q.topic].total++;
    if (answers[i] === q.correctIndex) perTopic[q.topic].correct++;
  });
  const topics = Object.entries(perTopic).map(([topic, v]) => ({
    topic,
    percent: Math.round((v.correct / v.total) * 100),
  }));
  const weak = topics.filter((t) => t.percent < 60).map((t) => t.topic);
  const strong = topics.filter((t) => t.percent >= 80).map((t) => t.topic);
  const total = questions.filter((q, i) => answers[i] === q.correctIndex).length;
  return { topics, weak, strong, score: `${total}/${questions.length}` };
}

const handle = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    console.error(err);
    const status = err.status || 500;
    res.status(status).json({
      error: err.status ? err.message : "Something went wrong",
      details: err.message,
    });
  }
};

// ---------- Phase 1: upload ----------
exports.uploadDocument = handle(async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "No file uploaded" });
  const { mimetype, originalname = "", buffer } = req.file;
  const isPdf = mimetype === "application/pdf" || /\.pdf$/i.test(originalname);
  const isText =
    mimetype.startsWith("text/") || /\.(txt|md|csv|json|log)$/i.test(originalname);

  let text;
  if (isPdf) text = (await pdfParse(buffer)).text;
  else if (isText) text = buffer.toString("utf-8");
  else return res.status(400).json({ error: "Only PDF or text files are supported" });

  if (!text || text.trim().length < 100) {
    return res.status(400).json({ error: "Document is empty or unreadable (minimum 100 characters)" });
  }

  const sessionId = crypto.randomUUID();
  sessions.set(sessionId, { text, filename: originalname });
  res.json({ sessionId, characters: text.length, filename: originalname });
});

// ---------- Phase 2: evaluation ----------
exports.startEvaluation = handle(async (req, res) => {
  const s = getSession(req, res);
  if (!s) return;
  s.info = await services.extractTopics(s.text);
  s.topicNames = s.info.topics.map((t) => t.name);
  s.examQuestions = await services.generateQuestions(s.text, s.topicNames, 10);
  res.json({ title: s.info.title, topics: s.info.topics, questions: hideAnswers(s.examQuestions) });
});

exports.submitEvaluation = handle(async (req, res) => {
  const s = getSession(req, res);
  if (!s) return;
  if (!s.examQuestions) return res.status(400).json({ error: "Start the evaluation first" });
  const answers = Array.isArray(req.body?.answers) ? req.body.answers : [];
  s.evaluation = grade(s.examQuestions, answers);
  const review = s.examQuestions.map((q, i) => ({
    question: q.question,
    yourAnswer: answers[i],
    correctIndex: q.correctIndex,
    explanation: q.explanation,
  }));
  res.json({ ...s.evaluation, review });
});

// ---------- Phase 3: learning ----------
exports.getRoadmap = handle(async (req, res) => {
  const s = getSession(req, res);
  if (!s) return;
  if (!s.evaluation) return res.status(400).json({ error: "Finish the evaluation first" });
  const { weak, strong } = s.evaluation;
  s.roadmap = await services.generateRoadmap(s.text, s.topicNames, weak, strong);
  res.json({ roadmap: s.roadmap });
});

exports.explainStep = handle(async (req, res) => {
  const s = getSession(req, res);
  if (!s) return;
  if (!s.roadmap) return res.status(400).json({ error: "Generate the roadmap first" });
  const step = s.roadmap[req.body?.stepIndex];
  if (!step) return res.status(400).json({ error: "Invalid stepIndex" });
  res.json({ step, explanation: await services.explainStep(s.text, step) });
});

// ---------- Phase 4: quiz ----------
exports.generateQuiz = handle(async (req, res) => {
  const s = getSession(req, res);
  if (!s) return;
  if (!s.evaluation) return res.status(400).json({ error: "Finish the evaluation first" });
  const focus = s.evaluation.weak.length ? s.evaluation.weak : s.topicNames;
  s.quizQuestions = await services.generateQuestions(
    s.text,
    focus,
    8,
    "Focus on the student's weak topics; mix easy and medium difficulty."
  );
  res.json({ questions: hideAnswers(s.quizQuestions) });
});

exports.submitQuiz = handle(async (req, res) => {
  const s = getSession(req, res);
  if (!s) return;
  if (!s.quizQuestions) return res.status(400).json({ error: "Generate the quiz first" });
  const answers = Array.isArray(req.body?.answers) ? req.body.answers : [];
  s.quizResult = grade(s.quizQuestions, answers);
  // Update weak list and merge latest per-topic percents
  const topicMap = new Map(s.evaluation.topics.map((t) => [t.topic, t]));
  for (const t of s.quizResult.topics) {
    topicMap.set(t.topic, t);
  }
  s.evaluation.topics = Array.from(topicMap.values());
  s.evaluation.weak = s.quizResult.weak;
  res.json(s.quizResult);
});

// ---------- Phase 5: recommendations ----------
exports.getRecommendations = handle(async (req, res) => {
  const s = getSession(req, res);
  if (!s) return;
  if (!s.evaluation) return res.status(400).json({ error: "Finish the evaluation first" });
  const weakDetails = s.evaluation.topics.filter((t) => t.percent < 60);
  if (!weakDetails.length) {
    return res.json({ message: "No weak points. Great job!", recommendations: [] });
  }
  const recommendations = await services.generateRecommendations(s.text, weakDetails);
  res.json({ recommendations });
});
