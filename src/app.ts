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
import revenueCatRoutes from "./routes/revenuecat.routes";
import { flightQueue, deepAnalysisQueue } from "./queues/flight.queue";
import { redis } from "./config/redis";
import coachingRoutes from "./routes/coaching.routes";


const app = express();
const authController = new AuthController();

app.use(cors());
app.use(helmet());
if (process.env.NODE_ENV !== "production") {
  app.use((req, res, next) => {
    const startedAt = Date.now();
    res.on("finish", () => console.log(`[api] ${req.method} ${req.originalUrl} -> ${res.statusCode} (${Date.now() - startedAt}ms)`));
    next();
  });
}
// RevenueCat HMAC covers the exact received bytes, so this route must be
// mounted before the JSON parser and use Express's raw-body middleware.
app.use("/webhooks/revenuecat", express.raw({ type: "application/json" }), revenueCatRoutes);
app.use(express.json());
app.use("/flights", flightRoutes);
app.use("/wings", wingRoutes);
app.use("/logbook", logbookRoutes);
app.use("/pilots/me/coaching", coachingRoutes);

app.get("/health", (_, res) => {
  res.json({
    status: "ok",
    workersStartedHere: process.env.RUN_WORKERS === "true",
  });
});

// Intended for local development troubleshooting. It deliberately contains no
// customer data, only infrastructure state and queue totals.
app.get("/health/processing", async (_, res) => {
  if (process.env.NODE_ENV === "production") return res.status(404).json({ message: "Not found" });
  const [redisResult, flightCounts, deepAnalysisCounts] = await Promise.allSettled([
    redis.ping(),
    flightQueue.getJobCounts("waiting", "active", "completed", "failed", "delayed"),
    deepAnalysisQueue.getJobCounts("waiting", "active", "completed", "failed", "delayed"),
  ]);
  const valueOrError = (result: PromiseSettledResult<unknown>) =>
    result.status === "fulfilled" ? result.value : { error: result.reason instanceof Error ? result.reason.message : "Unknown error" };

  res.json({
    status: redisResult.status === "fulfilled" && redisResult.value === "PONG" ? "ok" : "degraded",
    workersStartedHere: process.env.RUN_WORKERS === "true",
    redis: valueOrError(redisResult),
    queues: {
      flightProcessing: valueOrError(flightCounts),
      deepAnalysis: valueOrError(deepAnalysisCounts),
    },
  });
});

app.use("/auth", authRoutes);
app.get("/profile", authMiddleware, asyncHandler(authController.profile.bind(authController)));

app.use(errorMiddleware);

export default app;
