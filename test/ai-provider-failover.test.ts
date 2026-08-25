import assert from "node:assert/strict";
import test from "node:test";

const analysisAreas = Object.fromEntries([
    "flightOverview", "launchAndInitialClimb", "thermalIdentificationAndCentering", "climbingEfficiency",
    "thermalEntryAndExit", "transitionsAndGlides", "heightManagement", "lowSaves", "routeChoice",
    "xcStrategy", "terrainUse", "decisionMaking", "riskManagement", "speedAndEfficiency", "finalGlide",
].map((area) => [area, { classification: "INSUFFICIENT_DATA", finding: "Insufficient data.", evidence: [], nextAction: null }]));
const ratings = Object.fromEntries([
    "thermalCentering", "thermalSelection", "climbingEfficiency", "transitionEfficiency", "routeSelection",
    "heightManagement", "decisionMaking", "riskManagement", "xcStrategy", "overallEfficiency",
].map((rating) => [rating, { score: 1, evidence: [], confidence: "LOW" }]));

function validFlightCoachResponse() {
    return {
        schemaVersion: "1.0", summary: "Fallback response", coachsTakeaway: "Use the available data.",
        ratings, analysisAreas, strengths: [], improvements: [], weaknesses: [], reviewMoments: [],
        missedOpportunities: [], trainingExercises: [], nextFlightGoals: [], limitations: [],
    };
}

test("uses Google AI Studio keys in order, then falls back to NVIDIA after quota exhaustion", async () => {
    const googleTokenNames = Array.from({ length: 5 }, (_, index) => `GOOGLE_AI_${index + 1}`);
    const previousEnvironment = new Map(googleTokenNames.concat("NVIDIA_API_KEY").map((name) => [name, process.env[name]]));
    const originalFetch = globalThis.fetch;
    const calls: Array<{ url: string; headers: Headers }> = [];

    for (const [index, name] of googleTokenNames.entries()) process.env[name] = `google-key-${index + 1}`;
    process.env.NVIDIA_API_KEY = "nvidia-key";

    globalThis.fetch = (async (input, init) => {
        const url = String(input);
        calls.push({ url, headers: new Headers(init?.headers) });
        if (url.includes("generativelanguage.googleapis.com")) {
            return new Response(JSON.stringify({ error: { status: "RESOURCE_EXHAUSTED" } }), { status: 429 });
        }
        return new Response(JSON.stringify({
            choices: [{ message: { content: JSON.stringify(validFlightCoachResponse()) } }],
        }), { status: 200, headers: { "Content-Type": "application/json" } });
    }) as typeof fetch;

    try {
        const { requestFlightCoach } = await import("../src/services/deep-analysis.service");
        const result = await requestFlightCoach({ flight: "test" });

        assert.equal((result as { summary: string }).summary, "Fallback response");
        assert.equal(calls.length, 6);
        assert.deepEqual(
            calls.slice(0, 5).map((call) => call.headers.get("x-goog-api-key")),
            ["google-key-1", "google-key-2", "google-key-3", "google-key-4", "google-key-5"],
        );
        assert.match(calls[5].url, /integrate\.api\.nvidia\.com/);
        assert.equal(calls[5].headers.get("authorization"), "Bearer nvidia-key");
    } finally {
        globalThis.fetch = originalFetch;
        for (const [name, value] of previousEnvironment) {
            if (value === undefined) delete process.env[name];
            else process.env[name] = value;
        }
    }
});

test("falls back to NVIDIA when Google AI Studio rejects a request", async () => {
    const previousGoogleToken = process.env.GOOGLE_AI_1;
    const previousNvidiaToken = process.env.NVIDIA_API_KEY;
    const originalFetch = globalThis.fetch;
    const calls: string[] = [];
    process.env.GOOGLE_AI_1 = "google-key-rejected";
    process.env.NVIDIA_API_KEY = "nvidia-key";

    globalThis.fetch = (async (input) => {
        const url = String(input);
        calls.push(url);
        if (url.includes("generativelanguage.googleapis.com")) return new Response("bad request", { status: 400 });
        return new Response(JSON.stringify({
            choices: [{ message: { content: JSON.stringify(validFlightCoachResponse()) } }],
        }), { status: 200, headers: { "Content-Type": "application/json" } });
    }) as typeof fetch;

    try {
        const { requestFlightCoach } = await import("../src/services/deep-analysis.service");
        const result = await requestFlightCoach({ flight: "test" });
        assert.equal((result as { summary: string }).summary, "Fallback response");
        assert.equal(calls.length, 2);
    } finally {
        globalThis.fetch = originalFetch;
        if (previousGoogleToken === undefined) delete process.env.GOOGLE_AI_1;
        else process.env.GOOGLE_AI_1 = previousGoogleToken;
        if (previousNvidiaToken === undefined) delete process.env.NVIDIA_API_KEY;
        else process.env.NVIDIA_API_KEY = previousNvidiaToken;
    }
});
