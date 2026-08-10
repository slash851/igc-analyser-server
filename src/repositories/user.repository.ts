import { prisma } from "../config/prisma";

export class UserRepository {

    async create(data: {
        email: string;
        passwordHash: string;
        name: string;
    }) {

        return prisma.user.create({
            data
        });

    }

    async findByEmail(email: string) {

        return prisma.user.findUnique({
            where: {
                email
            }
        });

    }

    async findById(id: string) {

        return prisma.user.findUnique({
            where: {
                id
            }
        });

    }

}