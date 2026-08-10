import { Queue } from "bullmq";
import { redis } from "../config/redis";

export interface FlightJob {

    flightId: string;

    path: string;

}

export const flightQueue = new Queue<FlightJob>(
    "flight-processing",
    {
        connection: redis
    }
);