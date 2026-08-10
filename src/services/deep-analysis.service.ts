import { Prisma, SubscriptionPlan } from "@prisma/client";
import { prisma } from "../config/prisma";
import { HttpError } from "../utils/http-error";

const NIM_URL = "https://integrate.api.nvidia.com/v1/chat/completions";
const NIM_MODEL = process.env.NVIDIA_MODEL || "openai/gpt-oss-120b";
const MONTH_MS = 31 * 24 * 60 * 60 * 1000;

function extractJson(content: string): Prisma.InputJsonValue {
    const candidate = content.replace(/^```json\s*/i, "").replace(/\s*```$/, "").trim();
    try {
        return JSON.parse(candidate) as Prisma.InputJsonValue;
    } catch {
        throw new HttpError(502, "The AI provider returned an invalid coaching response. Your credit was not used.");
    }
}

export class DeepAnalysisService {
    async analyse(flightId: string, userId: string) {
        const apiKey = process.env.NVIDIA_API_KEY;
        if (!apiKey) throw new HttpError(503, "Deep analysis is unavailable: NVIDIA_API_KEY is not configured.");

        const flight = await prisma.flight.findFirst({
            where: { id: flightId, userId, status: "COMPLETED" },
            include: { analyses: { where: { kind: "basic" }, orderBy: { createdAt: "desc" }, take: 1 }, wing: true },
        });
        if (!flight) throw new HttpError(404, "Completed flight not found");
        if (!flight.analyses[0]) throw new HttpError(409, "Basic analysis is not available for this flight yet.");

        const reserved = await this.reserveCredit(userId);
        try {
            const response = await fetch(NIM_URL, {
                method: "POST",
                headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
                body: JSON.stringify({
                    model: NIM_MODEL,
                    temperature: 0.2,
                    top_p: 0.9,
                    max_tokens: 2200,
                    response_format: { type: "json_object" },
                    messages: [
                        { role: "system", content: "You are a cautious paragliding coach. Return valid JSON only. Do not invent measurements. This is post-flight education, never in-flight safety advice." },
                        { role: "user", content: JSON.stringify({
                            task: "Analyse this deterministic IGC report. Return {overview, doneWell: string[], improvements: [{area, observation, practicalFix}], thermalCentering, thermalLossAnalysis, decisionQuality, glidePerformance, xcPerformance, windUtilization, pilotTakeaway, safetyNote}. Be specific, acknowledge uncertainty, and base claims only on data provided.",
                            flight: { durationSec: flight.durationSec, distanceKm: flight.distanceKm, maxAltitude: flight.maxAltitude, minAltitude: flight.minAltitude, wing: flight.wing ? `${flight.wing.manufacturer} ${flight.wing.model}` : undefined },
                            analysis: flight.analyses[0].payload,
                        }), },
                    ],
                }),
                signal: AbortSignal.timeout(45_000),
            });
            if (!response.ok) throw new HttpError(502, "The AI provider could not complete the coaching analysis.");
            const body = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
            const content = body.choices?.[0]?.message?.content;
            if (!content) throw new HttpError(502, "The AI provider returned an empty coaching response.");
            const payload = extractJson(content);
            const analysis = await prisma.deepAnalysis.create({ data: { flightId, model: NIM_MODEL, payload } });
            await prisma.flight.update({ where: { id: flightId }, data: { deepAnalysisCompleted: true } });
            return analysis;
        } catch (error) {
            if (reserved) await prisma.user.update({ where: { id: userId }, data: { deepAnalysisRemaining: { increment: 1 } } });
            throw error;
        }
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
