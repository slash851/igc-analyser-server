import fs from "fs/promises";

import { ParsedFlight } from "./types";

import { HeaderParser } from "./header";

import { FixParser } from "./fixes";

export class IGCParser {

    async parse(path: string): Promise<ParsedFlight> {

        const text = await fs.readFile(path, "utf8");

        const lines = text
            .split(/\r?\n/)
            .filter(Boolean);

        const header = new HeaderParser().parse(lines);

        if (!header.date) {

            throw new Error(
                "IGC date not found."
            );

        }

        const fixes = new FixParser().parse(
            lines,
            header.date
        );

        return {

            header,

            fixes

        };

    }

}