export function parseLatitude(value: string): number {

    const deg = Number(value.substring(0,2));

    const min = Number(value.substring(2,7)) / 1000;

    const hemi = value.substring(7,8);

    let lat = deg + min / 60;

    if (hemi === "S")
        lat *= -1;

    return lat;

}

export function parseLongitude(value: string): number {

    const deg = Number(value.substring(0,3));

    const min = Number(value.substring(3,8)) / 1000;

    const hemi = value.substring(8,9);

    let lon = deg + min / 60;

    if (hemi === "W")
        lon *= -1;

    return lon;

}