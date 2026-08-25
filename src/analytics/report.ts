import { GPSFix } from "../igc";
import { calculateDistance } from "./distance";
import { bearing, haversineDistance } from "./geometry";
import { Thermal } from "./thermal/types";
import { FlightStatistics } from "./statistics";
import { scoreXcFlight } from "./xc-scoring";

interface Glide {
    startIndex: number;
    endIndex: number;
    durationSec: number;
    distanceKm: number;
    altitudeChangeM: number;
    glideRatio: number | null;
    averageSpeedKmh: number;
}

const MIN_GLIDE_DURATION_SECONDS = 20;

function circularMean(degrees: number[]): number {
    const radians = degrees.map((value) => value * Math.PI / 180);
    const x = radians.reduce((sum, value) => sum + Math.cos(value), 0) / radians.length;
    const y = radians.reduce((sum, value) => sum + Math.sin(value), 0) / radians.length;
    return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

function angularSpread(degrees: number[], mean: number): number {
    return Math.sqrt(degrees.reduce((sum, value) => {
        const delta = ((value - mean + 540) % 360) - 180;
        return sum + delta ** 2;
    }, 0) / degrees.length);
}

function detectGlides(fixes: GPSFix[], thermals: Thermal[]): Glide[] {
    const thermalIndexes = new Set<number>();
    for (const thermal of thermals) {
        for (let index = thermal.startIndex; index <= thermal.endIndex; index += 1) thermalIndexes.add(index);
    }

    const glides: Glide[] = [];
    let start: number | undefined;
    const finish = (end: number) => {
        if (start === undefined || end <= start) return;
        const segment = fixes.slice(start, end + 1);
        const durationSec = (segment.at(-1)!.time.getTime() - segment[0].time.getTime()) / 1000;
        if (durationSec < MIN_GLIDE_DURATION_SECONDS) return;
        const distanceKm = calculateDistance(segment);
        const altitudeChangeM = segment.at(-1)!.gpsAltitude - segment[0].gpsAltitude;
        const altitudeLostM = Math.max(0, -altitudeChangeM);
        glides.push({
            startIndex: start,
            endIndex: end,
            durationSec,
            distanceKm,
            altitudeChangeM,
            glideRatio: altitudeLostM > 5 ? distanceKm * 1000 / altitudeLostM : null,
            averageSpeedKmh: durationSec > 0 ? distanceKm / (durationSec / 3600) : 0,
        });
    };

    for (let index = 0; index < fixes.length; index += 1) {
        if (!thermalIndexes.has(index)) {
            if (start === undefined) start = index;
        } else if (start !== undefined) {
            finish(index - 1);
            start = undefined;
        }
    }
    if (start !== undefined) finish(fixes.length - 1);
    return glides;
}

function estimateWind(thermals: Thermal[]) {
    if (thermals.length === 0) return { sampleCount: 0, confidence: "none" as const };
    // Thermal drift is downwind; wind is reported as the direction it comes from.
    const directions = thermals.map((thermal) => (thermal.driftDirection + 180) % 360);
    const directionDegrees = circularMean(directions);
    const speeds = thermals.map((thermal) => thermal.driftSpeed);
    const directionSpreadDegrees = angularSpread(directions, directionDegrees);
    const averageSpeedKmh = speeds.reduce((sum, speed) => sum + speed, 0) / speeds.length;
    const speedSpreadKmh = Math.sqrt(speeds.reduce((sum, speed) => sum + (speed - averageSpeedKmh) ** 2, 0) / speeds.length);
    return {
        sampleCount: thermals.length,
        directionDegrees: Math.round(directionDegrees),
        averageSpeedKmh: Number(averageSpeedKmh.toFixed(1)),
        directionSpreadDegrees: Math.round(directionSpreadDegrees),
        speedSpreadKmh: Number(speedSpreadKmh.toFixed(1)),
        confidence: thermals.length >= 4 && directionSpreadDegrees <= 45 ? "moderate" as const : "low" as const,
        note: "Estimated from thermal drift. It is a track-based estimate, not an instrument wind measurement.",
    };
}

function calculateXc(fixes: GPSFix[], trackDistanceKm: number) {
    const result = scoreXcFlight(fixes);
    return {
        trackDistanceKm: Number(trackDistanceKm.toFixed(2)),
        result: result ?? null,
        scoreKm: result?.distanceKm ?? 0,
        points: result?.points ?? 0,
        taskType: result?.taskType ?? "OPEN",
        note: "XContest profile: the best valid open or triangle task is selected. Track distance is reported separately and is never used as XC scoring distance.",
    };
}

function maxGroundSpeedKmh(fixes: GPSFix[]): number {
    let maximum = 0;
    for (let index = 1; index < fixes.length; index += 1) {
        const previous = fixes[index - 1];
        const current = fixes[index];
        const durationSec = (current.time.getTime() - previous.time.getTime()) / 1000;
        if (durationSec <= 0) continue;
        const distanceM = haversineDistance(previous.latitude, previous.longitude, current.latitude, current.longitude);
        maximum = Math.max(maximum, distanceM / durationSec * 3.6);
    }
    return Number(maximum.toFixed(1));
}

export function buildFreeFlightReport(fixes: GPSFix[], thermals: Thermal[], statistics: FlightStatistics, distanceKm: number, averageSpeedKmh: number) {
    const glides = detectGlides(fixes, thermals);
    const validRatios = glides.map((glide) => glide.glideRatio).filter((ratio): ratio is number => ratio !== null);
    const averageGlideRatio = validRatios.length ? validRatios.reduce((sum, ratio) => sum + ratio, 0) / validRatios.length : null;
    const bestGlideRatio = validRatios.length ? Math.max(...validRatios) : null;
    const thermalClimbs = thermals.map((thermal) => thermal.averageClimb);
    const averageThermalClimb = thermalClimbs.length ? thermalClimbs.reduce((sum, climb) => sum + climb, 0) / thermalClimbs.length : 0;
    const centering = thermals.length === 0 ? "No sustained climbing turns were detected." :
        `${thermals.filter((thermal) => thermal.averageRadius <= 120).length}/${thermals.length} thermals had an average turn radius of 120 m or less.`;

    const recommendations: string[] = [];
    if (thermals.length === 0) recommendations.push("Practise maintaining a consistent turn while recording several full circles; no qualifying thermal was detected in this track.");
    if (thermals.some((thermal) => thermal.averageRadius > 180)) recommendations.push("In wide thermals, tighten gradually after a stronger climb instead of making abrupt corrections.");
    if (averageGlideRatio !== null && averageGlideRatio < 6) recommendations.push("Review glide speed and brake input: the recorded glide ratio is below 6:1 for descending glides.");
    if (statistics.maxSink < -4) recommendations.push("Use airspeed and wing-control practice to reduce short, high-sink events where conditions permit.");
    if (recommendations.length === 0) recommendations.push("Keep comparing this report with similar flights to identify repeatable decisions, not single-flight noise.");

    return {
        version: 2,
        summary: {
            distanceKm: Number(distanceKm.toFixed(2)),
            averageGroundSpeedKmh: Number(averageSpeedKmh.toFixed(1)),
            thermalCount: thermals.length,
            glideCount: glides.length,
        },
        thermalQuality: {
            candidates: thermals,
            averageClimbMps: Number(averageThermalClimb.toFixed(2)),
            bestClimbMps: thermals.length ? Number(Math.max(...thermalClimbs).toFixed(2)) : 0,
            centeringObservation: centering,
        },
        glidePerformance: {
            segments: glides,
            averageGlideRatio: averageGlideRatio === null ? null : Number(averageGlideRatio.toFixed(1)),
            bestGlideRatio: bestGlideRatio === null ? null : Number(bestGlideRatio.toFixed(1)),
        },
        wind: estimateWind(thermals),
        xcPerformance: calculateXc(fixes, distanceKm),
        flightStatistics: { ...statistics, maxGroundSpeedKmh: maxGroundSpeedKmh(fixes) },
        trainingRecommendations: recommendations,
        limitations: [
            "Thermals and glides are inferred from GPS track data and should be reviewed alongside weather, airspace, and pilot observations.",
            "Do not use this report for in-flight safety decisions.",
        ],
    };
}
