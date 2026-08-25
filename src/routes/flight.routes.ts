import { Router } from "express";
import { authMiddleware } from "../middleware/auth.middleware";
import { upload } from "../config/multer";
import { FlightController } from "../controllers/flight.controller";
import { asyncHandler } from "../utils/async-handler";

const router = Router();

const controller = new FlightController();

router.post(

    "/upload",

    authMiddleware,

    upload.single("file"),

    asyncHandler(controller.upload.bind(controller))

);

router.get("/", authMiddleware, asyncHandler(controller.list.bind(controller)));
router.get("/:id", authMiddleware, asyncHandler(controller.get.bind(controller)));
router.delete("/:id", authMiddleware, asyncHandler(controller.remove.bind(controller)));
router.post("/:id/deep-analysis", authMiddleware, asyncHandler(controller.deepAnalysis.bind(controller)));
router.get("/:id/coach", authMiddleware, asyncHandler(controller.coach.bind(controller)));
router.post("/:id/coach/analyze", authMiddleware, asyncHandler(controller.coachAnalyze.bind(controller)));
router.get("/:id/coach/decision-points", authMiddleware, asyncHandler(controller.coachDecisionPoints.bind(controller)));
router.get("/:id/compare/:otherFlightId", authMiddleware, asyncHandler(controller.compareCoach.bind(controller)));

export default router;
