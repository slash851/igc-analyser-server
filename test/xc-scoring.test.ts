import assert from "node:assert/strict";
import test from "node:test";
import { GPSFix } from "../src/igc";
import { geodesicDistanceMeters, scoreXcFlight, XCONTEST_RULES } from "../src/analytics/xc-scoring";

function fixes(coordinates: Array<[number, number]>): GPSFix[] {
    return coordinates.map(([latitude, longitude], index) => ({
        latitude, longitude, time: new Date(Date.UTC(2025, 0, 1, 12, 0, index)),
        pressureAltitude: 1000, gpsAltitude: 1000, valid: true,
    }));
}

test("uses an ellipsoidal geodesic for distance", () => {
    const km = geodesicDistanceMeters({ latitude: 0, longitude: 0 }, { latitude: 0, longitude: 1 }) / 1000;
    assert.ok(Math.abs(km - 111.319) < 0.01);
});

test("scores free distance from the most distant chronological pair", () => {
    const result = scoreXcFlight(fixes([[0, 0], [0, 0.3], [0, 1], [0, 0.4]]));
    assert.ok(result);
    assert.equal(result.taskType, "OPEN");
    assert.equal(result.start.index, 0);
    assert.equal(result.finish.index, 2);
    assert.equal(result.distanceKm, 111.32);
    assert.equal(result.points, 111.32);
});

test("recognises a closed FAI triangle and applies its coefficient", () => {
    const result = scoreXcFlight(fixes([[0, 0], [0, 1], [0.866, 0.5], [0.001, 0.001]]));
    assert.ok(result);
    assert.equal(result.taskType, "CLOSED_FAI_TRIANGLE");
    assert.equal(result.faiValid, true);
    assert.equal(result.coefficient, 1.6);
    assert.ok(result.closureRatio < XCONTEST_RULES.closedTriangleClosureRatio);
    assert.equal(result.turnpoints.length, 2);
});

test("rejects an FAI triangle when its shortest leg is below 28 percent", () => {
    const result = scoreXcFlight(fixes([[0, 0], [0, 1], [0.2, 1], [0.001, 0.001]]));
    assert.ok(result);
    assert.equal(result.taskType, "CLOSED_FREE_TRIANGLE");
    assert.equal(result.faiValid, false);
});

test("requires a closing gap below the configured 20 percent triangle limit", () => {
    const result = scoreXcFlight(fixes([[0, 0], [0, 1], [0.866, 0.5], [0, 0.8]]));
    assert.ok(result);
    assert.equal(result.taskType, "OPEN");
});

test("returns route points in track-log order", () => {
    const result = scoreXcFlight(fixes([[0, 0], [0, 1], [0.866, 0.5], [0.001, 0.001]]));
    assert.ok(result);
    const indexes = [result.start.index, ...result.turnpoints.map((turnpoint) => turnpoint.index), result.finish.index];
    assert.deepEqual(indexes, [...indexes].sort((a, b) => a - b));
});
