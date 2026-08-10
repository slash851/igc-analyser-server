export interface IGCHeader {

    pilot?: string;

    gliderType?: string;

    gliderId?: string;

    competitionClass?: string;

    competitionId?: string;

    gpsDatum?: string;

    firmware?: string;

    hardware?: string;

    loggerType?: string;

    loggerId?: string;

    date?: Date;

}

export interface GPSFix {

    time: Date;

    latitude: number;

    longitude: number;

    pressureAltitude: number;

    gpsAltitude: number;

    valid: boolean;

}

export interface ParsedFlight {

    header: IGCHeader;

    fixes: GPSFix[];

}