import { Request, Response } from "express";
import { HttpError } from "../utils/http-error";
import { RevenueCatService } from "../services/revenuecat.service";

const revenueCat = new RevenueCatService();

export class RevenueCatController {
    async webhook(req: Request, res: Response) {
        if (!Buffer.isBuffer(req.body)) throw new HttpError(400, "RevenueCat webhook must contain a raw JSON body.");
        const result = await revenueCat.process(
            req.body,
            req.get("authorization") ?? undefined,
            req.get("x-revenuecat-webhook-signature") ?? undefined,
        );
        res.status(200).json({ received: true, duplicate: result.duplicate });
    }
}
