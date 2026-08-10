import { Request, Response } from "express";
import { LogbookService } from "../services/logbook.service";

const logbook = new LogbookService();

export class LogbookController {
    async insights(req: Request, res: Response) {
        res.json(await logbook.insights(req.userId!));
    }
}
