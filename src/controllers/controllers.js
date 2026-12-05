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
  if (!s) res.status(404).json({ error: "Session not found. Upload a document first." });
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
    res.status(500).json({ error: "Something went wrong", details: err.message });
  }
};

// ---------- Phase 1: upload ----------
exports.uploadDocument = handle(async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "No file uploaded" });
  const { mimetype, buffer } = req.file;
  let text;
  if (mimetype === "application/pdf") text = (await pdfParse(buffer)).text;
  else if (mimetype.startsWith("text/")) text = buffer.toString("utf-8");
  else return res.status(400).json({ error: "Only PDF or text files are supported" });
  if (text.trim().length < 100) return res.status(400).json({ error: "Document is empty or unreadable" });

  const sessionId = crypto.randomUUID();
  sessions.set(sessionId, { text });
  res.json({ sessionId, characters: text.length });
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
  if (!s?.examQuestions) return res.status(400).json({ error: "Start the evaluation first" });
  // answers = array of chosen option indexes, e.g. [0, 2, 1, ...]
  s.evaluation = grade(s.examQuestions, req.body.answers || []);
  const review = s.examQuestions.map((q, i) => ({
    question: q.question,
    yourAnswer: req.body.answers?.[i],
    correctIndex: q.correctIndex,
    explanation: q.explanation,
  }));
  res.json({ ...s.evaluation, review });
});

// ---------- Phase 3: learning ----------
exports.getRoadmap = handle(async (req, res) => {
  const s = getSession(req, res);
  if (!s?.evaluation) return res.status(400).json({ error: "Finish the evaluation first" });
  const { weak, strong } = s.evaluation;
  s.roadmap = await services.generateRoadmap(s.text, s.topicNames, weak, strong);
  res.json({ roadmap: s.roadmap });
});

exports.explainStep = handle(async (req, res) => {
  const s = getSession(req, res);
  if (!s?.roadmap) return res.status(400).json({ error: "Generate the roadmap first" });
  const step = s.roadmap[req.body.stepIndex];
  if (!step) return res.status(400).json({ error: "Invalid stepIndex" });
  res.json({ step, explanation: await services.explainStep(s.text, step) });
});

// ---------- Phase 4: quiz ----------
exports.generateQuiz = handle(async (req, res) => {
  const s = getSession(req, res);
  if (!s?.evaluation) return res.status(400).json({ error: "Finish the evaluation first" });
  const focus = s.evaluation.weak.length ? s.evaluation.weak : s.topicNames;
  s.quizQuestions = await services.generateQuestions(
    s.text, focus, 8, "Focus on the student's weak topics; mix easy and medium difficulty."
  );
  res.json({ questions: hideAnswers(s.quizQuestions) });
});

exports.submitQuiz = handle(async (req, res) => {
  const s = getSession(req, res);
  if (!s?.quizQuestions) return res.status(400).json({ error: "Generate the quiz first" });
  s.quizResult = grade(s.quizQuestions, req.body.answers || []);
  // update weak list: topics still weak after the quiz
  s.evaluation.weak = s.quizResult.weak;
  res.json(s.quizResult);
});

// ---------- Phase 5: recommendations ----------
exports.getRecommendations = handle(async (req, res) => {
  const s = getSession(req, res);
  if (!s?.evaluation) return res.status(400).json({ error: "Finish the evaluation first" });
  const weakDetails = s.evaluation.topics.filter((t) => t.percent < 60);
  if (!weakDetails.length) return res.json({ message: "No weak points. Great job!", recommendations: [] });
  const recommendations = await services.generateRecommendations(s.text, weakDetails);
  res.json({ recommendations });
});
