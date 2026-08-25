import { GPSFix } from "../igc";
import { bearing, haversineDistance, headingDelta } from "./geometry";
import { Thermal } from "./thermal/types";
import { XcResult } from "./xc-scoring";

export type DecisionPointType = "THERMAL_ENTRY" | "THERMAL_EXIT" | "LONG_GLIDE" | "ALTITUDE_LOSS" | "HEADING_CHANGE";

export interface DecisionPoint {
    id: string;
    index: number;
    timestamp: Date;
    latitude: number;
    longitude: number;
    altitude: number;
    type: DecisionPointType;
    description: string;
    climbRate?: number;
    previousThermalId?: string;
    nextThermalId?: string;
    transitionData?: Record<string, number | null>;
    outcome: "OBSERVED" | "POSITIVE" | "CAUTION";
    confidence: "LOW" | "MEDIUM" | "HIGH";
}

export interface GlideMetric {
    startIndex: number;
    endIndex: number;
    startTime: Date;
    endTime: Date;
    durationSec: number;
    startAltitude: number;
    endAltitude: number;
    altitudeLostM: number;
    distanceKm: number;
    averageGroundSpeedKmh: number;
    glideRatio: number | null;
    arrivalAltitudeM: number | null;
    transitionEfficiency: number | null;
}

function round(value: number, decimals = 2): number { return Number(value.toFixed(decimals)); }

function verticalRate(fixes: GPSFix[], index: number): number | undefined {
    if (index <= 0) return undefined;
    const seconds = (fixes[index].time.getTime() - fixes[index - 1].time.getTime()) / 1000;
    return seconds > 0 ? (fixes[index].gpsAltitude - fixes[index - 1].gpsAltitude) / seconds : undefined;
}

function buildGlides(fixes: GPSFix[], thermals: Thermal[]): GlideMetric[] {
    const thermalIndexes = new Set<number>();
    thermals.forEach((thermal) => {
        for (let index = thermal.startIndex; index <= thermal.endIndex; index += 1) thermalIndexes.add(index);
    });
    const glides: GlideMetric[] = [];
    let start: number | undefined;
    const finish = (end: number) => {
        if (start === undefined || end <= start) return;
        const durationSec = (fixes[end].time.getTime() - fixes[start].time.getTime()) / 1000;
        if (durationSec < 20) return;
        let distanceM = 0;
        for (let index = start + 1; index <= end; index += 1) distanceM += haversineDistance(fixes[index - 1].latitude, fixes[index - 1].longitude, fixes[index].latitude, fixes[index].longitude);
        const altitudeLostM = Math.max(0, fixes[start].gpsAltitude - fixes[end].gpsAltitude);
        const distanceKm = distanceM / 1000;
        const nextThermal = thermals.find((thermal) => thermal.startIndex > end);
        glides.push({
            startIndex: start, endIndex: end, startTime: fixes[start].time, endTime: fixes[end].time, durationSec,
            startAltitude: fixes[start].gpsAltitude, endAltitude: fixes[end].gpsAltitude, altitudeLostM: round(altitudeLostM), distanceKm: round(distanceKm),
            averageGroundSpeedKmh: round(distanceKm / (durationSec / 3600), 1), glideRatio: altitudeLostM > 5 ? round(distanceM / altitudeLostM, 1) : null,
            arrivalAltitudeM: nextThermal ? fixes[nextThermal.startIndex].gpsAltitude : null,
            transitionEfficiency: altitudeLostM > 5 ? round(distanceM / altitudeLostM, 1) : null,
        });
    };
    for (let index = 0; index < fixes.length; index += 1) {
        if (!thermalIndexes.has(index)) { if (start === undefined) start = index; }
        else if (start !== undefined) { finish(index - 1); start = undefined; }
    }
    if (start !== undefined) finish(fixes.length - 1);
    return glides;
}

