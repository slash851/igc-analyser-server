import { prisma } from "../config/prisma";

export class WingRepository {

    async listForUser(userId: string) {
        return prisma.wing.findMany({
            where: { userId },
            orderBy: [{ flightCount: "desc" }, { createdAt: "desc" }],
        });
    }

    async findForUser(id: string, userId: string) {
        return prisma.wing.findFirst({
            where: { id, userId },
            include: {
                flights: {
                    orderBy: { createdAt: "desc" },
                    select: { id: true, filename: true, launchTime: true, durationSec: true, distanceKm: true },
                },
            },
        });
    }

    async findOrCreate(userId: string, manufacturer: string, model: string, size?: string) {

        const existing = await prisma.wing.findFirst({
            where: {
                userId,
                manufacturer,
                model,
                size
            }
        });

        if (existing) {
            return existing;
        }

        return prisma.wing.create({
            data: {
                userId,
                manufacturer,
                model,
                size
            }
        });

    }

    async incrementFlight(id: string, duration: number) {

        return prisma.wing.update({
            where: { id },
            data: {
                flightCount: {
                    increment: 1
                },
                totalDuration: {
                    increment: duration
                }
            }
        });

    }

}
