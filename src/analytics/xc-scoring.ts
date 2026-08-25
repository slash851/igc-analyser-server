import { GPSFix } from "../igc";

/** A location deliberately independent of IGC parsing and scoring policy. */
export interface GeoPoint {
    latitude: number;
    longitude: number;
}

export type XcTaskType = "OPEN" | "FREE_TRIANGLE" | "FAI_TRIANGLE" | "CLOSED_FREE_TRIANGLE" | "CLOSED_FAI_TRIANGLE";

export interface XcRules {
    triangleClosureRatio: number;
    closedTriangleClosureRatio: number;
    faiMinimumLegRatio: number;
    coefficients: Record<XcTaskType, number>;
    /** Bound the coarse O(n^4) pass; the winner is refined with original fixes. */
    maximumCandidatePoints: number;
}

export const XCONTEST_RULES: XcRules = {
    triangleClosureRatio: 0.20,
    closedTriangleClosureRatio: 0.05,
    faiMinimumLegRatio: 0.28,
    coefficients: {
        OPEN: 1,
        FREE_TRIANGLE: 1.2,
        FAI_TRIANGLE: 1.4,
        CLOSED_FREE_TRIANGLE: 1.4,
        CLOSED_FAI_TRIANGLE: 1.6,
    },
    maximumCandidatePoints: 100,
};

export interface XcFixPoint extends GeoPoint {
    index: number;
    time: Date;
}

export interface XcResult {
    taskType: XcTaskType;
    /** XC route distance after the applicable closing-gap deduction. */
    distanceKm: number;
    points: number;
    coefficient: number;
    rawRouteDistanceKm: number;
    closingGapKm: number;
    closureRatio: number;
    start: XcFixPoint;
    /**
     * Interior route points. A triangle has two: start and finish make its
     * third geographic vertex, so this is within the XContest three-TP limit.
     */
    turnpoints: XcFixPoint[];
    finish: XcFixPoint;
    legDistancesKm: number[];
    faiValid: boolean;
}

const WGS84_A = 6378137;
const WGS84_B = 6356752.314245;
const WGS84_F = 1 / 298.257223563;
const RAD = Math.PI / 180;

/** Vincenty's inverse solution on WGS-84. Falls back only for non-convergence. */
export function geodesicDistanceMeters(a: GeoPoint, b: GeoPoint): number {
    if (a.latitude === b.latitude && a.longitude === b.longitude) return 0;
    const phi1 = a.latitude * RAD;
    const phi2 = b.latitude * RAD;
    const l = (b.longitude - a.longitude) * RAD;
    const u1 = Math.atan((1 - WGS84_F) * Math.tan(phi1));
    const u2 = Math.atan((1 - WGS84_F) * Math.tan(phi2));
    const sinU1 = Math.sin(u1), cosU1 = Math.cos(u1);
    const sinU2 = Math.sin(u2), cosU2 = Math.cos(u2);
    let lambda = l;
    let sinSigma = 0, cosSigma = 0, sigma = 0, sinAlpha = 0, cosSqAlpha = 0, cos2SigmaM = 0;

    for (let iteration = 0; iteration < 200; iteration += 1) {
        const sinLambda = Math.sin(lambda), cosLambda = Math.cos(lambda);
        const x = cosU2 * sinLambda;
        const y = cosU1 * sinU2 - sinU1 * cosU2 * cosLambda;
        sinSigma = Math.hypot(x, y);
        if (sinSigma === 0) return 0;
        cosSigma = sinU1 * sinU2 + cosU1 * cosU2 * cosLambda;
        sigma = Math.atan2(sinSigma, cosSigma);
        sinAlpha = cosU1 * cosU2 * sinLambda / sinSigma;
        cosSqAlpha = 1 - sinAlpha ** 2;
        cos2SigmaM = cosSqAlpha === 0 ? 0 : cosSigma - 2 * sinU1 * sinU2 / cosSqAlpha;
        const c = WGS84_F / 16 * cosSqAlpha * (4 + WGS84_F * (4 - 3 * cosSqAlpha));
        const next = l + (1 - c) * WGS84_F * sinAlpha * (sigma + c * sinSigma * (cos2SigmaM + c * cosSigma * (-1 + 2 * cos2SigmaM ** 2)));
        if (Math.abs(next - lambda) < 1e-12) {
            lambda = next;
            break;
        }
        lambda = next;
        if (iteration === 199) return haversineFallback(a, b);
    }
    const uSq = cosSqAlpha * (WGS84_A ** 2 - WGS84_B ** 2) / WGS84_B ** 2;
    const A = 1 + uSq / 16384 * (4096 + uSq * (-768 + uSq * (320 - 175 * uSq)));
    const B = uSq / 1024 * (256 + uSq * (-128 + uSq * (74 - 47 * uSq)));
    const deltaSigma = B * sinSigma * (cos2SigmaM + B / 4 * (cosSigma * (-1 + 2 * cos2SigmaM ** 2) - B / 6 * cos2SigmaM * (-3 + 4 * sinSigma ** 2) * (-3 + 4 * cos2SigmaM ** 2)));
    return WGS84_B * A * (sigma - deltaSigma);
}

