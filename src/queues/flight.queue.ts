import { Queue } from "bullmq";
import { redis } from "../config/redis";

export interface FlightJob {

    flightId: string;

    path: string;

}

export const FLIGHT_PROCESSING_ATTEMPTS = 3;

export const flightQueue = new Queue<FlightJob>(
    "flight-processing",
    {
        connection: redis
    }
);

export interface DeepAnalysisJob {
    analysisId: string;
}

export const DEEP_ANALYSIS_ATTEMPTS = 2;

export const deepAnalysisQueue = new Queue<DeepAnalysisJob>("deep-analysis", {
    connection: redis,
});
