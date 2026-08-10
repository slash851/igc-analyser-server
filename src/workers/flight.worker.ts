import { Worker } from "bullmq";
import { FlightStatus } from "@prisma/client";
import { Prisma } from "@prisma/client";

import { redis } from "../config/redis";
import { prisma } from "../config/prisma";

import { IGCParser } from "../igc";

import { calculateDistance } from "../analytics/distance";
import { maxAltitude, minAltitude } from "../analytics/altitude";
import { averageGroundSpeed } from "../analytics/speed";
import { calculateStatistics } from "../analytics/statistics";
import { detectThermals } from "../analytics/thermal/detector";
import { buildFreeFlightReport } from "../analytics/report";

const parser = new IGCParser();

new Worker(
    "flight-processing",
    async (job) => {
        const { flightId, path } = job.data;

        console.log(`Processing flight ${flightId}`);

        await prisma.flight.update({
            where: { id: flightId },
            data: {
                status: FlightStatus.PARSING,
                processingError: null,
            },
        });

        try {
            const flight = await prisma.flight.findUniqueOrThrow({
                where: { id: flightId },
                select: {
                    id: true,
                    userId: true,
                },
            });

            const parsed = await parser.parse(path);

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
                data: { status: FlightStatus.ANALYZING },
            });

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

                await tx.flightTrack.create({
                    data: {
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
                    },
                });

                await tx.analysis.create({
                    data: {
                        flightId,
                        kind: "basic",
                        version: 1,
                        payload: {
                            ...report,
                        } as unknown as Prisma.InputJsonValue,
                    },
                });
            });

            console.log(`Finished flight ${flightId}`);
        } catch (error) {
            console.error(error);

            const processingError = error instanceof Error
                ? error.message
                : "Unknown flight processing error";

            await prisma.flight.update({
                where: {
                    id: flightId,
                },
                data: {
                    status: FlightStatus.FAILED,
                    processingError,
                },
            });

            throw error;
        }
    },
    {
        connection: redis,
    }
);
