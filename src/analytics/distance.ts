import { GPSFix } from "../igc";
import { geodesicDistanceMeters } from "./xc-scoring";

export function calculateDistance(fixes: GPSFix[]): number {

    let distance = 0;

    for (let i = 1; i < fixes.length; i++) {

        distance += geodesicDistanceMeters(fixes[i - 1], fixes[i]);

    }

    return distance / 1000;
}
