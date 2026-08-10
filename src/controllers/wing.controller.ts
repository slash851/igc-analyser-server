import { Request, Response } from "express";
import { WingRepository } from "../repositories/wing.repository";
import { HttpError } from "../utils/http-error";

const wings = new WingRepository();

export class WingController {
    async list(req: Request, res: Response) {
        res.json(await wings.listForUser(req.userId!));
    }

    async get(req: Request, res: Response) {
        const wing = await wings.findForUser(req.params.id as string, req.userId!);
        if (!wing) throw new HttpError(404, "Wing not found");
        res.json(wing);
    }
}