export function buildDecisionPoints(fixes: GPSFix[], thermals: Thermal[], glides: GlideMetric[]): DecisionPoint[] {
    const decisions: DecisionPoint[] = [];
    const add = (index: number, type: DecisionPointType, description: string, outcome: DecisionPoint["outcome"], confidence: DecisionPoint["confidence"], extra: Partial<DecisionPoint> = {}) => {
        const fix = fixes[index];
        decisions.push({ id: `${type.toLowerCase()}-${index}`, index, timestamp: fix.time, latitude: fix.latitude, longitude: fix.longitude, altitude: fix.gpsAltitude, type, description, outcome, confidence, climbRate: verticalRate(fixes, index), ...extra });
    };
    thermals.forEach((thermal, index) => {
        const id = `thermal-${index}`;
        add(thermal.startIndex, "THERMAL_ENTRY", `Entered a detected thermal; average climb was ${round(thermal.averageClimb, 1)} m/s.`, "OBSERVED", "HIGH", { nextThermalId: id });
        const exitOutcome: DecisionPoint["outcome"] = thermal.averageClimb >= 1.5 ? "CAUTION" : "OBSERVED";
        add(thermal.endIndex, "THERMAL_EXIT", `Exited a detected thermal after ${Math.round(thermal.duration)} seconds and ${Math.round(thermal.altitudeGain)} m gained.`, exitOutcome, "MEDIUM", { previousThermalId: id });
    });
    glides.filter((glide) => glide.durationSec >= 120 || glide.altitudeLostM >= 300).forEach((glide) => {
        add(glide.startIndex, "LONG_GLIDE", `Transition lasted ${Math.round(glide.durationSec)} seconds over ${glide.distanceKm} km.`, glide.glideRatio !== null && glide.glideRatio < 5 ? "CAUTION" : "OBSERVED", "MEDIUM", { transitionData: { distanceKm: glide.distanceKm, altitudeLostM: glide.altitudeLostM, glideRatio: glide.glideRatio } });
        if (glide.altitudeLostM >= 400) add(glide.endIndex, "ALTITUDE_LOSS", `Lost ${Math.round(glide.altitudeLostM)} m during this transition.`, "CAUTION", "MEDIUM", { transitionData: { altitudeLostM: glide.altitudeLostM, glideRatio: glide.glideRatio } });
    });
    for (let index = 2; index < fixes.length; index += 30) {
        const before = bearing(fixes[index - 2].latitude, fixes[index - 2].longitude, fixes[index - 1].latitude, fixes[index - 1].longitude);
        const after = bearing(fixes[index - 1].latitude, fixes[index - 1].longitude, fixes[index].latitude, fixes[index].longitude);
        if (Math.abs(headingDelta(before, after)) >= 80) add(index, "HEADING_CHANGE", "Significant heading change detected; this may indicate a route or search decision.", "OBSERVED", "LOW");
    }
    return decisions.sort((a, b) => a.index - b.index);
}

