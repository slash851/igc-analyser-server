import { GPSFix } from "../igc";

export function averageGroundSpeed(
    distanceKm: number,
    fixes: GPSFix[]
): number {

    if (fixes.length < 2) return 0;

    const seconds =
        (fixes.at(-1)!.time.getTime() -
            fixes[0].time.getTime()) / 1000;

    if (seconds <= 0) return 0;

    return distanceKm / (seconds / 3600);
}