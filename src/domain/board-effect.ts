/** An announcement for currently connected browsers, never part of a saved board. */
export type BoardEffect = { id: string; kind: 'confetti' | 'rain'; name: string; card?: string; started: number };
