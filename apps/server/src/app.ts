import express from "express";
import cors from "cors";
import path from "path";
import router from "./routes/index.js";
import Logger from "./controllers/Logger.js";
import { AuditService } from "./services/AuditService.js";

const app = express();

app.use(cors({
    origin: true, // Reflect the request origin
    credentials: true,
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS", "PATCH"],
    allowedHeaders: ["Content-Type", "Authorization"]
}));
app.use((req, res, next) => {
    // Not a runner's polls and output (routes/runners.ts): one line every few seconds per computer, all day.
    if (!req.url.startsWith("/api/runner/")) Logger.getInstance().info(`${req.method} ${req.url}`);
    next();
});
// A runner sends a step's output in batches, which can pass the default 100 KB.
app.use("/api/runner", express.json({ limit: "8mb" }));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Every write to the API leaves an audit event (services/AuditService.ts).
// Mounted before every /api router, including agent, ai and terminal.
app.use("/api", AuditService.getInstance().middleware());

// Static file serving is handled in server.ts


// API Routes
app.use("/api", (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.setHeader('Surrogate-Control', 'no-store');
    next();
}, router);

// Health check
app.get("/health", (req, res) => {
    res.json({ status: "ok" });
});

export default app;
