import { prisma } from "../config/prisma";
import { FlightStatus } from "@prisma/client";

export class FlightRepository {

    async create(data: {
        filename: string;
        originalFile: string;
        userId: string;
    }) {

        return prisma.flight.create({
            data
        });

    }

    async updateStatus(id: string, status: FlightStatus) {

        return prisma.flight.update({
            where: { id },
            data: { status }
        });

    }

    async findById(id: string) {

        return prisma.flight.findUnique({
            where: { id },
            include: {
                analyses: true,
                deepAnalyses: true,
                wing: true,
                track: true
            }
        });

    }

    async findForUser(id: string, userId: string) {
        return prisma.flight.findFirst({
            where: { id, userId },
            include: {
                analyses: { orderBy: { createdAt: "desc" } },
                deepAnalyses: { orderBy: { createdAt: "desc" } },
                wing: true,
                track: true,
            },
        });
    }

    async listForUser(userId: string) {
        return prisma.flight.findMany({
            where: { userId },
            include: { wing: true },
            orderBy: { createdAt: "desc" },
        });
    }

    async deleteForUser(id: string, userId: string) {
        return prisma.flight.deleteMany({ where: { id, userId } });
    }

    async findOriginalFileForUser(id: string, userId: string) {
        return prisma.flight.findFirst({
            where: { id, userId },
            select: { originalFile: true },
        });
    }

    async createUpload(data: {

    filename: string;

    originalFile: string;

    userId: string;

}) {

    return prisma.flight.create({

        data: {

            filename: data.filename,

            originalFile: data.originalFile,

            userId: data.userId

        }

    });

}

}
