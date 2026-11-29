'use client';

import { useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import type { DailyCall } from '@daily-co/daily-js';
import type { LiveDiagnostic, LiveRoom } from '../lib/pal/contracts';
import { dailyJoinDiagnostic, joinDailyRoom } from './daily-join';

export default function TavusVideo({ room, label, muted, onReady, onSpoken, onSpeaking, onDisconnect, stage = false }: {
  room: LiveRoom; label: string; muted?: boolean; onDisconnect: (diagnostic: LiveDiagnostic) => void;
  onReady?: () => void;
  onSpoken?: () => void;
  onSpeaking?: (active: boolean, interrupted?: boolean) => void;
  stage?: boolean;
}) {
  const media = useRef<HTMLVideoElement>(null);
  const [joined, setJoined] = useState(false);
  const disconnect = useEffectEvent(onDisconnect);
  const ready = useEffectEvent(() => onReady?.());
  const spoken = useEffectEvent(() => onSpoken?.());
  const speakingChanged = useEffectEvent((active: boolean, interrupted?: boolean) => onSpeaking?.(active, interrupted));
  useLayoutEffect(() => {
    let closed = false;
    let call: DailyCall | undefined;
    const element = media.current;
    let failed = false;
    let connected = false;
    let announced = false;
    let speaking = false;
    const fail = (error?: unknown) => {
      if (closed || failed) return;
      failed = true;
      disconnect(dailyJoinDiagnostic(error));
    };
    async function connect() {
      try {
        const { default: Daily } = await import('@daily-co/daily-js');
        if (closed) return;
        call = Daily.createCallObject({ audioSource: false, videoSource: false });
        const update = () => {
          if (closed || !media.current || !call) return;
          const remote = Object.values(call.participants()).find((participant) => !participant.local);
          const tracks = [remote?.tracks.audio.persistentTrack, remote?.tracks.video.persistentTrack]
            .filter((track): track is MediaStreamTrack => Boolean(track));
          const element = media.current;
          const previous = (element.srcObject as MediaStream | null)?.getTracks() ?? [];
          if (previous.length !== tracks.length || !tracks.every((track) => previous.includes(track))) {
            element.srcObject = tracks.length ? new MediaStream(tracks) : null;
          }
          if (connected && !announced && tracks.length > 0) {
            announced = true;
            ready();
          }
        };
        call.on('participant-updated', update).on('track-started', update)
          .on('app-message', ({ data }) => {
            if (closed || data?.message_type !== 'conversation' ||
                !['pal', 'replica'].includes(data?.properties?.role)) return;
            if (data.event_type === 'conversation.started_speaking' && !speaking) {
              speaking = true;
              speakingChanged(true);
            }
            else if (data.event_type === 'conversation.stopped_speaking' && speaking) {
              speaking = false;
              speakingChanged(false, data.properties.interrupted === true);
              spoken();
            }
          })
          .on('left-meeting', fail).on('error', fail);
        await joinDailyRoom(call, room);
        if (!closed && !failed) { connected = true; setJoined(true); update(); }
      } catch (error) { fail(error); }
    }
    void connect();
    return () => {
      closed = true;
      element?.pause();
      if (element) element.srcObject = null;
      void call?.destroy().catch(() => undefined);
    };
  }, [room]);
  return <div className={stage ? 'live-call-media' : 'folio-flow'}>
    {!stage && !joined && <p role="status">Connecting live video…</p>}
    <video className="pal-video" ref={media} aria-label={label} autoPlay playsInline muted={muted} controls={!stage} />
  </div>;
}
