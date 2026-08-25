import { DeepAnalysisStatus, Prisma, SubscriptionPlan } from "@prisma/client";
import { prisma } from "../config/prisma";
import { DEEP_ANALYSIS_ATTEMPTS, deepAnalysisQueue } from "../queues/flight.queue";
import { HttpError } from "../utils/http-error";

const NIM_URL = "https://integrate.api.nvidia.com/v1/chat/completions";
const GOOGLE_AI_URL = "https://generativelanguage.googleapis.com/v1beta/models";
export const NIM_MODEL = process.env.NVIDIA_MODEL || "openai/gpt-oss-120b";
export const GOOGLE_AI_MODEL = process.env.GOOGLE_AI_MODEL || "gemini-3.7-flash";
const MONTH_MS = 31 * 24 * 60 * 60 * 1000;
const DEFAULT_NVIDIA_REQUEST_TIMEOUT_MS = 180_000;
const DEFAULT_GOOGLE_AI_REQUEST_TIMEOUT_MS = 180_000;
const exhaustedGoogleAiTokens = new Set<string>();

function getNvidiaRequestTimeoutMs(): number {
    const configuredTimeout = Number(process.env.NVIDIA_REQUEST_TIMEOUT_MS);
    return Number.isFinite(configuredTimeout) && configuredTimeout > 0
        ? Math.floor(configuredTimeout)
        : DEFAULT_NVIDIA_REQUEST_TIMEOUT_MS;
}

function getGoogleAiRequestTimeoutMs(): number {
    const configuredTimeout = Number(process.env.GOOGLE_AI_REQUEST_TIMEOUT_MS);
    return Number.isFinite(configuredTimeout) && configuredTimeout > 0
        ? Math.floor(configuredTimeout)
        : DEFAULT_GOOGLE_AI_REQUEST_TIMEOUT_MS;
}

function getGoogleAiTokens(): string[] {
    return Array.from({ length: 5 }, (_, index) => process.env[`GOOGLE_AI_${index + 1}`]?.trim())
        .filter((token): token is string => Boolean(token));
}

function hasAiProvider(): boolean {
    return getGoogleAiTokens().length > 0 || Boolean(process.env.NVIDIA_API_KEY);
}

function selectedModel(): string {
    return getGoogleAiTokens().length > 0 ? GOOGLE_AI_MODEL : NIM_MODEL;
}

function extractJson(content: string): Prisma.InputJsonValue {
    const candidate = content.replace(/^```json\s*/i, "").replace(/\s*```$/, "").trim();
    try {
        return JSON.parse(candidate) as Prisma.InputJsonValue;
    } catch {
        throw new HttpError(502, "The AI provider returned an invalid coaching response.");
    }
}

type AiRequest = {
    systemPrompt: string;
    userPayload: unknown;
    maxTokens: number;
    unavailableMessage: string;
    failureMessage: string;
    emptyMessage: string;
};

async function requestWithNvidia(request: AiRequest): Promise<Prisma.InputJsonValue> {
    const apiKey = process.env.NVIDIA_API_KEY;
    if (!apiKey) throw new HttpError(503, request.unavailableMessage);

    const response = await fetch(NIM_URL, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
            model: NIM_MODEL,
            temperature: 0.2,
            top_p: 0.9,
            max_tokens: request.maxTokens,
            response_format: { type: "json_object" },
            messages: [
                { role: "system", content: request.systemPrompt },
                { role: "user", content: JSON.stringify(request.userPayload) },
            ],
        }),
        signal: AbortSignal.timeout(getNvidiaRequestTimeoutMs()),
    });
    if (!response.ok) throw new HttpError(502, request.failureMessage);
    const body = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
    const content = body.choices?.[0]?.message?.content;
    if (!content) throw new HttpError(502, request.emptyMessage);
    return extractJson(content);
}

async function isGoogleQuotaFailure(response: Response): Promise<boolean> {
    if (response.status === 429) return true;
    if (response.status !== 403) return false;
    const body = await response.text();
    return /RESOURCE_EXHAUSTED|quota/i.test(body);
}

