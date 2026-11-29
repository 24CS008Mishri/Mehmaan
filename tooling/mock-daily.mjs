// This module is bundled only by the separate browser-test build.
const mockDaily = {
  createCallObject() {
    const events = new Map();
    const emit = (event, data) => events.get(event)?.(data);
    let stream;
    let disposed = false;
    const receive = (event) => emit('app-message', { data: event.detail });
    window.addEventListener('mock-tavus-event', receive);
    return {
      on(event, callback) { events.set(event, callback); return this; },
      async join({ url }) {
        const canvas = document.createElement('canvas');
        canvas.width = 1280;
        canvas.height = 720;
        const mock = new Image();
        mock.src = '/mock-face/' + new URL(url).pathname.split('/').at(-1);
        await mock.decode();
        if (disposed) return;
        canvas.getContext('2d').drawImage(mock, 0, 0, canvas.width, canvas.height);
        stream = canvas.captureStream(5);
        return { local: { joined: true } };
      },
      participants() {
        if (!stream) return {};
        return { avatar: { local: false, tracks: { audio: {}, video: { persistentTrack: stream.getVideoTracks()[0] } } } };
      },
      async destroy() {
        disposed = true;
        window.removeEventListener('mock-tavus-event', receive);
        for (const track of stream?.getTracks() ?? []) track.stop();
      },
    };
  },
};
export default mockDaily;
