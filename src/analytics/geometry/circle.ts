import { GeoPoint } from "./centroid";
import { centroid } from "./centroid";
import { haversineDistance } from "./haversine";

export interface CircleFit {

    center: GeoPoint;

    radius: number;

}

export function fitCircle(
    points: GeoPoint[]
): CircleFit {
    const center = centroid(points);

    const radius = points.reduce(
        (sum, point) => sum + haversineDistance(
            center.latitude,
            center.longitude,
            point.latitude,
            point.longitude,
        ),
        0,
    ) / points.length;

    return { center, radius };
}