async function requestWithGoogleAi(request: AiRequest): Promise<Prisma.InputJsonValue | undefined> {
    const tokens = getGoogleAiTokens().filter((token) => !exhaustedGoogleAiTokens.has(token));
    for (const apiKey of tokens) {
        const response = await fetch(`${GOOGLE_AI_URL}/${GOOGLE_AI_MODEL}:generateContent`, {
            method: "POST",
            headers: { "x-goog-api-key": apiKey, "Content-Type": "application/json" },
            body: JSON.stringify({
                systemInstruction: { parts: [{ text: request.systemPrompt }] },
                contents: [{ role: "user", parts: [{ text: JSON.stringify(request.userPayload) }] }],
                generationConfig: {
                    temperature: 0.2,
                    topP: 0.9,
                    maxOutputTokens: request.maxTokens,
                    responseMimeType: "application/json",
                },
            }),
            signal: AbortSignal.timeout(getGoogleAiRequestTimeoutMs()),
        });
        if (response.ok) {
            const body = await response.json() as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
            const content = body.candidates?.[0]?.content?.parts?.map((part) => part.text ?? "").join("").trim();
            if (!content) throw new HttpError(502, request.emptyMessage);
            return extractJson(content);
        }
        if (await isGoogleQuotaFailure(response)) {
            exhaustedGoogleAiTokens.add(apiKey);
            continue;
        }
        // A malformed request, disabled API, invalid key, or unavailable model
        // cannot be fixed by retrying the same job. Keep the endpoint status in
        // logs (never the response body or API key), then use the configured
        // NVIDIA fallback instead of failing the coaching job.
        console.warn(`[ai-provider] Google AI Studio returned ${response.status}; using NVIDIA fallback.`);
        return undefined;
    }
    return undefined;
}

async function requestAi(request: AiRequest): Promise<Prisma.InputJsonValue> {
    // Google AI Studio is primary. NVIDIA is reserved for when every configured
    // Google key has returned a quota-limit response, or when no Google key exists.
    if (getGoogleAiTokens().length > 0) {
        const googleResponse = await requestWithGoogleAi(request);
        if (googleResponse) return googleResponse;
    }
    return requestWithNvidia(request);
}

export async function requestCoaching(payload: unknown): Promise<Prisma.InputJsonValue> {
    return requestAi({
        systemPrompt: "You are a cautious paragliding coach. Return valid JSON only. Do not invent measurements. This is post-flight education, never in-flight safety advice.",
        userPayload: {
            task: "Analyse this deterministic IGC report. Return {overview, doneWell: string[], improvements: [{area, observation, practicalFix}], thermalCentering, thermalLossAnalysis, decisionQuality, glidePerformance, xcPerformance, windUtilization, pilotTakeaway, safetyNote}. Be specific, acknowledge uncertainty, and base claims only on data provided.",
            analysis: payload,
        },
        maxTokens: 2200,
        unavailableMessage: "Deep analysis is unavailable: configure GOOGLE_AI_1 through GOOGLE_AI_5 or NVIDIA_API_KEY.",
        failureMessage: "The AI provider could not complete the coaching analysis.",
        emptyMessage: "The AI provider returned an empty coaching response.",
    });
}

const FLIGHT_COACH_AREA_IDS = [
    "flightOverview", "launchAndInitialClimb", "thermalIdentificationAndCentering", "climbingEfficiency",
    "thermalEntryAndExit", "transitionsAndGlides", "heightManagement", "lowSaves", "routeChoice",
    "xcStrategy", "terrainUse", "decisionMaking", "riskManagement", "speedAndEfficiency", "finalGlide",
] as const;
const FLIGHT_COACH_RATING_IDS = [
    "thermalCentering", "thermalSelection", "climbingEfficiency", "transitionEfficiency", "routeSelection",
    "heightManagement", "decisionMaking", "riskManagement", "xcStrategy", "overallEfficiency",
] as const;

