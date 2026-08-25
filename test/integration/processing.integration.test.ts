import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";

const configured = Boolean(process.env.TEST_DATABASE_URL && process.env.TEST_REDIS_HOST);

async function waitFor<T>(read: () => Promise<T>, ready: (value: T) => boolean, timeoutMs = 15_000): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        const value = await read();
        if (ready(value)) return value;
        await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error("Timed out waiting for background processing.");
}

test("processes flight jobs once and completes/refunds queued deep analyses", { skip: !configured }, async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL!;
    process.env.REDIS_HOST = process.env.TEST_REDIS_HOST!;
    process.env.REDIS_PORT = process.env.TEST_REDIS_PORT || "6379";
    process.env.NVIDIA_API_KEY = "integration-test-key";

    const { prisma } = await import("../../src/config/prisma");
    const { redis } = await import("../../src/config/redis");
    const { flightQueue, deepAnalysisQueue } = await import("../../src/queues/flight.queue");
    const { createFlightWorker } = await import("../../src/workers/flight.worker");
    const { createDeepAnalysisWorker } = await import("../../src/workers/deep-analysis.worker");
    const { DeepAnalysisService } = await import("../../src/services/deep-analysis.service");

    const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const user = await prisma.user.create({
        data: { name: "Integration Pilot", email: `integration-${suffix}@example.com`, passwordHash: "not-used-in-test" },
    });
    const flightWorker = createFlightWorker();
    const deepWorker = createDeepAnalysisWorker();
    const originalFetch = globalThis.fetch;

    try {
        await Promise.all([flightWorker.waitUntilReady(), deepWorker.waitUntilReady()]);

        const flight = await prisma.flight.create({
            data: { userId: user.id, filename: "test.igc", originalFile: path.join(process.cwd(), "test.igc") },
        });
        const jobOptions = { jobId: flight.id, attempts: 1, removeOnComplete: true, removeOnFail: true };
        const firstJob = await flightQueue.add("process", { flightId: flight.id, path: path.join(process.cwd(), "test.igc") }, jobOptions);
        const duplicateJob = await flightQueue.add("process", { flightId: flight.id, path: path.join(process.cwd(), "test.igc") }, jobOptions);
        assert.equal(duplicateJob.id, firstJob.id, "a flight has exactly one queue job");

        const completedFlight = await waitFor(
            () => prisma.flight.findUniqueOrThrow({ where: { id: flight.id }, include: { analyses: true, wing: true } }),
            (value) => value.status === "COMPLETED",
        );
        assert.equal(completedFlight.analyses.filter((analysis) => analysis.kind === "basic").length, 1);
        assert.equal(completedFlight.wing?.flightCount, 1);

        globalThis.fetch = (async () => new Response(JSON.stringify({
            choices: [{ message: { content: JSON.stringify({ overview: "Useful coaching" }) } }],
        }), { status: 200, headers: { "Content-Type": "application/json" } })) as typeof fetch;
        const coaching = new DeepAnalysisService();
        const queued = await coaching.enqueue(flight.id, user.id);
        const completedAnalysis = await waitFor(
            () => prisma.deepAnalysis.findUniqueOrThrow({ where: { id: queued.id } }),
            (value) => value.status === "COMPLETED",
        );
        assert.equal((completedAnalysis.payload as { overview: string }).overview, "Useful coaching");
        assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).deepAnalysisRemaining, 1);

        const failedFlight = await prisma.flight.create({
            data: {
                userId: user.id,
                filename: "failed-deep.igc",
                originalFile: path.join(process.cwd(), "test.igc"),
                status: "COMPLETED",
            },
        });
        await prisma.analysis.create({ data: { flightId: failedFlight.id, kind: "basic", version: 1, payload: { summary: {} } } });
        globalThis.fetch = (async () => new Response("provider failure", { status: 503 })) as typeof fetch;
        const failedQueued = await coaching.enqueue(failedFlight.id, user.id);
        const failedAnalysis = await waitFor(
            () => prisma.deepAnalysis.findUniqueOrThrow({ where: { id: failedQueued.id } }),
            (value) => value.status === "FAILED",
        );
        assert.match(failedAnalysis.processingError ?? "", /provider could not complete/i);
        assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).deepAnalysisRemaining, 1, "a terminal failure refunds its credit");
    } finally {
        globalThis.fetch = originalFetch;
        await Promise.all([flightWorker.close(), deepWorker.close()]);
        await Promise.all([flightQueue.drain(true), deepAnalysisQueue.drain(true)]);
        await prisma.user.delete({ where: { id: user.id } }).catch(() => undefined);
        await Promise.all([flightQueue.close(), deepAnalysisQueue.close(), redis.quit(), prisma.$disconnect()]);
    }
});
