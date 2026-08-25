import { CoachingGoalStatus, Prisma } from "@prisma/client";
import { prisma } from "../config/prisma";
import { requestFlightCoach } from "./deep-analysis.service";

type JsonObject = Record<string, unknown>;

function asObject(value: unknown): JsonObject { return value && typeof value === "object" && !Array.isArray(value) ? value as JsonObject : {}; }
function nestedNumber(payload: unknown, path: string): number | null {
    let value: unknown = payload;
    for (const part of path.split(".")) value = asObject(value)[part];
    return typeof value === "number" && Number.isFinite(value) ? value : null;
}
function round(value: number): number { return Number(value.toFixed(2)); }

export const COACH_METRICS = {
    thermalAverageClimb: "thermals.aggregate.averageClimbMps",
    glideEfficiency: "glides.aggregate.averageGlideRatio",
    transitionAltitudeLoss: "glides.aggregate.averageAltitudeLostM",
    thermalTime: "thermals.aggregate.timeThermallingPercent",
    xcDistance: "general.xcDistanceKm",
} as const;

export class FlightCoachService {
    async persistAiGoals(userId: string, flightId: string, aiPayload: unknown) {
        const goals = asObject(aiPayload).nextFlightGoals;
        if (!Array.isArray(goals)) return;
        const allowed = new Set(Object.values(COACH_METRICS));
        const existing = await prisma.coachingGoal.count({ where: { userId, status: { in: ["ACTIVE", "IMPROVING"] } } });
        if (existing >= 3) return;
        const candidates: Prisma.CoachingGoalCreateManyInput[] = [];
        for (const value of goals.slice(0, 3 - existing)) {
            const goal = asObject(value);
            const metric = typeof goal.metric === "string" ? goal.metric : "";
            const baseline = typeof goal.baseline === "number" ? goal.baseline : null;
            const target = typeof goal.target === "number" ? goal.target : null;
            if (!allowed.has(metric as typeof COACH_METRICS[keyof typeof COACH_METRICS]) || baseline === null || target === null || typeof goal.title !== "string") continue;
            candidates.push({ userId, createdFromFlightId: flightId, category: typeof goal.category === "string" ? goal.category : "FLIGHT_TECHNIQUE", metric, description: typeof goal.description === "string" ? goal.description : goal.title, baseline, target, unit: typeof goal.unit === "string" ? goal.unit : null, evidence: { source: "ai-flight-coach", title: goal.title, deterministicMetric: metric } });
        }
        if (candidates.length) await prisma.coachingGoal.createMany({ data: candidates });
    }

    async persistDeterministicFlightAnalysis(flightId: string, userId: string, payload: JsonObject) {
        const decisionPoints = Array.isArray(payload.decisionPoints) ? payload.decisionPoints.map(asObject) : [];
        await prisma.$transaction(async (tx) => {
            await tx.flightCoachingAnalysis.upsert({
                where: { flightId },
                update: { deterministicPayload: payload as Prisma.InputJsonValue, status: "QUEUED", processingError: null },
                create: { flightId, deterministicPayload: payload as Prisma.InputJsonValue, status: "QUEUED" },
            });
            await tx.flightDecisionPoint.deleteMany({ where: { flightId } });
            if (decisionPoints.length) await tx.flightDecisionPoint.createMany({
                data: decisionPoints.map((point) => ({
                    flightId, type: String(point.type ?? "OBSERVED"), fixIndex: Number(point.index ?? 0), occurredAt: new Date(String(point.timestamp)), payload: point as Prisma.InputJsonValue,
                })),
            });
        });
        await this.ensureBaselineGoals(userId, flightId, payload);
        await this.evaluateActiveGoals(userId, flightId, payload);
    }

    private async ensureBaselineGoals(userId: string, flightId: string, payload: JsonObject) {
        const existing = await prisma.coachingGoal.count({ where: { userId } });
        if (existing > 0) return;
        const thermalBaseline = nestedNumber(payload, COACH_METRICS.thermalAverageClimb);
        const glideBaseline = nestedNumber(payload, COACH_METRICS.glideEfficiency);
        const goals = [] as Prisma.CoachingGoalCreateManyInput[];
        if (thermalBaseline !== null && thermalBaseline > 0) goals.push({ userId, createdFromFlightId: flightId, category: "THERMAL_EFFICIENCY", metric: COACH_METRICS.thermalAverageClimb, description: "Increase average detected thermal climb rate by 0.2 m/s.", baseline: thermalBaseline, target: round(thermalBaseline + 0.2), unit: "m/s", evidence: { source: "first-flight baseline" } });
        if (glideBaseline !== null && glideBaseline > 0) goals.push({ userId, createdFromFlightId: flightId, category: "TRANSITION_EFFICIENCY", metric: COACH_METRICS.glideEfficiency, description: "Improve reliable average glide ratio by 0.5.", baseline: glideBaseline, target: round(glideBaseline + 0.5), unit: ":1", evidence: { source: "first-flight baseline" } });
        if (goals.length) await prisma.coachingGoal.createMany({ data: goals.slice(0, 2) });
    }

