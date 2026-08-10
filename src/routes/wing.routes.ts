import { Router } from "express";
import { WingController } from "../controllers/wing.controller";
import { authMiddleware } from "../middleware/auth.middleware";
import { asyncHandler } from "../utils/async-handler";

const router = Router();
const controller = new WingController();

router.use(authMiddleware);
router.get("/", asyncHandler(controller.list.bind(controller)));
router.get("/:id", asyncHandler(controller.get.bind(controller)));

export default router;
