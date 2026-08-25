import IORedis from "ioredis";

const redisOptions = {
    host: process.env.REDIS_HOST || "localhost",
    port: Number(process.env.REDIS_PORT) || 6379,
    connectTimeout: 5_000,
};

export const redis = new IORedis({
    ...redisOptions,
    // Commands must fail promptly when Redis is unavailable. Keeping them in
    // ioredis's offline queue makes an HTTP upload wait indefinitely.
    enableOfflineQueue: false,
    maxRetriesPerRequest: null,
});

/**
 * BullMQ workers issue blocking Redis commands (such as BZPOPMIN). They need
 * an offline queue while reconnecting; otherwise ioredis rejects those
 * commands before the connection becomes writable.
 */
export function createWorkerRedisConnection() {
    return new IORedis({
        ...redisOptions,
        enableOfflineQueue: true,
        // Required by BullMQ workers so a transient Redis outage is retried
        // instead of turning an in-progress job into a request failure.
        maxRetriesPerRequest: null,
    });
}
