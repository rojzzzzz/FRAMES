import { PENDING_AUTHOR, type Board } from '../domain/board';

/**
 * Whether `after` holds a message, missing from `before`, that mentions `me` and that someone else wrote.
 * `before` is null for the board as it loaded, whose mentions are never new.
 */
export function hasNewMentionFor(me: string, before: Pick<Board, 'discussions'> | null, after: Pick<Board, 'discussions'>) {
  if (!before) return false;
  const seen = new Set(before.discussions.flatMap(d => d.messages.map(m => m.id)));
  return after.discussions.some(d => d.messages.some(m =>
    !seen.has(m.id) && m.authorId !== me && m.authorId !== PENDING_AUTHOR && m.mentions.includes(me)));
}

let audio: AudioContext | undefined;

/** Browsers start sound only after the person interacts with the page, so the first click or key press opens the audio. */
export function unlockMentionSound() {
  const unlock = () => {
    try { audio ??= new AudioContext(); void audio.resume(); } catch { /* No sound in this browser. */ }
  };
  window.addEventListener('pointerdown', unlock, { capture: true, once: true });
  window.addEventListener('keydown', unlock, { capture: true, once: true });
}

/** A short rising two-note chime, made in the browser. */
export function playMentionSound() {
  if (audio?.state !== 'running') return;
  const start = audio.currentTime;
  for (const [i, frequency] of [880, 1318.5].entries()) {
    const tone = audio.createOscillator(), volume = audio.createGain(), at = start + i * 0.12;
    tone.type = 'sine'; tone.frequency.value = frequency;
    volume.gain.setValueAtTime(0.0001, at);
    volume.gain.exponentialRampToValueAtTime(0.12, at + 0.015);
    volume.gain.exponentialRampToValueAtTime(0.0001, at + 0.22);
    tone.connect(volume).connect(audio.destination);
    tone.start(at); tone.stop(at + 0.24);
  }
}
