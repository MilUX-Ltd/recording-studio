export type TrackKind = 'camera' | 'mic' | 'screen';
/** receiving: chunks arriving. uploaded: all here, waiting for assembly. ready: in the edit pack. */
export type TrackStatus = 'receiving' | 'uploaded' | 'ready' | 'failed';
/** Pairs a sample count with the server time (ms) at which the browser had captured that many samples. */
export type ClockMark = [samples: number, serverMs: number];
