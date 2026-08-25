import assert from "node:assert/strict";
import test from "node:test";
import { buildFreeFlightReport } from "../src/analytics/report";
import type { GPSFix } from "../src/igc";

const fixes: GPSFix[] = [
    { time: new Date("2024-07-02T10:00:00Z"), latitude: 45, longitude: 7, pressureAltitude: 1500, gpsAltitude: 1500, valid: true },
    { time: new Date("2024-07-02T10:01:00Z"), latitude: 45, longitude: 7.01, pressureAltitude: 1400, gpsAltitude: 1400, valid: true },
];

test("builds a conservative free-flight report when no thermal is detected", () => {
    const report = buildFreeFlightReport(
        fixes,
        [],
        { averageClimb: 0, averageSink: -1.67, maxClimb: 0, maxSink: -1.67 },
        0.79,
        47.4,
    );

    assert.equal(report.summary.thermalCount, 0);
    assert.equal(report.wind.confidence, "none");
    assert.equal(report.xcPerformance.taskType, "OPEN");
    assert.equal(report.xcPerformance.result?.taskType, "OPEN");
    assert.match(report.trainingRecommendations[0], /no qualifying thermal/i);
    assert.ok(report.limitations.some((limitation) => limitation.includes("in-flight safety")));
});
