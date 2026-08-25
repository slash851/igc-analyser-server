import assert from "node:assert/strict";
import test from "node:test";
import { access, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { removeFileIfPresent } from "../src/utils/file-storage";

test("removes an upload and treats a previously removed upload as cleaned up", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "igc-analyser-test-"));
    const filePath = path.join(directory, "flight.igc");
    await writeFile(filePath, "test");

    try {
        await removeFileIfPresent(filePath);
        await assert.rejects(access(filePath));
        await removeFileIfPresent(filePath);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});
