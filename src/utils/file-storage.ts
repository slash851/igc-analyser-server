import { unlink } from "fs/promises";

/** Removes a locally stored upload. A missing file is already cleaned up. */
export async function removeFileIfPresent(filePath: string): Promise<void> {
    try {
        await unlink(filePath);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
}
