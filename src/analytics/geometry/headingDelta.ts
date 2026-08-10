export function headingDelta(
    previous: number,
    current: number
): number {
    return ((current - previous + 540) % 360) - 180;
}
