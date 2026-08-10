import { Request, Response } from "express";
import { UploadService } from "../services/upload.service";
import { FlightRepository } from "../repositories/flight.repository";
import { HttpError } from "../utils/http-error";

const uploadService = new UploadService();
const flights = new FlightRepository();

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
        const result = await flights.deleteForUser(req.params.id as string, req.userId!);
        if (result.count === 0) throw new HttpError(404, "Flight not found");
        res.status(204).send();
    }

    async deepAnalysis(_req: Request, _res: Response) {
        throw new HttpError(
            501,
            "Deep AI analysis is not configured. Set up an AI provider before enabling this endpoint.",
        );
    }

}
