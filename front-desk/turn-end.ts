import { agreement, decline, orderAgreement } from '../lib/voice/languages';
import { normalize } from '../lib/voice/parse';
import { spokenPayment } from '../lib/pal/payment-speech';

export function endOfTurnDelay(text: string, final: boolean, awaitingConfirmation: boolean) {
  const words = normalize(text);
  if (!words) return 4700;
  if (awaitingConfirmation && (agreement.test(words) || orderAgreement.test(words) || decline.test(words))) {
    return /\bconfirm\b/u.test(words) ? (final ? 450 : 720) : (final ? 650 : 950);
  }
  if (spokenPayment(text)) return final ? 550 : 900;
  if (/^(?:(?:i(?: would like| want| need)|id like)(?: to(?: order)?| (?:one|two|three|\d+))?|please|send|bring|mujhe|મારે|मुझे)$/u.test(words) ||
      /(?:^|\s)(?:and|or|actually|sorry|to|aur|और|અને)$/u.test(words)) return 5500;
  // An interim caption or a stated alternative still gets the longer pause.
  return final ? (/\b(?:or|ya)\b|या|અથવા/u.test(words) ? 820 : 680) : 1500;
}

export type VoiceEvidence = {
  mode?: 'automatic' | 'manual';
  language?: unknown;
  confidence?: number;
  alternative?: string;
  speechEndedAt?: number;
  submittedAt?: number;
};

export function isPlaybackEcho(transcript: string, playback: string) {
  const heard = normalize(transcript);
  const spoken = normalize(playback);
  return heard.split(' ').length >= 3 && ` ${spoken} `.includes(` ${heard} `);
}

export type TurnCaptureOptions = {
  handsFree?: boolean;
  autoStart?: number;
  awaitingConfirmation?: boolean;
};
