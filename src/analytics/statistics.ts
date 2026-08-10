import { GPSFix } from "../igc";

export interface FlightStatistics {

    averageClimb: number;

    averageSink: number;

    maxClimb: number;

    maxSink: number;

}

export function calculateStatistics(
    fixes: GPSFix[]
): FlightStatistics {

    const climbs: number[] = [];
    const sinks: number[] = [];

    for (let i = 1; i < fixes.length; i++) {

        const dt =
            (fixes[i].time.getTime() -
                fixes[i - 1].time.getTime()) / 1000;

        if (dt <= 0) continue;

        const vertical =
            (fixes[i].gpsAltitude -
                fixes[i - 1].gpsAltitude) / dt;

        if (vertical > 0)
            climbs.push(vertical);
        else
            sinks.push(vertical);

    }

    return {

        averageClimb:
            climbs.length
                ? climbs.reduce((a, b) => a + b, 0) /
                  climbs.length
                : 0,

        averageSink:
            sinks.length
                ? sinks.reduce((a, b) => a + b, 0) /
                  sinks.length
                : 0,

        maxClimb:
            climbs.length
                ? Math.max(...climbs)
                : 0,

        maxSink:
            sinks.length
                ? Math.min(...sinks)
                : 0

    };

}