import { IGCHeader } from "./types";

export class HeaderParser {

    parse(lines: string[]): IGCHeader {

        const header: IGCHeader = {};

        for (const line of lines) {

            if (!line.startsWith("H"))
                continue;

            if (line.startsWith("HFPLTPILOTINCHARGE:")) {

                header.pilot = line.substring(19).trim();

            }

            else if (line.startsWith("HFGTYGLIDERTYPE:")) {

                header.gliderType = line.substring("HFGTYGLIDERTYPE:".length).trim();

            }

            else if (line.startsWith("HFGIDGLIDERID:")) {

                header.gliderId = line.substring(15).trim();

            }

            else if (line.startsWith("HFDTE")) {

                // Both HFDTEddmmyy and HFDTEDATE:ddmmyy[,..] are valid IGC
                // header forms. Extract the first six-digit date defensively.
                const value = line.match(/\d{6}/)?.[0];
                if (!value) continue;

                const day = Number(value.substring(0,2));
                const month = Number(value.substring(2,4));
                const year = 2000 + Number(value.substring(4,6));

                const date = new Date(Date.UTC(year, month - 1, day));
                if (
                    date.getUTCFullYear() === year &&
                    date.getUTCMonth() === month - 1 &&
                    date.getUTCDate() === day
                ) {
                    header.date = date;
                }

            }

        }

        return header;

    }

}