export const FLIGHT_COACH_SYSTEM_PROMPT = `You are an expert paragliding flight analyst and experienced XC paragliding coach. Analyse supplied IGC-derived data to improve the pilot's future flying; do not merely restate statistics. This is post-flight education only, never in-flight safety instruction.

SOURCE AND REASONING RULES
- Treat supplied deterministic IGC metrics, detected thermals, glides, decision points, and history as the source of truth.
- Every finding must be labelled FACT (directly measurable), ESTIMATE (calculated/approximated from the track), or INTERPRETATION (a cautious coaching conclusion). Include evidence for every important claim.
- Clearly distinguish a measured fact from coaching interpretation. Never invent weather, wind, cloudbase, terrain clearance, airspeed, pilot intention, visual observations, thermal structure, GPS positions, timestamps, or previous flights. Ground speed is not airspeed.
- Do not equate a poor outcome with a bad decision or a successful outcome with a good decision. Avoid hindsight bias. An alternative decision must be described as unproven unless the supplied data demonstrates it.
- Use timestamps, coordinates, altitude, climb rate, distance, glide ratio, and decision-point IDs only when they are supplied. Otherwise state INSUFFICIENT_DATA.
- Explain why each positive observation matters and what to continue doing. For each criticism, explain why it matters and the practical action to take next time. Prioritize high-impact improvements. Evaluate risk without making unsupported safety claims.

THERMAL AND TRANSITION ANALYSIS
- For significant supplied thermals, assess entry/exit altitude, height gained, duration, average and maximum climb, consistency, apparent centering efficiency, weak-lift time, and whether the data supports leaving early/staying long or following the strongest lift. Mark unavailable measures as INSUFFICIENT_DATA.
- For supplied glides, assess departure/arrival altitude, distance, altitude loss, approximate glide ratio, ground speed, route efficiency, arrival margin only when data supports it, and search for the next lift source. Never infer airspeed from ground speed.

RETURN ONLY valid JSON. Always return this exact versioned structure; include every key even when the value is an empty array or an INSUFFICIENT_DATA finding. Keep findings concise so reports remain comparable across flights.
{
  "schemaVersion": "1.0",
  "summary": "string",
  "flightRating": { "overall": 1, "confidence": "LOW|MEDIUM|HIGH", "evidence": ["string"] },
  "ratings": {
    "thermalCentering": { "score": 1, "evidence": ["string"], "confidence": "LOW|MEDIUM|HIGH" },
    "thermalSelection": { "score": 1, "evidence": ["string"], "confidence": "LOW|MEDIUM|HIGH" },
    "climbingEfficiency": { "score": 1, "evidence": ["string"], "confidence": "LOW|MEDIUM|HIGH" },
    "transitionEfficiency": { "score": 1, "evidence": ["string"], "confidence": "LOW|MEDIUM|HIGH" },
    "routeSelection": { "score": 1, "evidence": ["string"], "confidence": "LOW|MEDIUM|HIGH" },
    "heightManagement": { "score": 1, "evidence": ["string"], "confidence": "LOW|MEDIUM|HIGH" },
    "decisionMaking": { "score": 1, "evidence": ["string"], "confidence": "LOW|MEDIUM|HIGH" },
    "riskManagement": { "score": 1, "evidence": ["string"], "confidence": "LOW|MEDIUM|HIGH" },
    "xcStrategy": { "score": 1, "evidence": ["string"], "confidence": "LOW|MEDIUM|HIGH" },
    "overallEfficiency": { "score": 1, "evidence": ["string"], "confidence": "LOW|MEDIUM|HIGH" }
  },
  "xcSkillLevel": "Beginner|Developing XC pilot|Intermediate XC pilot|Advanced XC pilot|Highly experienced XC pilot|INSUFFICIENT_DATA",
  "analysisAreas": {
    "flightOverview": { "classification": "FACT|ESTIMATE|INTERPRETATION|INSUFFICIENT_DATA", "finding": "string", "evidence": ["string"], "nextAction": "string|null" },
    "launchAndInitialClimb": { "classification": "...", "finding": "string", "evidence": ["string"], "nextAction": "string|null" },
    "thermalIdentificationAndCentering": { "classification": "...", "finding": "string", "evidence": ["string"], "nextAction": "string|null" },
    "climbingEfficiency": { "classification": "...", "finding": "string", "evidence": ["string"], "nextAction": "string|null" },
    "thermalEntryAndExit": { "classification": "...", "finding": "string", "evidence": ["string"], "nextAction": "string|null" },
    "transitionsAndGlides": { "classification": "...", "finding": "string", "evidence": ["string"], "nextAction": "string|null" },
    "heightManagement": { "classification": "...", "finding": "string", "evidence": ["string"], "nextAction": "string|null" },
    "lowSaves": { "classification": "...", "finding": "string", "evidence": ["string"], "nextAction": "string|null" },
    "routeChoice": { "classification": "...", "finding": "string", "evidence": ["string"], "nextAction": "string|null" },
    "xcStrategy": { "classification": "...", "finding": "string", "evidence": ["string"], "nextAction": "string|null" },
    "terrainUse": { "classification": "...", "finding": "string", "evidence": ["string"], "nextAction": "string|null" },
    "decisionMaking": { "classification": "...", "finding": "string", "evidence": ["string"], "nextAction": "string|null" },
    "riskManagement": { "classification": "...", "finding": "string", "evidence": ["string"], "nextAction": "string|null" },
    "speedAndEfficiency": { "classification": "...", "finding": "string", "evidence": ["string"], "nextAction": "string|null" },
    "finalGlide": { "classification": "...", "finding": "string", "evidence": ["string"], "nextAction": "string|null" }
  },
  "strengths": [{ "title": "string", "classification": "FACT|ESTIMATE|INTERPRETATION", "evidence": ["string"], "continueDoing": "string" }],
  "improvements": [{ "area": "string", "title": "string", "description": "string", "classification": "FACT|ESTIMATE|INTERPRETATION", "evidence": ["string"], "practicalFix": "string", "priority": "HIGH|MEDIUM|LOW" }],
  "weaknesses": [{ "title": "string", "description": "string", "evidence": ["string"], "nextAction": "string" }],
  "reviewMoments": [{ "title": "string", "classification": "FACT|ESTIMATE|INTERPRETATION", "timestamp": "ISO-8601|null", "coordinates": { "latitude": "number|null", "longitude": "number|null" }, "altitudeM": "number|null", "evidence": ["string"], "reviewQuestion": "string" }],
  "missedOpportunities": [{ "title": "string", "evidence": ["string"], "alternative": "string", "certainty": "UNPROVEN|SUPPORTED" }],
  "trainingExercises": [{ "title": "string", "purpose": "string", "howToPractice": "string", "successMeasure": "string" }],
  "nextFlightGoals": [{ "title": "string", "category": "string", "metric": "thermals.aggregate.averageClimbMps|glides.aggregate.averageGlideRatio|glides.aggregate.averageAltitudeLostM|thermals.aggregate.timeThermallingPercent|general.xcDistanceKm", "baseline": "number", "target": "number", "unit": "string", "description": "string" }],
  "coachsTakeaway": "string",
  "limitations": ["string"],
  "decisionPoints": [],
  "previousGoals": [],
  "patterns": [],
  "followUpQuestions": []
}
Return exactly 3 strengths, exactly 3 weaknesses, up to 5 reviewMoments, up to 5 missedOpportunities, 3 to 5 trainingExercises, and 1 to 3 measurable nextFlightGoals. Scores are integers 1–10; use a low confidence score or INSUFFICIENT_DATA when evidence is weak.`;

