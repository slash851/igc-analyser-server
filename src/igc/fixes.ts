import { GPSFix } from "./types";
import {
    parseLatitude,
    parseLongitude
} from "./utils";

export class FixParser {

    parse(
        lines: string[],
        date: Date
    ): GPSFix[] {

        const fixes: GPSFix[] = [];
        let previousTime: Date | undefined;

        for (const line of lines) {

            if (!line.startsWith("B"))
                continue;

            const hh = Number(line.substring(1,3));
            const mm = Number(line.substring(3,5));
            const ss = Number(line.substring(5,7));

            const time = new Date(date);

            time.setUTCHours(hh);
            time.setUTCMinutes(mm);
            time.setUTCSeconds(ss);

            // IGC flight logs may span midnight while the date header appears only
            // once. Keep timestamps chronological for duration and speed analytics.
            if (previousTime && time.getTime() < previousTime.getTime()) {
                time.setUTCDate(time.getUTCDate() + 1);
            }

            const latitude = parseLatitude(line.substring(7,15));
            const longitude = parseLongitude(line.substring(15,24));
            const pressureAltitude = Number(line.substring(25,30));
            const gpsAltitude = Number(line.substring(30,35));

            if (![latitude, longitude, pressureAltitude, gpsAltitude].every(Number.isFinite)) {
                continue;
            }

            fixes.push({

                time,

                latitude,

                longitude,

                valid: line.substring(24,25) === "A",

                pressureAltitude,

                gpsAltitude

            });

            previousTime = time;

        }

        return fixes;

    }

}
