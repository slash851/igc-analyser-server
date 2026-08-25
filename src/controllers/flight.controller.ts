import { Request, Response } from "express";
import { UploadService } from "../services/upload.service";
import { FlightRepository } from "../repositories/flight.repository";
import { HttpError } from "../utils/http-error";
import { DeepAnalysisService } from "../services/deep-analysis.service";
import { removeFileIfPresent } from "../utils/file-storage";
import { flightCoach } from "../services/flight-coach.service";

const uploadService = new UploadService();
const flights = new FlightRepository();
const deepAnalysis = new DeepAnalysisService();

export class FlightController {

    async upload(req: Request, res: Response) {

        if (!req.file) {

            return res.status(400).json({

                message: "No IGC file uploaded"

            });

        }

        const flight = await uploadService.upload(

            req.userId!,

            req.file

        );

        res.status(202).json({

            message: "Flight queued",

            id: flight.id,

            status: flight.status

        });

    }

    async list(req: Request, res: Response) {
        res.json(await flights.listForUser(req.userId!));
    }

    async get(req: Request, res: Response) {
        const flight = await flights.findForUser(req.params.id as string, req.userId!);
        if (!flight) throw new HttpError(404, "Flight not found");
        res.json(flight);
    }

    async remove(req: Request, res: Response) {
        const flight = await flights.findOriginalFileForUser(req.params.id as string, req.userId!);
        if (!flight) throw new HttpError(404, "Flight not found");
        const result = await flights.deleteForUser(req.params.id as string, req.userId!);
        if (result.count === 0) throw new HttpError(404, "Flight not found");
        await removeFileIfPresent(flight.originalFile);
        res.status(204).send();
    }

    async deepAnalysis(req: Request, res: Response) {
        const analysis = await deepAnalysis.enqueue(req.params.id as string, req.userId!);
        res.status(202).json(analysis);
    }

    async coach(req: Request, res: Response) {
        const coach = await flightCoach.getFlightCoach(req.params.id as string, req.userId!);
        if (!coach) throw new HttpError(404, "Coaching data is not available for this flight yet.");
        res.json(coach);
    }

    async coachDecisionPoints(req: Request, res: Response) {
        const points = await flightCoach.decisionPoints(req.params.id as string, req.userId!);
        res.json(points);
    }

    async coachAnalyze(req: Request, res: Response) {
        const analysis = await flightCoach.analyze(req.params.id as string, req.userId!);
        res.status(analysis?.status === "COMPLETED" ? 200 : 202).json(analysis);
    }

    async compareCoach(req: Request, res: Response) {
        const result = await flightCoach.compare(req.params.id as string, req.params.otherFlightId as string, req.userId!);
        if (!result) throw new HttpError(404, "One or both coaching reports are unavailable.");
        res.json(result);
    }

}
