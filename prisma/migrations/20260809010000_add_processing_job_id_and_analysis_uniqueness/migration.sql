ALTER TABLE "Flight" ADD COLUMN "processingJobId" TEXT;

ALTER TABLE "Analysis"
ADD CONSTRAINT "Analysis_flightId_kind_version_key" UNIQUE ("flightId", "kind", "version");
