import { Router } from "express";
import { AgentService } from "../services/AgentService.js";
import { ConfigController } from "../controllers/ConfigController.js";
import Logger from "../controllers/Logger.js";
import { errorCode } from "./errorCode.js";

const router = Router();
const agentService = AgentService.getInstance();
const configController = ConfigController.getInstance(); // Reuse config controller logic

// Middleware to validate Agent Token
/**
 * Agent tokens carry scopes (yaml:read, yaml:write) and they are now checked:
 * every token used to be able to write whatever its scopes said.
 */
const requireScope = (scope: string) => async (req: any, res: any, next: any) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
        return res.status(401).json({ error: "missing_token", message: "Missing or invalid Authorization header" });
    }
    const token = authHeader.split(" ")[1];
    if (!(await agentService.validateToken(token))) {
        return res.status(403).json({ error: "invalid_token", message: "Invalid or expired Agent Token" });
    }
    if (!(await agentService.validateToken(token, scope))) {
        return res.status(403).json({ error: errorCode(403), message: `This token does not have the ${scope} scope.` });
    }
    next();
};

// Authentication is handled by authenticateAgent middleware defined above

// GET /agent/config
router.get("/config", requireScope("yaml:read"), (req, res) => {
    const { path } = req.query;
    if (!path || typeof path !== 'string') {
        res.status(400).json({ error: "path_required", message: "Path is required" });
        return;
    }

    // Explicitly forbid env files just in case ConfigController allows them
    if (path.includes(".env") || path.includes("/env/")) {
        res.status(403).json({ error: "env_files_forbidden", message: "Access to environment files is forbidden." });
        return;
    }

    try {
        const content = configController.getFileContent("yaml", path);
        res.json({ content });
    } catch (e: any) {
        Logger.getInstance().error("Agent config fetch failed", e);
        if (e.message === "File not found") {
            res.status(404).json({ error: "not_found", message: "File not found" });
        } else {
            res.status(500).json({ error: "config_unreadable", message: "Failed to fetch config" });
        }
    }
});

// POST /agent/config
// Body: path, content
router.post("/config", requireScope("yaml:write"), (req, res) => {
    const { path, content } = req.body;

    if (!path || !content) {
        res.status(400).json({ error: "missing_fields", message: "Path and content are required" });
        return;
    }

    if (path.includes(".env") || path.includes("/env/")) {
        res.status(403).json({ error: "env_files_forbidden", message: "Access to environment files is forbidden." });
        return;
    }

    // Ensure file extension is yaml/yml
    if (!path.endsWith('.yaml') && !path.endsWith('.yml')) {
        res.status(400).json({ error: "not_yaml", message: "Only .yaml and .yml files are allowed." });
        return;
    }

    try {
        configController.saveFileContent("yaml", path, content);
        res.json({ success: true, message: "Configuration updated" });
    } catch (e: any) {
        // An agent needs the reason to fix its own YAML.
        if (e?.status === 400) { res.status(400).json({ error: errorCode(400), message: e.message, problems: e.problems }); return; }
        Logger.getInstance().error("Agent config save failed", e);
        res.status(500).json({ error: "config_not_saved", message: "Failed to save config" });
    }
});

export default router;
