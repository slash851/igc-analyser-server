import { FlightRepository } from "../repositories/flight.repository";
import { flightQueue } from "../queues/flight.queue";
import { HttpError } from "../utils/http-error";

const flights = new FlightRepository();

export class UploadService {

    async upload(

        userId: string,

        file: Express.Multer.File

    ) {

        const flight = await flights.createUpload({

            filename: file.originalname,

            originalFile: file.path,

            userId

        });

        try {
            await Promise.race([
                flightQueue.add(
                    "process",
                    { flightId: flight.id, path: file.path },
                    { attempts: 3, removeOnComplete: 100, removeOnFail: 100 },
                ),
                new Promise<never>((_, reject) => {
                    setTimeout(() => reject(new Error("Redis connection timed out")), 5_000);
                }),
            ]);
        } catch (error) {
            await flights.deleteForUser(flight.id, userId);
            throw new HttpError(
                503,
                "Flight processing is temporarily unavailable. Check the Redis connection and try again.",
            );
        }

        return flight;

    }

}
