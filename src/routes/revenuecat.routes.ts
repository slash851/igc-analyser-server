import { Router } from "express";
import { RevenueCatController } from "../controllers/revenuecat.controller";
import { asyncHandler } from "../utils/async-handler";

const router = Router();
const controller = new RevenueCatController();

router.post("/webhook", asyncHandler(controller.webhook.bind(controller)));

export default router;