function validateFlightCoachResponse(value: Prisma.InputJsonValue): Prisma.InputJsonValue {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new HttpError(502, "The AI provider returned an invalid flight-coach response.");
    const data = value as Record<string, unknown>;
    const ratings = data.ratings;
    const analysisAreas = data.analysisAreas;
    const hasAllRatings = ratings && typeof ratings === "object" && !Array.isArray(ratings)
        && FLIGHT_COACH_RATING_IDS.every((rating) => {
            const value = (ratings as Record<string, unknown>)[rating];
            return value && typeof value === "object" && !Array.isArray(value)
                && Number.isInteger((value as Record<string, unknown>).score)
                && Number((value as Record<string, unknown>).score) >= 1
                && Number((value as Record<string, unknown>).score) <= 10
                && Array.isArray((value as Record<string, unknown>).evidence)
                && typeof (value as Record<string, unknown>).confidence === "string";
        });
    const hasAllAnalysisAreas = analysisAreas && typeof analysisAreas === "object" && !Array.isArray(analysisAreas)
        && FLIGHT_COACH_AREA_IDS.every((area) => Object.hasOwn(analysisAreas, area));
    const requiredArrays = ["strengths", "improvements", "weaknesses", "reviewMoments", "missedOpportunities", "trainingExercises", "nextFlightGoals", "limitations"];
    if (
        data.schemaVersion !== "1.0"
        || typeof data.summary !== "string"
        || typeof data.coachsTakeaway !== "string"
        || !hasAllRatings
        || !hasAllAnalysisAreas
        || requiredArrays.some((key) => !Array.isArray(data[key]))
    ) throw new HttpError(502, "The AI provider returned an incomplete flight-coach response.");
    return value;
}

