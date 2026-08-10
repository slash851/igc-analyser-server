import { prisma } from "../config/prisma";

export class LogbookService {
    async insights(userId: string) {
        const flights = await prisma.flight.findMany({
            where: { userId, status: "COMPLETED" },
            select: { createdAt: true, distanceKm: true, durationSec: true, maxAltitude: true, wing: { select: { manufacturer: true, model: true } } },
            orderBy: { launchTime: "asc" },
        });
        const totalDistanceKm = flights.reduce((sum, flight) => sum + (flight.distanceKm ?? 0), 0);
        const totalDurationSec = flights.reduce((sum, flight) => sum + (flight.durationSec ?? 0), 0);
        const midpoint = Math.ceil(flights.length / 2);
        const averageDistance = (items: typeof flights) => items.length ? items.reduce((sum, flight) => sum + (flight.distanceKm ?? 0), 0) / items.length : 0;
        const earlierAverageKm = averageDistance(flights.slice(0, midpoint));
        const recentAverageKm = averageDistance(flights.slice(midpoint));
        const wingSummary = new Map<string, { flights: number; distanceKm: number }>();
        for (const flight of flights) {
            const name = flight.wing ? `${flight.wing.manufacturer} ${flight.wing.model}` : "Unknown wing";
            const value = wingSummary.get(name) ?? { flights: 0, distanceKm: 0 };
            value.flights += 1;
            value.distanceKm += flight.distanceKm ?? 0;
            wingSummary.set(name, value);
        }
        const recommendations = flights.length < 3
            ? ["Build a baseline with at least three comparable flights before drawing performance conclusions."]
            : recentAverageKm > earlierAverageKm
                ? ["Your recent average distance is improving. Repeat the launch and timing decisions from your longer flights."]
                : ["Compare launch timing, wind, and thermal use on your shorter recent flights before changing technique."];
        return {
            flightCount: flights.length,
            totalDistanceKm: Number(totalDistanceKm.toFixed(1)),
            totalDurationSec,
            distanceTrend: { earlierAverageKm: Number(earlierAverageKm.toFixed(1)), recentAverageKm: Number(recentAverageKm.toFixed(1)), direction: recentAverageKm > earlierAverageKm ? "improving" : recentAverageKm < earlierAverageKm ? "declining" : "stable" },
            wings: [...wingSummary.entries()].map(([wing, value]) => ({ wing, ...value, distanceKm: Number(value.distanceKm.toFixed(1)) })),
            recommendations,
            limitation: "This trend compares recorded flights only; weather, sites, and task intent are not normalized.",
        };
    }
}
