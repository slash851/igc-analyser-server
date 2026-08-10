import express from "express";
import cors from "cors";
import helmet from "helmet";

import authRoutes from "./routes/auth.routes";
import { errorMiddleware } from "./middleware/error.middleware";
import flightRoutes from "./routes/flight.routes";
import wingRoutes from "./routes/wing.routes";
import { AuthController } from "./controllers/auth.controller";
import { authMiddleware } from "./middleware/auth.middleware";
import { asyncHandler } from "./utils/async-handler";
import logbookRoutes from "./routes/logbook.routes";


const app = express();
const authController = new AuthController();

app.use(cors());
app.use(helmet());
app.use(express.json());
app.use("/flights", flightRoutes);
app.use("/wings", wingRoutes);
app.use("/logbook", logbookRoutes);

app.get("/health", (_, res) => {
  res.json({
    status: "ok"
  });
});

app.use("/auth", authRoutes);
app.get("/profile", authMiddleware, asyncHandler(authController.profile.bind(authController)));

app.use(errorMiddleware);

export default app;
