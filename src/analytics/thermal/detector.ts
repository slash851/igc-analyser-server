import { GPSFix } from "../../igc";
import { bearing, fitCircle, haversineDistance, headingDelta } from "../geometry";
import { Thermal } from "./types";

const MIN_DURATION_SECONDS = 45;
const MIN_TURN_DEGREES = 300;
const MAX_RADIUS_METERS = 350;
const MIN_AVERAGE_CLIMB = 0.15;

/**
 * Finds sustained, climbing turns. This deliberately uses conservative thresholds:
 * a result is a useful thermal candidate, not proof of lift.
 */
export function detectThermals(fixes: GPSFix[]): Thermal[] {
    const thermals: Thermal[] = [];
    let startIndex: number | undefined;
    let accumulatedHeadingChange = 0;
    let turnDirection = 0;
    let straightSteps = 0;

    const finishCandidate = (endIndex: number) => {
        if (startIndex !== undefined && Math.abs(accumulatedHeadingChange) >= MIN_TURN_DEGREES) {
            const thermal = buildThermal(fixes, startIndex, endIndex);
            if (thermal) thermals.push(thermal);
        }
        startIndex = undefined;
        accumulatedHeadingChange = 0;
        turnDirection = 0;
        straightSteps = 0;
    };

    for (let index = 2; index < fixes.length; index += 1) {
        const previous = fixes[index - 1];
        const current = fixes[index];
        const beforePrevious = fixes[index - 2];
        const stepSeconds = (current.time.getTime() - previous.time.getTime()) / 1000;

        if (stepSeconds <= 0 || stepSeconds > 15) {
            finishCandidate(index - 1);
            continue;
        }

        const previousHeading = bearing(
            beforePrevious.latitude, beforePrevious.longitude,
            previous.latitude, previous.longitude,
        );
        const currentHeading = bearing(
            previous.latitude, previous.longitude,
            current.latitude, current.longitude,
        );
        const delta = headingDelta(previousHeading, currentHeading);

        // GPS headings often contain small, almost-straight steps inside an
        // otherwise continuous circle. Treat a sustained run as straight, not
        // one individual low-angle step, as the end of a thermal candidate.
        if (Math.abs(delta) < 3) {
            if (startIndex !== undefined) straightSteps += 1;
            if (straightSteps >= 12) finishCandidate(index - straightSteps);
            continue;
        }

        straightSteps = 0;

        if (startIndex === undefined) {
            startIndex = index - 2;
            turnDirection = Math.sign(delta);
        }

        if (turnDirection !== 0 && Math.sign(delta) !== turnDirection && Math.abs(delta) > 20) {
            finishCandidate(index - 1);
            startIndex = index - 1;
            turnDirection = Math.sign(delta);
            accumulatedHeadingChange = delta;
            continue;
        }
        accumulatedHeadingChange += delta;

        // A reversal indicates a new manoeuvre rather than the same circle.
        if (Math.abs(accumulatedHeadingChange) > 900) {
            finishCandidate(index - 1);
            startIndex = index - 1;
            turnDirection = Math.sign(delta);
            accumulatedHeadingChange = delta;
        }
    }

    if (startIndex !== undefined) {
        finishCandidate(fixes.length - 1);
    }

    return thermals;
}

function buildThermal(fixes: GPSFix[], startIndex: number, endIndex: number): Thermal | undefined {
    const segment = fixes.slice(startIndex, endIndex + 1);
    if (segment.length < 3) return undefined;

    const duration = (segment.at(-1)!.time.getTime() - segment[0].time.getTime()) / 1000;
    const altitudeGain = segment.at(-1)!.gpsAltitude - segment[0].gpsAltitude;
    const averageClimb = duration > 0 ? altitudeGain / duration : 0;
    const headings = segment.slice(1).map((fix, index) => bearing(
        segment[index].latitude, segment[index].longitude, fix.latitude, fix.longitude,
    ));
    const totalTurn = headings.slice(1).reduce(
        (sum, heading, index) => sum + Math.abs(headingDelta(headings[index], heading)), 0,
    );
    const circle = fitCircle(segment);

    if (duration < MIN_DURATION_SECONDS || Math.abs(totalTurn) < MIN_TURN_DEGREES ||
        circle.radius > MAX_RADIUS_METERS || averageClimb < MIN_AVERAGE_CLIMB) {
        return undefined;
    }

    const verticalRates = segment.slice(1).map((fix, index) => {
        const seconds = (fix.time.getTime() - segment[index].time.getTime()) / 1000;
        return seconds > 0 ? (fix.gpsAltitude - segment[index].gpsAltitude) / seconds : 0;
    });
    const driftDistance = haversineDistance(
        segment[0].latitude, segment[0].longitude,
        segment.at(-1)!.latitude, segment.at(-1)!.longitude,
    );

    return {
        startIndex,
        endIndex,
        startTime: segment[0].time,
        endTime: segment.at(-1)!.time,
        duration,
        altitudeGain,
        averageClimb,
        maximumClimb: Math.max(...verticalRates),
        minimumClimb: Math.min(...verticalRates),
        entryAltitude: segment[0].gpsAltitude,
        exitAltitude: segment.at(-1)!.gpsAltitude,
        averageRadius: circle.radius,
        center: circle.center,
        driftDirection: bearing(
            segment[0].latitude, segment[0].longitude,
            segment.at(-1)!.latitude, segment.at(-1)!.longitude,
        ),
        driftSpeed: driftDistance / duration * 3.6,
    };
}
