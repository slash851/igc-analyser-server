import { Router } from "express";
import { AuthController } from "../controllers/auth.controller";
import { authMiddleware } from "../middleware/auth.middleware";
import { validate } from "../middleware/validate";
import { loginSchema, registerSchema } from "../validators/auth.validator";
import { asyncHandler } from "../utils/async-handler";

const router = Router();
const controller = new AuthController();

router.post("/register", validate(registerSchema), asyncHandler(controller.register.bind(controller)));
router.post("/login", validate(loginSchema), asyncHandler(controller.login.bind(controller)));
router.get("/profile", authMiddleware, asyncHandler(controller.profile.bind(controller)));

export default router;
