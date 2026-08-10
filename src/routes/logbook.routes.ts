import { Router } from "express";
import { LogbookController } from "../controllers/logbook.controller";
import { authMiddleware } from "../middleware/auth.middleware";
import { asyncHandler } from "../utils/async-handler";

const router = Router();
const controller = new LogbookController();

router.get("/insights", authMiddleware, asyncHandler(controller.insights.bind(controller)));

export default router;
