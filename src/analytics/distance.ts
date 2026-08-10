import { GPSFix } from "../igc";
import { haversineDistance } from "./geometry/haversine";

export function calculateDistance(fixes: GPSFix[]): number {

    let distance = 0;

    for (let i = 1; i < fixes.length; i++) {

        distance += haversineDistance(

            fixes[i - 1].latitude,
            fixes[i - 1].longitude,

            fixes[i].latitude,
            fixes[i].longitude

        );

    }

    return distance / 1000;
}