import "dotenv/config";

import app from "./app";
import { createFlightWorker } from "./workers/flight.worker";
import { createDeepAnalysisWorker } from "./workers/deep-analysis.worker";

const port = Number(process.env.PORT) || 3000;
// Bind explicitly to every IPv4 network interface so a phone on the same LAN
// can reach the development API at http://<computer-lan-ip>:3000.
const host = process.env.HOST || "0.0.0.0";

app.listen(port, host, () => {

    console.log(`Server started on http://${host}:${port}`);

});

// Local development runs the API and queue consumers together so an uploaded
// flight cannot silently remain in UPLOADED because a second terminal was missed.
// Production keeps workers as a separate process via `npm run worker`.
if (process.env.RUN_WORKERS === "true") {
    createFlightWorker();
    createDeepAnalysisWorker();
    console.log("Development workers started (local IGC analysis and AI coaching)");
}
