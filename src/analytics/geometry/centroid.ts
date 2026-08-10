export interface GeoPoint {
    latitude: number;
    longitude: number;
}

export function centroid(
    points: GeoPoint[]
): GeoPoint {
    if (points.length === 0) {
        throw new Error("Cannot calculate the centroid of an empty point set.");
    }

    const total = points.reduce(
        (sum, point) => ({
            latitude: sum.latitude + point.latitude,
            longitude: sum.longitude + point.longitude,
        }),
        { latitude: 0, longitude: 0 },
    );

    return {
        latitude: total.latitude / points.length,
        longitude: total.longitude / points.length,
    };
}
