import { GPSFix } from "../igc";

export function maxAltitude(fixes: GPSFix[]): number {

    return Math.max(...fixes.map(f => f.gpsAltitude));

}

export function minAltitude(fixes: GPSFix[]): number {

    return Math.min(...fixes.map(f => f.gpsAltitude));

}