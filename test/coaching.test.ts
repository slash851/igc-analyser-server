import assert from "node:assert/strict";
import test from "node:test";
import { buildCoachingMetrics } from "../src/analytics/coaching";
import type { GPSFix } from "../src/igc";
import type { Thermal } from "../src/analytics/thermal/types";

const fixes: GPSFix[] = Array.from({ length: 181 }, (_, index) => ({
    time: new Date(Date.UTC(2025, 6, 1, 10, 0, index)),
    latitude: 45 + index * 0.0001,
    longitude: 7 + index * 0.0001,
    pressureAltitude: 1000 + index * 2,
    gpsAltitude: 1000 + index * 2,
    valid: true,
}));

const thermal: Thermal = {
    startIndex: 20, endIndex: 100, startTime: fixes[20].time, endTime: fixes[100].time,
    duration: 80, altitudeGain: 160, averageClimb: 2, maximumClimb: 2.5, minimumClimb: 1.2,
    entryAltitude: 1040, exitAltitude: 1200, averageRadius: 80,
    center: { latitude: 45.005, longitude: 7.005 }, driftDirection: 180, driftSpeed: 8,
};

test("creates authoritative coaching metrics and decision points", () => {
    const report = buildCoachingMetrics(fixes, [thermal], 2.5, undefined);
    assert.equal(report.general.durationSec, 180);
    assert.equal(report.thermals.aggregate.count, 1);
    assert.equal(report.thermals.aggregate.averageClimbMps, 2);
    assert.equal(report.thermals.items[0].quality, "STRONG");
    assert.equal(report.dataQuality.gps, "GOOD");
    assert.ok(report.decisionPoints.some((point) => point.type === "THERMAL_ENTRY"));
    assert.ok(report.decisionPoints.some((point) => point.type === "THERMAL_EXIT"));
    assert.ok(report.glides.items.length > 0);
});
