import { Router } from "express";
import { authMiddleware } from "../middleware/auth.middleware";
import { asyncHandler } from "../utils/async-handler";
import { CoachingController } from "../controllers/coaching.controller";

const router = Router();
const controller = new CoachingController();
router.get("/progress", authMiddleware, asyncHandler(controller.progress.bind(controller)));
router.get("/goals", authMiddleware, asyncHandler(controller.goals.bind(controller)));
router.post("/chat", authMiddleware, asyncHandler(controller.chat.bind(controller)));
router.get("/chat/:id", authMiddleware, asyncHandler(controller.conversation.bind(controller)));
export default router;
