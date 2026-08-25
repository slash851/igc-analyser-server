import "dotenv/config";
import { createFlightWorker } from "./workers/flight.worker";
import { createDeepAnalysisWorker } from "./workers/deep-analysis.worker";

createFlightWorker();
createDeepAnalysisWorker();

console.log("Workers started");
