/** What the host answers about the member list: who is connected, and everyone else on it with when they were last here. */
export interface MemberView { online: string[]; past: { id: string; lastSeen?: string }[] }

/** The answer to a removal: who left the list, who had come back online and was kept, and the list after it. */
export interface Removal extends MemberView { removed: string[]; kept: string[] }
