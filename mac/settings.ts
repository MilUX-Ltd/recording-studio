// What the person chose, and what that means for the studio. No Electron in here, so that it can be tested on its own.
import { join } from 'node:path';

export interface Settings {
  /** Who can join: people at this Mac, anyone through a temporary address, or anyone through your own address. */
  reach: 'here' | 'temporary' | 'own';
  address: string;
  recordings: string;
  relayKeyId: string;
  speech: 'none' | 'here' | 'server';
  speechServer: string;
  speechModel: string;
  language: string;
  /** Whether AI tools may connect, over MCP. */
  aiTools: boolean;
  /** The first run is over: a test recording worked, or the person skipped it. */
  begun: boolean;
}
/** Kept in the Mac's keychain, never in the settings file. */
export interface Secrets { tunnelToken: string; relayToken: string; speechKey: string; setupCode: string }

export const PORT = 3000;
/** whisper.cpp's large-v3-turbo, reduced in size. A good match for a Mac with Apple silicon. */
export const MODEL = {
  file: 'ggml-large-v3-turbo-q5_0.bin', bytes: 574_041_195, sha1: 'e050f7970618a659205450ad97eb95a18d69c9ee',
  url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin',
};

export const defaults = (movies: string): Settings => ({
  reach: 'here', address: '', recordings: join(movies, 'Recording Studio'), relayKeyId: '',
  speech: 'none', speechServer: '', speechModel: '', language: 'en', aiTools: false, begun: false,
});

/** Tidies what was typed. "studio.example.com/" and "https://studio.example.com" mean the same thing. */
export function tidyAddress(typed: string): string {
  const text = typed.trim().replace(/^http:\/\//i, 'https://');
  if (!text) return '';
  try {
    const url = new URL(/^https:\/\//i.test(text) ? text : `https://${text}`);
    return url.hostname.includes('.') ? url.origin : '';
  } catch {
    return '';
  }
}

/** People often copy the whole command that Cloudflare shows. The token is the long part at the end. */
export const tidyToken = (typed: string) => /(eyJ[\w+/=-]{40,})/.exec(typed)?.[1] ?? typed.trim();

/** Whether a whole token is in there. Cloudflare shows its command with stars over the middle, so one copied by hand has a hole in it. */
export const hasToken = (typed: string) => /eyJ[\w+/=-]{40,}/.test(typed);

/** What Cloudflare's program says as it connects. Null for the many lines that change nothing. */
export function lineSays(log: string): 'ok' | 'refused' | null {
  if (/Unauthorized|token is not valid/i.test(log)) return 'refused';
  return log.includes('Registered tunnel connection') ? 'ok' : null;
}

/** Turns off whatever is only half set up, so that it cannot stop the studio from starting. */
export function heal(s: Settings, k: Secrets): Settings {
  const out = { ...s };
  if (out.reach === 'own' && (!tidyAddress(out.address) || !k.tunnelToken)) out.reach = 'here';
  if (Boolean(out.relayKeyId) !== Boolean(k.relayToken)) out.relayKeyId = k.relayToken = '';
  if (out.speech === 'server' && !isServer(out.speechServer)) out.speech = 'none';
  return out;
}
const isServer = (typed: string) => /^https?:\/\/[^/]+/.test(typed);

export function problems(s: Settings, k: Secrets): string[] {
  const out: string[] = [];
  if (!s.recordings) out.push('Choose a folder for your recordings.');
  if (s.reach === 'own' && !tidyAddress(s.address)) out.push('Enter your web address, such as studio.example.com.');
  if (s.reach === 'own' && !k.tunnelToken) out.push('Paste the command from Cloudflare.');
  if (Boolean(s.relayKeyId) !== Boolean(k.relayToken)) out.push('The call relay needs both its key ID and its token.');
  if (s.speech === 'server' && !isServer(s.speechServer)) out.push('Enter the speech server’s address, starting with http:// or https://.');
  return out;
}

export function environment(s: Settings, k: Secrets, at: { data: string; publicUrl: string; model: string | null }): Record<string, string> {
  const outside = s.reach !== 'here';
  return {
    PORT: String(PORT), HOST: '127.0.0.1', PUBLIC_URL: at.publicUrl, DATA_DIR: at.data, RECORDINGS_DIR: s.recordings, SETUP_TOKEN: k.setupCode,
    TRUST_PROXY: String(outside), AI_TOOLS: String(s.aiTools), RUNS_AS: 'mac',
    ...(outside && { STUN_URLS: 'stun:stun.cloudflare.com:3478' }),
    ...(outside && s.relayKeyId && k.relayToken && { CLOUDFLARE_TURN_KEY_ID: s.relayKeyId, CLOUDFLARE_TURN_TOKEN: k.relayToken }),
    ...(s.speech === 'here' && at.model && { SPEECH_MODEL: at.model, SPEECH_LANGUAGE: s.language }),
    ...(s.speech === 'server' && {
      SPEECH_SERVER: s.speechServer, SPEECH_LANGUAGE: s.language, ...(s.speechModel && { SPEECH_MODEL: s.speechModel }), ...(k.speechKey && { SPEECH_KEY: k.speechKey }),
    }),
  };
}
