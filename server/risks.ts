// What can cost a recording, as opposed to what only spoils the call. The server, the studio page and AI tools share this list.

export type RiskCode = 'microphone' | 'camera' | 'silent' | 'saving' | 'space' | 'refused' | 'closed' | 'lost' | 'busy';

/** What to say, and what to do on that person's computer. `whose` is "Your" or "Sam’s", `who` is "You" or "Sam". */
const WORDS: Record<RiskCode, (whose: string, who: string) => [what: string, fix: string]> = {
  microphone: (whose) => [`${whose} microphone has stopped.`, 'Plug it back in, then leave the studio and come back in.'],
  camera: (whose) => [`${whose} camera has stopped. The voice is still being recorded.`, 'Plug it back in, then leave the studio and come back in.'],
  silent: (whose) => [`No sound is coming from ${whose === 'Your' ? 'your' : whose} microphone.`, 'Check that it is switched on, and not muted on the microphone or headset itself.'],
  saving: (whose) => [`${whose} computer has stopped saving the recording.`, 'Free some disk space and keep the page open. Until then, a closed page would lose what has not uploaded.'],
  space: (whose) => [`${whose} computer is nearly full.`, 'Free some disk space. Recording stops when it runs out.'],
  refused: (whose) => [`Part of ${whose === 'Your' ? 'your' : whose} recording cannot be uploaded.`, 'Keep the tab open and choose “Save a copy” when the recording ends.'],
  busy: (whose) => [`${whose} computer cannot keep up, and is losing moments of sound.`, 'Close other programs. If it goes on, stop, and choose a lower picture quality before you start again.'],
  closed: (_, who) => [`${who} closed the studio and is not being recorded.`, 'Open the invitation link again on the same computer. The rest uploads by itself.'],
  lost: (_, who) => [`The studio has lost contact with ${who}.`, 'If their tab is still open they are still being recorded. Wait until they are back before you carry on.'],
};

export interface Risk { id: string; name: string; code: RiskCode }

export const isRisk = (code: unknown): code is RiskCode => typeof code === 'string' && Object.hasOwn(WORDS, code);

export function describeRisk(r: Risk, self = false): { what: string; fix: string } {
  const [what, fix] = WORDS[r.code](self ? 'Your' : `${r.name}’s`, self ? 'You' : r.name);
  return { what, fix };
}
