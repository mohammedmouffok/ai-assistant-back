// chatRoutes.js — mounts POST /chat and GET /chat/:sessionId/history.
const express = require("express");
const multer = require("multer");
const chat = require("../controllers/chatController");

const router = express.Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10 MB
});

// Accepts both multipart/form-data (with optional "document" file) and application/json
router.post("/", upload.single("document"), chat.sendMessage);
router.get("/:sessionId/history", chat.getHistory);

module.exports = router;
