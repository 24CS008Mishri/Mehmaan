import { afterEach, expect, test, vi } from 'vitest';
import { manualRecognition, type CaptureView, type Recognition, type RecognitionResult } from './manual-recognition';
import { isPlaybackEcho } from './turn-end';

function harness() {
  vi.useFakeTimers();
  const sessions: Recognition[] = [];
  const submit = vi.fn();
  const views: CaptureView[] = [];
  const controls = manualRecognition({
    locale: 'en-IN', change: (view) => views.push(view), submit,
    create: () => {
      const session: Recognition = {
        lang: '', continuous: false, interimResults: false, onresult: null, onerror: null, onend: null,
        start() { this.onstart?.(); }, stop() {}, abort() {},
      };
      sessions.push(session);
      return session;
    },
  });
  const capture = (text: string, isFinal = true) => Object.assign([{ transcript: text }], { isFinal });
  const result = (...results: RecognitionResult[]) => sessions.at(-1)?.onresult?.({ results });
  const end = () => sessions.at(-1)?.onend?.();
  return { controls, sessions, submit, views, result, capture, end };
}

afterEach(() => vi.useRealTimers());

test('a denied permission leaves the browser draft usable without restarting the microphone', () => {
  const { controls, sessions, submit, views } = harness();
  controls.start();
  sessions[0].onerror?.({ error: 'not-allowed' });
  vi.advanceTimersByTime(10_000);
  expect(sessions).toHaveLength(1);
  expect(views.at(-1)?.error).toMatch(/browser site settings.*Wispr Flow.*typed input/u);
  expect(submit).not.toHaveBeenCalled();
});

test('echo matching suppresses assistant fragments and preserves corrections and isolated catalog words', () => {
  const spoken = 'That’s two coffees for ₹180. Would you like me to place the order?';
  expect(isPlaybackEcho('Would you like me to place the order?', spoken)).toBe(true);
  expect(isPlaybackEcho('Actually, make it three.', spoken)).toBe(false);
  expect(isPlaybackEcho('coffees', spoken)).toBe(false);
});

test('long pauses and recognition-end restart, interim revisions, and explicit Done submit one complete turn', () => {
  const { controls, sessions, submit, views, result, capture, end } = harness();
  controls.start();
  result(capture('Add a new product burger'));
  end();
  vi.advanceTimersByTime(4000);
  expect(sessions).toHaveLength(2);
  expect(submit).not.toHaveBeenCalled();
  result(capture('price is twenty', false));
  result(capture('price is twenty-five rupees'));
  vi.advanceTimersByTime(4200);
  expect(submit).not.toHaveBeenCalled();
  result(capture('price is twenty-five rupees'), capture('and quantity is twenty'));
  expect(views.at(-1)?.final).toBe('Add a new product burger price is twenty-five rupees and quantity is twenty');
  controls.done();
  controls.done();
  end();
  end();
  expect(submit).toHaveBeenCalledExactlyOnceWith('Add a new product burger price is twenty-five rupees and quantity is twenty');
});

test('interruption preserves the draft, cancel drops it, and late events cannot submit', () => {
  const { controls, sessions, submit, views, result, capture } = harness();
  controls.start();
  result(capture('Create burger'), capture('price is twenty', false));
  const first = sessions[0];
  first.onerror?.({ error: 'network' });
  expect(views.at(-1)).toMatchObject({ phase: 'paused', final: 'Create burger', interim: 'price is twenty' });
  expect(submit).not.toHaveBeenCalled();
  controls.cancel();
  first.onend?.();
  controls.done();
  expect(views.at(-1)).toMatchObject({ phase: 'idle', final: '' });
  expect(submit).not.toHaveBeenCalled();
});

test('hands-free silence waits for a final result and never submits interim confirmation alone', () => {
  const { controls, submit, views, result, capture, end } = harness();
  controls.start();
  result(capture('yes confirm', false));
  controls.done(true);
  end();
  expect(submit).not.toHaveBeenCalled();
  expect(views.at(-1)).toMatchObject({ phase: 'paused', interim: 'yes confirm' });
  controls.start();
  result(capture('Yes, confirm.'));
  controls.done(true);
  end();
  expect(submit).toHaveBeenCalledExactlyOnceWith('Yes, confirm.');
});
