import { DeepAnalysisStatus } from "@prisma/client";
import { Worker } from "bullmq";
import { prisma } from "../config/prisma";
import { createWorkerRedisConnection } from "../config/redis";
import { requestFlightCoach } from "../services/deep-analysis.service";
import { flightCoach } from "../services/flight-coach.service";

export function createDeepAnalysisWorker() {
    const worker = new Worker(
        "deep-analysis",
    async (job) => {
        const { analysisId } = job.data;
        const processingJobId = job.id;
        if (!processingJobId) throw new Error("Deep-analysis job has no ID.");

        const claim = await prisma.deepAnalysis.updateMany({
            where: {
                id: analysisId,
                status: { not: DeepAnalysisStatus.COMPLETED },
                OR: [{ processingJobId: null }, { processingJobId }],
            },
            data: { status: DeepAnalysisStatus.PROCESSING, processingError: null, processingJobId },
        });
        if (claim.count === 0) return;

        try {
            console.log(`[deep-analysis:${analysisId}] AI coaching request started (attempt ${job.attemptsMade + 1})`);
            const analysis = await prisma.deepAnalysis.findUniqueOrThrow({
                where: { id: analysisId },
                include: {
                    flight: {
                        include: {
                            wing: true,
                            analyses: { where: { kind: "basic" }, orderBy: { createdAt: "desc" }, take: 1 },
                            coachingAnalysis: true,
                        },
                    },
                },
            });
            const basicAnalysis = analysis.flight.analyses[0];
            if (!basicAnalysis) throw new Error("Basic analysis is not available for this flight.");

            const coaching = analysis.flight.coachingAnalysis;
            if (!coaching) throw new Error("Deterministic coaching metrics are not available for this flight.");
            const [history, goals, evaluations] = await Promise.all([
                flightCoach.historySummary(analysis.flight.userId, analysis.flightId),
                prisma.coachingGoal.findMany({ where: { userId: analysis.flight.userId, status: { in: ["ACTIVE", "IMPROVING"] } }, take: 5 }),
                prisma.coachingGoalEvaluation.findMany({ where: { flightId: analysis.flightId }, include: { goal: true } }),
            ]);
            const payload = await requestFlightCoach({
                task: "Interpret this structured flight data and return the dedicated AI Flight Coach schema.",
                currentFlightMetrics: coaching.deterministicPayload,
                historicalSummary: history,
                activeGoals: goals,
                goalEvaluations: evaluations,
                context: { wing: analysis.flight.wing ? `${analysis.flight.wing.manufacturer} ${analysis.flight.wing.model}` : null, basicAnalysis: basicAnalysis.payload },
            });

            console.log(`[deep-analysis:${analysisId}] AI provider responded; saving report`);

            await prisma.$transaction([
                prisma.deepAnalysis.update({
                    where: { id: analysisId },
                    data: { payload, status: DeepAnalysisStatus.COMPLETED, processingError: null, processingJobId: null, creditReserved: false },
                }),
                prisma.flightCoachingAnalysis.update({ where: { flightId: analysis.flightId }, data: { aiPayload: payload, status: DeepAnalysisStatus.COMPLETED, processingError: null } }),
                prisma.flight.update({ where: { id: analysis.flightId }, data: { deepAnalysisCompleted: true } }),
            ]);
            console.log(`[deep-analysis:${analysisId}] AI coaching completed`);
        } catch (error) {
            const processingError = error instanceof Error ? error.message : "Unknown deep-analysis error";
            console.error(`[deep-analysis:${analysisId}] AI coaching failed`, error);
            const isFinalAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);

            if (!isFinalAttempt) {
                await prisma.deepAnalysis.updateMany({
                    where: { id: analysisId, processingJobId },
                    data: { status: DeepAnalysisStatus.QUEUED, processingError },
                });
            } else {
                await prisma.$transaction(async (tx) => {
                    const analysis = await tx.deepAnalysis.findUnique({
                        where: { id: analysisId },
                        include: { flight: { select: { userId: true } } },
                    });
                    if (!analysis || analysis.processingJobId !== processingJobId) return;
                    await tx.deepAnalysis.update({
                        where: { id: analysisId },
                        data: { status: DeepAnalysisStatus.FAILED, processingError, creditReserved: false },
                    });
                    await tx.flightCoachingAnalysis.updateMany({ where: { flightId: analysis.flightId }, data: { status: DeepAnalysisStatus.FAILED, processingError } });
                    if (analysis.creditReserved) {
                        await tx.user.update({
                            where: { id: analysis.flight.userId },
                            data: { deepAnalysisRemaining: { increment: 1 } },
                        });
                    }
                });
            }
            throw error;
        }
    },
        { connection: createWorkerRedisConnection() },
    );

    worker.on("error", (error) => console.error("[deep-analysis-worker] infrastructure error", error));
    worker.on("failed", (job, error) => console.error(`[deep-analysis:${job?.data.analysisId ?? "unknown"}] queue attempt failed`, error.message));
    return worker;
}
