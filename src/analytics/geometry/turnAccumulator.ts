export function accumulatedTurn(
    headings: number[]
): number {
    let total = 0;

    for (let index = 1; index < headings.length; index += 1) {
        total += Math.abs(((headings[index] - headings[index - 1] + 540) % 360) - 180);
    }

    return total;
}