export async function requestFlightCoach(payload: unknown): Promise<Prisma.InputJsonValue> {
    const response = await requestAi({
        systemPrompt: FLIGHT_COACH_SYSTEM_PROMPT,
        userPayload: payload,
        maxTokens: 5000,
        unavailableMessage: "AI Flight Coach is unavailable: configure GOOGLE_AI_1 through GOOGLE_AI_5 or NVIDIA_API_KEY.",
        failureMessage: "The AI provider could not complete the flight-coach analysis.",
        emptyMessage: "The AI provider returned an empty flight-coach response.",
    });
    return validateFlightCoachResponse(response);
}

export class DeepAnalysisService {
    async enqueue(flightId: string, userId: string) {
        if (!hasAiProvider()) {
            throw new HttpError(503, "Deep analysis is unavailable: configure GOOGLE_AI_1 through GOOGLE_AI_5 or NVIDIA_API_KEY.");
        }

        const flight = await prisma.flight.findFirst({
            where: { id: flightId, userId, status: "COMPLETED" },
            include: { analyses: { where: { kind: "basic" }, orderBy: { createdAt: "desc" }, take: 1 }, wing: true },
        });
        if (!flight) throw new HttpError(404, "Completed flight not found");
        if (!flight.analyses[0]) throw new HttpError(409, "Basic analysis is not available for this flight yet.");

        const active = await prisma.deepAnalysis.findFirst({
            where: { flightId, status: { in: [DeepAnalysisStatus.QUEUED, DeepAnalysisStatus.PROCESSING, DeepAnalysisStatus.COMPLETED] } },
        });
        if (active) throw new HttpError(409, "A deep analysis already exists for this flight.");

        const reserved = await this.reserveCredit(userId);
        const analysis = await prisma.deepAnalysis.create({
            data: { flightId, model: selectedModel(), creditReserved: reserved },
        });
        try {
            await deepAnalysisQueue.add(
                "coach",
                { analysisId: analysis.id },
                {
                    jobId: analysis.id,
                    attempts: DEEP_ANALYSIS_ATTEMPTS,
                    removeOnComplete: 100,
                    removeOnFail: 100,
                },
            );
        } catch (error) {
            await prisma.$transaction(async (tx) => {
                await tx.deepAnalysis.delete({ where: { id: analysis.id } });
                if (reserved) await tx.user.update({ where: { id: userId }, data: { deepAnalysisRemaining: { increment: 1 } } });
            });
            throw new HttpError(503, "Deep analysis is temporarily unavailable. Try again shortly.");
        }
        return analysis;
    }

    private async reserveCredit(userId: string): Promise<boolean> {
        return prisma.$transaction(async (tx) => {
            const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { subscriptionPlan: true, deepAnalysisRemaining: true, deepAnalysisResetAt: true } });
            if (user.subscriptionPlan === SubscriptionPlan.PREMIUM) return false;
            const resetDue = user.deepAnalysisResetAt.getTime() + MONTH_MS <= Date.now();
            const credits = resetDue ? 2 : user.deepAnalysisRemaining;
            if (credits <= 0) throw new HttpError(402, "Your two monthly deep-analysis credits are used. Upgrade to Premium or wait for the next monthly reset.");
            await tx.user.update({ where: { id: userId }, data: { deepAnalysisRemaining: credits - 1, deepAnalysisResetAt: resetDue ? new Date() : undefined } });
            return true;
        });
    }
}
