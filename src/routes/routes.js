// routes.js — maps URL + method to the right controller.
const express = require("express");
const multer = require("multer");
const c = require("../controllers/controllers");

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

// Health check
router.get("/health", (_req, res) => {
  res.json({ ok: true, geminiConfigured: Boolean((process.env.GEMINI_API_KEY || "").trim()) });
});

// Phase 1: upload
router.post("/upload", upload.single("document"), c.uploadDocument);

// Phase 2: evaluation
router.post("/evaluation/start", c.startEvaluation);
router.post("/evaluation/submit", c.submitEvaluation);

// Phase 3: learning
router.post("/learning/roadmap", c.getRoadmap);
router.post("/learning/explain", c.explainStep);

// Phase 4: quiz
router.post("/quiz/generate", c.generateQuiz);
router.post("/quiz/submit", c.submitQuiz);

// Phase 5: recommendations
router.post("/recommendations", c.getRecommendations);

module.exports = router;
