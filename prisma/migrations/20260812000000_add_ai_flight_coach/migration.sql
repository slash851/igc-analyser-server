CREATE TYPE "CoachingGoalStatus" AS ENUM ('ACTIVE', 'IMPROVING', 'ACHIEVED', 'PARTIALLY_ACHIEVED', 'NOT_ACHIEVED', 'INCONCLUSIVE', 'EXPIRED');

CREATE TABLE "FlightCoachingAnalysis" (
  "id" TEXT NOT NULL,
  "deterministicPayload" JSONB NOT NULL,
  "aiPayload" JSONB,
  "status" "DeepAnalysisStatus" NOT NULL DEFAULT 'QUEUED',
  "processingError" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "flightId" TEXT NOT NULL,
  CONSTRAINT "FlightCoachingAnalysis_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "FlightCoachingAnalysis_flightId_key" ON "FlightCoachingAnalysis"("flightId");

CREATE TABLE "FlightDecisionPoint" (
  "id" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "occurredAt" TIMESTAMP(3) NOT NULL,
  "fixIndex" INTEGER NOT NULL,
  "payload" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "flightId" TEXT NOT NULL,
  CONSTRAINT "FlightDecisionPoint_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "FlightDecisionPoint_flightId_fixIndex_idx" ON "FlightDecisionPoint"("flightId", "fixIndex");

CREATE TABLE "CoachingGoal" (
  "id" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "category" TEXT NOT NULL,
  "metric" TEXT NOT NULL,
  "baseline" DOUBLE PRECISION,
  "target" DOUBLE PRECISION,
  "unit" TEXT,
  "status" "CoachingGoalStatus" NOT NULL DEFAULT 'ACTIVE',
  "evidence" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "evaluatedAt" TIMESTAMP(3),
  "expiresAt" TIMESTAMP(3),
  "userId" TEXT NOT NULL,
  "createdFromFlightId" TEXT,
  CONSTRAINT "CoachingGoal_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "CoachingGoal_userId_status_idx" ON "CoachingGoal"("userId", "status");

CREATE TABLE "CoachingGoalEvaluation" (
  "id" TEXT NOT NULL,
  "status" "CoachingGoalStatus" NOT NULL,
  "measuredValue" DOUBLE PRECISION,
  "baseline" DOUBLE PRECISION,
  "target" DOUBLE PRECISION,
  "evidence" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "goalId" TEXT NOT NULL,
  "flightId" TEXT NOT NULL,
  CONSTRAINT "CoachingGoalEvaluation_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CoachingGoalEvaluation_goalId_flightId_key" ON "CoachingGoalEvaluation"("goalId", "flightId");
CREATE INDEX "CoachingGoalEvaluation_flightId_idx" ON "CoachingGoalEvaluation"("flightId");

CREATE TABLE "CoachingConversation" (
  "id" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "userId" TEXT NOT NULL,
  "flightId" TEXT,
  CONSTRAINT "CoachingConversation_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "CoachingConversation_userId_flightId_idx" ON "CoachingConversation"("userId", "flightId");

CREATE TABLE "CoachingMessage" (
  "id" TEXT NOT NULL,
  "role" TEXT NOT NULL,
  "content" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "conversationId" TEXT NOT NULL,
  CONSTRAINT "CoachingMessage_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "FlightCoachingAnalysis" ADD CONSTRAINT "FlightCoachingAnalysis_flightId_fkey" FOREIGN KEY ("flightId") REFERENCES "Flight"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FlightDecisionPoint" ADD CONSTRAINT "FlightDecisionPoint_flightId_fkey" FOREIGN KEY ("flightId") REFERENCES "Flight"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CoachingGoal" ADD CONSTRAINT "CoachingGoal_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CoachingGoal" ADD CONSTRAINT "CoachingGoal_createdFromFlightId_fkey" FOREIGN KEY ("createdFromFlightId") REFERENCES "Flight"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CoachingGoalEvaluation" ADD CONSTRAINT "CoachingGoalEvaluation_goalId_fkey" FOREIGN KEY ("goalId") REFERENCES "CoachingGoal"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CoachingGoalEvaluation" ADD CONSTRAINT "CoachingGoalEvaluation_flightId_fkey" FOREIGN KEY ("flightId") REFERENCES "Flight"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CoachingConversation" ADD CONSTRAINT "CoachingConversation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CoachingConversation" ADD CONSTRAINT "CoachingConversation_flightId_fkey" FOREIGN KEY ("flightId") REFERENCES "Flight"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CoachingMessage" ADD CONSTRAINT "CoachingMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "CoachingConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
