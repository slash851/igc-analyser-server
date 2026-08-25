CREATE TYPE "DeepAnalysisStatus" AS ENUM ('QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED');

ALTER TABLE "DeepAnalysis"
  ALTER COLUMN "payload" DROP NOT NULL,
  ADD COLUMN "status" "DeepAnalysisStatus" NOT NULL DEFAULT 'QUEUED',
  ADD COLUMN "processingError" TEXT,
  ADD COLUMN "processingJobId" TEXT,
  ADD COLUMN "creditReserved" BOOLEAN NOT NULL DEFAULT false;
