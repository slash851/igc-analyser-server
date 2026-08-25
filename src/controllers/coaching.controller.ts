import { Request, Response } from "express";
import { flightCoach } from "../services/flight-coach.service";
import { HttpError } from "../utils/http-error";
import { prisma } from "../config/prisma";

export class CoachingController {
    async progress(req: Request, res: Response) { res.json(await flightCoach.progress(req.userId!)); }
    async goals(req: Request, res: Response) {
        res.json(await prisma.coachingGoal.findMany({
            where: { userId: req.userId! }, orderBy: { createdAt: "desc" }, take: 30,
            include: { evaluations: { orderBy: { createdAt: "desc" }, take: 1 } },
        }));
    }
    async chat(req: Request, res: Response) {
        const { flightId, question, conversationId } = req.body ?? {};
        if (typeof flightId !== "string" || typeof question !== "string") throw new HttpError(400, "flightId and question are required.");
        res.json(await flightCoach.chat(req.userId!, flightId, question, typeof conversationId === "string" ? conversationId : undefined));
    }
    async conversation(req: Request, res: Response) {
        const conversation = await flightCoach.conversation(req.userId!, req.params.id as string);
        if (!conversation) throw new HttpError(404, "Coaching conversation not found.");
        res.json(conversation);
    }
}
