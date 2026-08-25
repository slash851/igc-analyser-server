import { Worker } from "bullmq";
import { FlightStatus } from "@prisma/client";
import { Prisma } from "@prisma/client";

import { createWorkerRedisConnection } from "../config/redis";
import { prisma } from "../config/prisma";

import { IGCParser } from "../igc";

import { calculateDistance } from "../analytics/distance";
import { maxAltitude, minAltitude } from "../analytics/altitude";
import { averageGroundSpeed } from "../analytics/speed";
import { calculateStatistics } from "../analytics/statistics";
import { detectThermals } from "../analytics/thermal/detector";
import { buildFreeFlightReport } from "../analytics/report";
import { buildCoachingMetrics } from "../analytics/coaching";
import { scoreXcFlight } from "../analytics/xc-scoring";
import { flightCoach } from "../services/flight-coach.service";
import { removeFileIfPresent } from "../utils/file-storage";

const parser = new IGCParser();

export function createFlightWorker() {
    const worker = new Worker(
        "flight-processing",
    async (job) => {
        const { flightId, path } = job.data;
        const processingJobId = job.id;
        if (!processingJobId) throw new Error("Flight processing job has no ID.");

        console.log(`[flight:${flightId}] local analysis started (attempt ${job.attemptsMade + 1})`);

        // A retry keeps its job ID. A distinct duplicate job cannot claim a flight
        // that is already owned, so it cannot persist duplicate analyses or wing totals.
        const claim = await prisma.flight.updateMany({
            where: {
                id: flightId,
                status: { not: FlightStatus.COMPLETED },
                OR: [{ processingJobId: null }, { processingJobId }],
            },
            data: {
                status: FlightStatus.PARSING,
                processingError: null,
                processingJobId,
            },
        });
        if (claim.count === 0) {
            console.log(`[flight:${flightId}] skipped: already claimed or completed`);
            return;
        }

        try {
            const flight = await prisma.flight.findUniqueOrThrow({
                where: { id: flightId },
                select: {
                    id: true,
                    userId: true,
                },
            });

            const parsed = await parser.parse(path);

            console.log(`[flight:${flightId}] IGC parsed: ${parsed.fixes.length} GPS fixes`);

            if (!parsed.fixes.length) {
                throw new Error("IGC contains no GPS fixes.");
            }

            //--------------------------------------
            // Wing detection
            //--------------------------------------

            //--------------------------------------
            // Basic analytics
            //--------------------------------------

            await prisma.flight.update({
                where: { id: flightId },
                data: { status: FlightStatus.ANALYZING, processingJobId },
            });
            console.log(`[flight:${flightId}] calculating local statistics, thermals, wind, glides, and XC estimate`);

            const launch = parsed.fixes[0];
            const landing = parsed.fixes.at(-1)!;

            const durationSec = Math.floor(
                (landing.time.getTime() - launch.time.getTime()) / 1000
            );

            const distanceKm = calculateDistance(parsed.fixes);

            const maxAlt = maxAltitude(parsed.fixes);
            const minAlt = minAltitude(parsed.fixes);

            const avgSpeed = averageGroundSpeed(
                distanceKm,
                parsed.fixes
            );

            const stats = calculateStatistics(parsed.fixes);
            const thermals = detectThermals(parsed.fixes);
            const report = buildFreeFlightReport(
                parsed.fixes,
                thermals,
                stats,
                distanceKm,
                avgSpeed,
            );
            // Coaching consumes deterministic metrics only; the optional AI layer
            // interprets this persisted payload after normal flight processing.
            const coachingMetrics = buildCoachingMetrics(
                parsed.fixes,
                thermals,
                distanceKm,
                scoreXcFlight(parsed.fixes),
            );

            await flightCoach.persistDeterministicFlightAnalysis(
                flightId,
                flight.userId,
                coachingMetrics,
            );

            //--------------------------------------
            // Persist everything atomically
            //--------------------------------------

            await prisma.$transaction(async (tx) => {
                let wingId: string | null = null;
                if (parsed.header.gliderType?.trim()) {
                    const parts = parsed.header.gliderType.trim().split(/\s+/);
                    const manufacturer = parts.shift() ?? "Unknown";
                    const model = parts.join(" ") || "Unknown";
                    // PostgreSQL unique indexes treat NULL values as distinct, so use
                    // find-first here to avoid creating duplicate unknown-size wings.
                    const existingWing = await tx.wing.findFirst({
                        where: { userId: flight.userId, manufacturer, model, size: null },
                    });
                    const wing = existingWing
                        ? await tx.wing.update({
                            where: { id: existingWing.id },
                            data: { flightCount: { increment: 1 }, totalDuration: { increment: durationSec } },
                        })
                        : await tx.wing.create({
                            data: {
                                user: { connect: { id: flight.userId } },
                                manufacturer,
                                model,
                                size: null,
                                flightCount: 1,
                                totalDuration: durationSec,
                            },
                        });
                    wingId = wing.id;
                }

                await tx.flightTrack.upsert({
                    where: { flightId },
                    update: { trackJson: parsed.fixes as any },
                    create: {
                        flightId,
                        trackJson: parsed.fixes as any,
                    },
                });

                await tx.flight.update({
                    where: {
                        id: flightId,
                    },
                    data: {
                        wingId,

                        launchTime: launch.time,
                        landingTime: landing.time,

                        durationSec,

                        distanceKm,

                        maxAltitude: maxAlt,
                        minAltitude: minAlt,

                        status: FlightStatus.COMPLETED,
                        processingError: null,
                        processingJobId: null,
                    },
                });

                await tx.analysis.upsert({
                    where: { flightId_kind_version: { flightId, kind: "basic", version: 1 } },
                    update: {
                        payload: {
                            ...report,
                        } as unknown as Prisma.InputJsonValue,
                    },
                    create: {
                        flightId,
                        kind: "basic",
                        version: 1,
                        payload: {
                            ...report,
                        } as unknown as Prisma.InputJsonValue,
                    },
                });
            });

            console.log(`[flight:${flightId}] local analysis completed`);
        } catch (error) {
            console.error(`[flight:${flightId}] local analysis failed`, error);

            const processingError = error instanceof Error
                ? error.message
                : "Unknown flight processing error";

            await prisma.flight.updateMany({
                where: { id: flightId, processingJobId },
                data: {
                    status: FlightStatus.FAILED,
                    processingError,
                },
            });

            // Preserve the source through intermediate retries. A terminal failure
            // cannot be processed and should not leave a local upload behind.
            const attempts = job.opts.attempts ?? 1;
            if (job.attemptsMade + 1 >= attempts) await removeFileIfPresent(path);

            throw error;
        }
    },
        {
            connection: createWorkerRedisConnection(),
        },
    );

    worker.on("error", (error) => console.error("[flight-worker] infrastructure error", error));
    worker.on("failed", (job, error) => console.error(`[flight:${job?.data.flightId ?? "unknown"}] queue attempt failed`, error.message));
    return worker;
}
