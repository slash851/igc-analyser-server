import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import { IGCParser } from "../src/igc";

test("parses the bundled IGC flight's metadata and chronological fixes", async () => {
    const parsed = await new IGCParser().parse(path.join(process.cwd(), "test.igc"));

    assert.equal(parsed.header.pilot, "karol bednarz");
    assert.equal(parsed.header.gliderType, "Ozone Buzz Z6");
    assert.equal(parsed.header.date?.toISOString().slice(0, 10), "2024-07-02");
    assert.ok(parsed.fixes.length > 100);
    assert.ok(parsed.fixes.every((fix, index) => index === 0 || fix.time >= parsed.fixes[index - 1].time));
});
