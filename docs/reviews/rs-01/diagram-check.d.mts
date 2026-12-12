export const diagramRequest: string;
export const existingWork: { id: string; text: string; x: number; y: number }[];
export function checkDiagram(board: unknown): { ok: boolean; detail: string };
