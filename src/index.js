require("dotenv").config(); // must run BEFORE services.js is loaded
const express = require("express");
const cors = require("cors");
const routes = require("./routes/routes");
const chatRoutes = require("./routes/chatRoutes");

const app = express();
app.use(cors());
app.use(express.json());

app.use("/api", routes);
app.use("/chat", chatRoutes);

// Multer & global error handler (returns consistent { error } JSON)
app.use((err, _req, res, _next) => {
  console.error(err);
  if (err?.code === "LIMIT_FILE_SIZE") {
    return res.status(400).json({ error: "File exceeds the 10 MB limit" });
  }
  const status = err?.status || 500;
  return res.status(status).json({ error: err?.message || "Internal Server Error" });
});

app.use((req, res) => {
  res.status(404).json({ error: `Route ${req.originalUrl} not found` });
});

const port = process.env.PORT || 5000;
app.listen(port, () => console.log(`Study bot running on port ${port}`));
