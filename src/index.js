require("dotenv").config(); // must run BEFORE services.js is loaded
const express = require("express");
const cors = require("cors");
const routes = require("./routes/routes");

const app = express();
app.use(cors());
app.use(express.json());
app.use("/api", routes);

app.listen(process.env.PORT || 5000, () => console.log("Study bot running on port 5000"));