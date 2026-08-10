import IORedis from "ioredis";

export const redis = new IORedis({
    host: process.env.REDIS_HOST || "localhost",
    port: Number(process.env.REDIS_PORT) || 6379,
    // Commands must fail promptly when Redis is unavailable. Keeping them in
    // ioredis's offline queue makes an HTTP upload wait indefinitely.
    enableOfflineQueue: false,
    connectTimeout: 5_000,
    maxRetriesPerRequest: null,
});