export function buildCoachingMetrics(fixes: GPSFix[], thermals: Thermal[], trackDistanceKm: number, xc: XcResult | undefined) {
    const glides = buildGlides(fixes, thermals);
    const durationSec = fixes.length > 1 ? (fixes.at(-1)!.time.getTime() - fixes[0].time.getTime()) / 1000 : 0;
    const thermalDurationSec = thermals.reduce((sum, thermal) => sum + thermal.duration, 0);
    const thermalGainM = thermals.reduce((sum, thermal) => sum + thermal.altitudeGain, 0);
    const ratioValues = glides.map((glide) => glide.glideRatio).filter((value): value is number => value !== null);
    const verticalSamples = fixes.slice(1).map((fix, index) => {
        const seconds = (fix.time.getTime() - fixes[index].time.getTime()) / 1000;
        const rate = verticalRate(fixes, index + 1);
        return rate === undefined ? undefined : { rate, seconds };
    }).filter((value): value is { rate: number; seconds: number } => value !== undefined);
    const rates = verticalSamples.map((sample) => sample.rate);
    const positiveSec = rates.filter((rate) => rate > 0.2).length;
    const negativeSec = rates.filter((rate) => rate < -0.2).length;
    const decisions = buildDecisionPoints(fixes, thermals, glides);
    const validTiming = fixes.length >= 20 && durationSec > 120;
    const average = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
    return {
        version: 1,
        general: {
            durationSec: Math.round(durationSec), launchTime: fixes[0]?.time, landingTime: fixes.at(-1)?.time,
            startLocation: fixes[0] ? { latitude: fixes[0].latitude, longitude: fixes[0].longitude } : null,
            landingLocation: fixes.at(-1) ? { latitude: fixes.at(-1)!.latitude, longitude: fixes.at(-1)!.longitude } : null,
            startAltitudeM: fixes[0]?.gpsAltitude ?? null, maxAltitudeM: fixes.length ? Math.max(...fixes.map((fix) => fix.gpsAltitude)) : null,
            landingAltitudeM: fixes.at(-1)?.gpsAltitude ?? null, altitudeGainM: round(verticalSamples.filter((sample) => sample.rate > 0).reduce((sum, sample) => sum + sample.rate * sample.seconds, 0)),
            trackDistanceKm: round(trackDistanceKm), xcDistanceKm: xc?.distanceKm ?? 0, xcPoints: xc?.points ?? 0, xcTaskType: xc?.taskType ?? "OPEN",
        },
        thermals: {
            items: thermals.map((thermal, index) => ({ id: `thermal-${index}`, ...thermal, quality: thermal.averageClimb >= 1.5 ? "STRONG" : thermal.averageClimb >= 0.7 ? "USABLE" : "WEAK" })),
            aggregate: { count: thermals.length, averageClimbMps: round(average(thermals.map((thermal) => thermal.averageClimb)) ?? 0), bestClimbMps: round(Math.max(0, ...thermals.map((thermal) => thermal.maximumClimb))), averageDurationSec: round(average(thermals.map((thermal) => thermal.duration)) ?? 0), averageAltitudeGainM: round(average(thermals.map((thermal) => thermal.altitudeGain)) ?? 0), timeThermallingPercent: durationSec ? round(thermalDurationSec / durationSec * 100, 1) : 0, altitudeGainedM: round(thermalGainM) },
        },
        glides: { items: glides, aggregate: { averageGlideRatio: ratioValues.length ? round(average(ratioValues)!, 1) : null, bestGlideRatio: ratioValues.length ? round(Math.max(...ratioValues), 1) : null, worstGlideRatio: ratioValues.length ? round(Math.min(...ratioValues), 1) : null, averageAltitudeLostM: glides.length ? round(average(glides.map((glide) => glide.altitudeLostM))!) : null, averageTransitionDurationSec: glides.length ? round(average(glides.map((glide) => glide.durationSec))!) : null } },
        efficiency: validTiming ? { routeEfficiency: xc && trackDistanceKm > 0 ? round(xc.distanceKm / trackDistanceKm, 3) : null, timeInLiftPercent: round(positiveSec / rates.length * 100, 1), timeInSinkPercent: round(negativeSec / rates.length * 100, 1), timeInNeutralPercent: round((rates.length - positiveSec - negativeSec) / rates.length * 100, 1), xcRouteEfficiency: xc && trackDistanceKm > 0 ? round(xc.rawRouteDistanceKm / trackDistanceKm, 3) : null } : null,
        dataQuality: { gps: fixes.length >= 20 ? "GOOD" : "LIMITED", trackDuration: durationSec >= 300 ? "GOOD" : "LIMITED", thermalDetection: thermals.length >= 2 ? "HIGH" : thermals.length ? "MEDIUM" : "LOW", glideCalculation: glides.length ? "HIGH" : "LOW", decisionAnalysis: decisions.length >= 2 ? "MEDIUM" : "LOW" },
        decisionPoints: decisions,
    };
}
