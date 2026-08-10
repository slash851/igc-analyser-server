export function bearing(
    lat1: number,
    lon1: number,
    lat2: number,
    lon2: number
): number
{
    const toRadians = (degrees: number) => degrees * Math.PI / 180;
    const toDegrees = (radians: number) => radians * 180 / Math.PI;

    const deltaLongitude = toRadians(lon2 - lon1);
    const fromLatitude = toRadians(lat1);
    const toLatitude = toRadians(lat2);

    const y = Math.sin(deltaLongitude) * Math.cos(toLatitude);
    const x = Math.cos(fromLatitude) * Math.sin(toLatitude) -
        Math.sin(fromLatitude) * Math.cos(toLatitude) * Math.cos(deltaLongitude);

    return (toDegrees(Math.atan2(y, x)) + 360) % 360;
}