function haversineFallback(a: GeoPoint, b: GeoPoint): number {
    const dPhi = (b.latitude - a.latitude) * RAD;
    const dLambda = (b.longitude - a.longitude) * RAD;
    const h = Math.sin(dPhi / 2) ** 2 + Math.cos(a.latitude * RAD) * Math.cos(b.latitude * RAD) * Math.sin(dLambda / 2) ** 2;
    return 6371008.8 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function point(fix: GPSFix, index: number): XcFixPoint {
    return { latitude: fix.latitude, longitude: fix.longitude, time: fix.time, index };
}

function round2(value: number): number { return Number(value.toFixed(2)); }

function sampledIndexes(length: number, maximum: number): number[] {
    if (length <= maximum) return Array.from({ length }, (_, index) => index);
    const indexes = new Set<number>([0, length - 1]);
    for (let i = 1; i < maximum - 1; i += 1) indexes.add(Math.round(i * (length - 1) / (maximum - 1)));
    return [...indexes].sort((a, b) => a - b);
}

function better(candidate: XcResult, current: XcResult | undefined): boolean {
    return !current || candidate.points > current.points || (candidate.points === current.points && candidate.distanceKm > current.distanceKm);
}

function openResult(fixes: GPSFix[], indexes: number[], rules: XcRules): XcResult | undefined {
    let best: XcResult | undefined;
    // This is exact for the selected input points and preserves the selected pair's order.
    for (let ai = 0; ai < indexes.length - 1; ai += 1) for (let bi = ai + 1; bi < indexes.length; bi += 1) {
        const i = indexes[ai], j = indexes[bi];
        const distanceKm = geodesicDistanceMeters(fixes[i], fixes[j]) / 1000;
        const candidate: XcResult = {
            taskType: "OPEN", distanceKm: round2(distanceKm), points: round2(round2(distanceKm) * rules.coefficients.OPEN), coefficient: rules.coefficients.OPEN,
            rawRouteDistanceKm: round2(distanceKm), closingGapKm: 0, closureRatio: 0,
            start: point(fixes[i], i), turnpoints: [], finish: point(fixes[j], j), legDistancesKm: [round2(distanceKm)], faiValid: false,
        };
        if (better(candidate, best)) best = candidate;
    }
    return best;
}

function triangleResult(fixes: GPSFix[], indexes: number[], rules: XcRules): XcResult | undefined {
    const cache = new Map<string, number>();
    const distance = (a: number, b: number) => {
        const key = `${a}:${b}`;
        const saved = cache.get(key);
        if (saved !== undefined) return saved;
        const value = geodesicDistanceMeters(fixes[a], fixes[b]) / 1000;
        cache.set(key, value);
        return value;
    };
    let best: XcResult | undefined;
    for (let ai = 0; ai < indexes.length - 3; ai += 1) for (let bi = ai + 1; bi < indexes.length - 2; bi += 1) for (let ci = bi + 1; ci < indexes.length - 1; ci += 1) for (let di = ci + 1; di < indexes.length; di += 1) {
        const a = indexes[ai], b = indexes[bi], c = indexes[ci], d = indexes[di];
        const legs = [distance(a, b), distance(b, c), distance(c, d)];
        const raw = legs[0] + legs[1] + legs[2];
        if (raw === 0) continue;
        const gap = distance(d, a);
        const closureRatio = gap / raw;
        if (closureRatio >= rules.triangleClosureRatio) continue;
        const faiValid = Math.min(...legs) >= raw * rules.faiMinimumLegRatio;
        const closed = closureRatio < rules.closedTriangleClosureRatio;
        const taskType: XcTaskType = faiValid ? (closed ? "CLOSED_FAI_TRIANGLE" : "FAI_TRIANGLE") : (closed ? "CLOSED_FREE_TRIANGLE" : "FREE_TRIANGLE");
        const scoreDistance = Math.max(0, raw - gap);
        const candidate: XcResult = {
            taskType, distanceKm: round2(scoreDistance), points: round2(round2(scoreDistance) * rules.coefficients[taskType]), coefficient: rules.coefficients[taskType],
            rawRouteDistanceKm: round2(raw), closingGapKm: round2(gap), closureRatio: Number(closureRatio.toFixed(4)),
            start: point(fixes[a], a), turnpoints: [point(fixes[b], b), point(fixes[c], c)], finish: point(fixes[d], d),
            legDistancesKm: legs.map(round2), faiValid,
        };
        if (better(candidate, best)) best = candidate;
    }
    return best;
}

function refinementIndexes(center: number, radius: number, length: number): number[] {
    const values: number[] = [];
    const step = Math.max(1, Math.floor(radius / 4));
    for (let index = Math.max(0, center - radius); index <= Math.min(length - 1, center + radius); index += step) values.push(index);
    if (!values.includes(center)) values.push(center);
    return values.sort((a, b) => a - b);
}

/**
 * Finds a practical optimum without cubic/fourth-power work on every IGC fix.
 * A 100-point coarse route search is followed by a local original-fix refinement.
 */
export function scoreXcFlight(fixes: GPSFix[], override: Partial<XcRules> = {}): XcResult | undefined {
    if (fixes.length < 2) return undefined;
    const rules: XcRules = { ...XCONTEST_RULES, ...override, coefficients: { ...XCONTEST_RULES.coefficients, ...override.coefficients } };
    const openIndexes = sampledIndexes(fixes.length, Math.max(100, Math.min(600, rules.maximumCandidatePoints * 6)));
    let open = openResult(fixes, openIndexes, rules);
    if (open) {
        const stride = Math.ceil(fixes.length / openIndexes.length);
        const nearby = [...new Set([
            ...refinementIndexes(open.start.index, stride, fixes.length),
            ...refinementIndexes(open.finish.index, stride, fixes.length),
        ])].sort((a, b) => a - b);
        open = openResult(fixes, nearby, rules) ?? open;
    }
    if (fixes.length < 4) return open;
    const coarseIndexes = sampledIndexes(fixes.length, rules.maximumCandidatePoints);
    let triangle = triangleResult(fixes, coarseIndexes, rules);
    if (triangle) {
        const stride = Math.ceil(fixes.length / rules.maximumCandidatePoints);
        const sets = [triangle.start, ...triangle.turnpoints, triangle.finish].map((p) => refinementIndexes(p.index, stride, fixes.length));
        const merged = [...new Set(sets.flat())].sort((a, b) => a - b);
        // The compact local union retains chronological combinations while allowing each vertex to move.
        triangle = triangleResult(fixes, merged, rules) ?? triangle;
    }
    return triangle && better(triangle, open) ? triangle : open;
}
