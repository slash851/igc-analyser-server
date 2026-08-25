export interface Thermal {

    startIndex:number;

    endIndex:number;

    startTime:Date;

    endTime:Date;

    duration:number;

    altitudeGain:number;

    averageClimb:number;

    maximumClimb:number;

    minimumClimb:number;

    entryAltitude:number;

    exitAltitude:number;

    averageRadius:number;

    center: { latitude: number; longitude: number };

    driftDirection:number;

    driftSpeed:number;

}
