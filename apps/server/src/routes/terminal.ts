import { Router } from "express";
import { TerminalService } from "../services/TerminalService.js";
import { PermissionsService } from "../services/PermissionsService.js";
import { authenticateToken } from "../middleware/auth.js";
import Logger from "../controllers/Logger.js";
import { errorCode } from "./errorCode.js";

const router = Router();
const terminalService = TerminalService.getInstance();
const permissionsService = PermissionsService.getInstance();

// Check if user has terminal access
router.get("/check-access", authenticateToken, async (req, res) => {
    const userId = (req as any).user.id;

    // Check if user has terminal permission
    const hasAccess = permissionsService.isAdmin(userId) ||
        permissionsService.checkPermission(userId, "*", "useTerminal");

    res.json({ hasAccess });
});

// Create a new terminal session
router.post("/create", authenticateToken, async (req, res) => {
    const userId = (req as any).user.id;
    const { socketId } = req.body;

    // Verify permission
    const hasAccess = permissionsService.isAdmin(userId) ||
        permissionsService.checkPermission(userId, "*", "useTerminal");

    if (!hasAccess) {
        res.status(403).json({ error: "forbidden", message: "Terminal access denied" });
        return;
    }

    try {
        // A shell's output goes to the one socket that asked for it, and only
        // if that socket signed in as the same person. Never broadcast: the
        // old fallback to io.emit sent the session to every open browser.
        const activeSockets = req.app.get("sockets");
        const socket = typeof socketId === "string" ? activeSockets?.get(socketId) : undefined;
        if (!socket || socket.data?.userId !== userId) {
            res.status(409).json({ error: "socket_gone", message: "That browser connection is gone. Reload the page and open the terminal again." });
            return;
        }
        const emitFn = (event: string, data: any) => { socket.emit(event, data); };

        const sessionId = terminalService.createSession(userId, emitFn);

        Logger.getInstance().info(`[Terminal] Session ${sessionId} created for user ${userId}`);
        res.json({ sessionId, success: true });
    } catch (error: any) {
        Logger.getInstance().error(`[Terminal] Failed to create session: ${error.message}`);
        res.status(500).json({ error: errorCode(500), message: error.message });
    }
});

// Send input to terminal
router.post("/input", authenticateToken, async (req, res) => {
    const userId = (req as any).user.id;
    const { sessionId, input } = req.body;

    const session = terminalService.getSession(sessionId);
    if (!session) {
        res.status(404).json({ error: "not_found", message: "Session not found" });
        return;
    }

    // Verify session ownership
    if (session.userId !== userId) {
        res.status(403).json({ error: "forbidden", message: "Unauthorized" });
        return;
    }

    const success = terminalService.sendInput(sessionId, input);
    res.json({ success });
});

// Kill terminal session
router.post("/kill", authenticateToken, async (req, res) => {
    const userId = (req as any).user.id;
    const { sessionId } = req.body;

    const session = terminalService.getSession(sessionId);
    if (!session) {
        res.status(404).json({ error: "not_found", message: "Session not found" });
        return;
    }

    // Verify session ownership or admin
    if (session.userId !== userId && !permissionsService.isAdmin(userId)) {
        res.status(403).json({ error: "forbidden", message: "Unauthorized" });
        return;
    }

    const success = terminalService.killSession(sessionId);
    res.json({ success });
});

export default router;