    async evaluateActiveGoals(userId: string, flightId: string, payload: JsonObject) {
        const goals = await prisma.coachingGoal.findMany({ where: { userId, status: { in: [CoachingGoalStatus.ACTIVE, CoachingGoalStatus.IMPROVING] } } });
        for (const goal of goals) {
            if (goal.createdFromFlightId === flightId) continue;
            const measuredValue = nestedNumber(payload, goal.metric);
            let status: CoachingGoalStatus = CoachingGoalStatus.INCONCLUSIVE;
            if (measuredValue !== null && goal.target !== null && goal.baseline !== null) {
                const increaseIsBetter = !goal.metric.includes("AltitudeLoss");
                const achieved = increaseIsBetter ? measuredValue >= goal.target : measuredValue <= goal.target;
                const improved = increaseIsBetter ? measuredValue > goal.baseline : measuredValue < goal.baseline;
                status = achieved ? CoachingGoalStatus.ACHIEVED : improved ? CoachingGoalStatus.IMPROVING : CoachingGoalStatus.NOT_ACHIEVED;
            }
            const evidence = { metric: goal.metric, measuredValue, baseline: goal.baseline, target: goal.target, deterministic: true };
            await prisma.$transaction([
                prisma.coachingGoalEvaluation.upsert({ where: { goalId_flightId: { goalId: goal.id, flightId } }, update: { status, measuredValue, baseline: goal.baseline, target: goal.target, evidence }, create: { goalId: goal.id, flightId, status, measuredValue, baseline: goal.baseline, target: goal.target, evidence } }),
                prisma.coachingGoal.update({ where: { id: goal.id }, data: { status, evaluatedAt: new Date() } }),
            ]);
        }
    }

    async getFlightCoach(flightId: string, userId: string) {
        const analysis = await prisma.flightCoachingAnalysis.findFirst({
            where: { flightId, flight: { userId } }, include: { flight: { select: { id: true, createdAt: true, launchTime: true } } },
        });
        if (!analysis) return null;
        const [goals, evaluations, history] = await Promise.all([
            prisma.coachingGoal.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 6 }),
            prisma.coachingGoalEvaluation.findMany({ where: { flightId }, include: { goal: true } }),
            this.historySummary(userId, flightId),
        ]);
        return { ...analysis, goals, evaluations, history, firstFlight: history.flightCountBefore === 0 };
    }

    async decisionPoints(flightId: string, userId: string) {
        return prisma.flightDecisionPoint.findMany({ where: { flightId, flight: { userId } }, orderBy: { fixIndex: "asc" } });
    }

    async historySummary(userId: string, excludeFlightId?: string) {
        const analyses = await prisma.flightCoachingAnalysis.findMany({
            where: { flight: { userId, status: "COMPLETED", ...(excludeFlightId ? { id: { not: excludeFlightId } } : {}) } },
            include: { flight: { select: { id: true, launchTime: true, createdAt: true } } }, orderBy: { flight: { launchTime: "desc" } }, take: 10,
        });
        const metric = (key: string) => analyses.map((item) => nestedNumber(item.deterministicPayload, key)).filter((value): value is number => value !== null);
        const trend = (values: number[]) => values.length < 2 ? "INSUFFICIENT_DATA" : values[0] > values.at(-1)! ? "IMPROVING" : values[0] < values.at(-1)! ? "DECLINING" : "STABLE";
        return {
            flightCountBefore: analyses.length,
            recentFlights: analyses.map((item) => ({ flightId: item.flight.id, date: item.flight.launchTime ?? item.flight.createdAt, thermalAverageClimbMps: nestedNumber(item.deterministicPayload, COACH_METRICS.thermalAverageClimb), glideRatio: nestedNumber(item.deterministicPayload, COACH_METRICS.glideEfficiency), xcDistanceKm: nestedNumber(item.deterministicPayload, COACH_METRICS.xcDistance) })),
            trends: { thermalEfficiency: trend(metric(COACH_METRICS.thermalAverageClimb)), transitionEfficiency: trend(metric(COACH_METRICS.glideEfficiency)), xcDistance: trend(metric(COACH_METRICS.xcDistance)) },
        };
    }

    async progress(userId: string) {
        const history = await this.historySummary(userId);
        const goals = await prisma.coachingGoal.groupBy({ by: ["status"], where: { userId }, _count: { _all: true } });
        return { ...history, goals: Object.fromEntries(goals.map((item) => [item.status, item._count._all])) };
    }

    async compare(flightId: string, otherFlightId: string, userId: string) {
        const [current, other] = await Promise.all([this.getFlightCoach(flightId, userId), this.getFlightCoach(otherFlightId, userId)]);
        if (!current || !other) return null;
        const currentPayload = current.deterministicPayload;
        const otherPayload = other.deterministicPayload;
        const differences = Object.entries(COACH_METRICS).map(([name, metric]) => {
            const currentValue = nestedNumber(currentPayload, metric);
            const previousValue = nestedNumber(otherPayload, metric);
            return { name, metric, currentValue, previousValue, change: currentValue !== null && previousValue !== null ? round(currentValue - previousValue) : null };
        });
        return { currentFlightId: flightId, comparedFlightId: otherFlightId, differences, limitation: "This deterministic comparison does not normalize weather, site, terrain, or pilot intent." };
    }

    async analyze(flightId: string, userId: string, force = false) {
        const coaching = await this.getFlightCoach(flightId, userId);
        if (!coaching) throw new Error("Coaching data is not available for this flight yet.");
        if (coaching.status === "COMPLETED" && coaching.aiPayload && !force) return coaching;

        await prisma.flightCoachingAnalysis.update({ where: { flightId }, data: { status: "PROCESSING", processingError: null } });
        try {
            const activeGoals = coaching.goals.filter((goal) => goal.status === "ACTIVE" || goal.status === "IMPROVING").map((goal) => ({
                id: goal.id, description: goal.description, category: goal.category, metric: goal.metric,
                baseline: goal.baseline, target: goal.target, unit: goal.unit, status: goal.status,
            }));
            const goalEvaluations = coaching.evaluations.map((evaluation) => ({
                goalId: evaluation.goalId, status: evaluation.status, measuredValue: evaluation.measuredValue,
                baseline: evaluation.baseline, target: evaluation.target, evidence: evaluation.evidence,
            }));
            const aiPayload = await requestFlightCoach({
                task: "Create the structured flight-coach report from the supplied authoritative data.",
                currentFlight: coaching.deterministicPayload,
                historicalSummary: coaching.history,
                activeGoals,
                goalEvaluations,
                firstFlight: coaching.firstFlight,
            });
            await prisma.flightCoachingAnalysis.update({ where: { flightId }, data: { aiPayload, status: "COMPLETED", processingError: null } });
            await this.persistAiGoals(userId, flightId, aiPayload);
            return this.getFlightCoach(flightId, userId);
        } catch (error) {
            const processingError = error instanceof Error ? error.message : "AI Flight Coach could not complete the analysis.";
            await prisma.flightCoachingAnalysis.update({ where: { flightId }, data: { status: "FAILED", processingError } });
            throw error;
        }
    }

    async chat(userId: string, flightId: string, question: string, conversationId?: string) {
        const trimmedQuestion = question.trim();
        if (!trimmedQuestion) throw new Error("A coaching question is required.");
        if (trimmedQuestion.length > 1_000) throw new Error("A coaching question must be 1,000 characters or fewer.");
        const coaching = await this.getFlightCoach(flightId, userId);
        if (!coaching) throw new Error("Coaching data is not available for this flight yet.");
        const conversation = conversationId
            ? await prisma.coachingConversation.findFirst({ where: { id: conversationId, userId, flightId }, include: { messages: { orderBy: { createdAt: "asc" }, take: 10 } } })
            : await prisma.coachingConversation.create({ data: { userId, flightId }, include: { messages: true } });
        if (!conversation) throw new Error("Coaching conversation not found.");
        await prisma.coachingMessage.create({ data: { conversationId: conversation.id, role: "user", content: trimmedQuestion } });
        const answer = await requestFlightCoach({
            task: "Answer this follow-up coaching question. Return the normal structured JSON schema, putting the direct concise answer in summary and no more than one next-flight goal unless supported by the data.",
            question: trimmedQuestion,
            currentFlight: coaching.deterministicPayload,
            historicalSummary: coaching.history,
            goalEvaluations: coaching.evaluations.map((evaluation) => ({ goalId: evaluation.goalId, status: evaluation.status, measuredValue: evaluation.measuredValue, target: evaluation.target })),
            priorConversation: conversation.messages.map((message) => ({ role: message.role, content: message.content })),
        });
        const summary = asObject(answer).summary;
        const content = typeof summary === "string" ? summary : "Insufficient data to answer reliably.";
        const assistantMessage = await prisma.coachingMessage.create({ data: { conversationId: conversation.id, role: "assistant", content } });
        return { conversationId: conversation.id, message: assistantMessage, response: answer };
    }

    async conversation(userId: string, conversationId: string) {
        return prisma.coachingConversation.findFirst({
            where: { id: conversationId, userId },
            include: { messages: { orderBy: { createdAt: "asc" } }, flight: { select: { id: true, filename: true } } },
        });
    }
}

export const flightCoach = new FlightCoachService();
