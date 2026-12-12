import { DEFAULT_RECORD_SECONDS, normalizeRecordSeconds, recordingCrop } from './lib.js';

let recorder;

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (sender.tab) return false;
  if (msg.type === 'record-tab') {
    record(msg).then(reply, (err) => reply({ error: err.message }));
    return true;
  }
  if (msg.type === 'stop-recording') {
    if (recorder?.state === 'recording') recorder.stop();
    reply({ ok: true });
  }
  return false;
});

async function record({ streamId, viewport, rect, dpr, seconds }) {
  const duration = normalizeRecordSeconds(seconds) ?? DEFAULT_RECORD_SECONDS;
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { mandatory: {
      chromeMediaSource: 'tab', chromeMediaSourceId: streamId, maxFrameRate: 30,
      maxWidth: Math.round(viewport.width * dpr), maxHeight: Math.round(viewport.height * dpr),
    } },
  });
  const video = document.createElement('video');
  let output, drawTimer, stopTimer;
  try {
    video.srcObject = stream;
    video.muted = true;
    await video.play();
    const frameCrop = () => recordingCrop(rect, viewport, { width: video.videoWidth, height: video.videoHeight });
    const crop = frameCrop();
    if (!crop) throw new Error('Select an area inside the page.');
    const canvas = document.createElement('canvas');
    canvas.width = crop.outputWidth;
    canvas.height = crop.outputHeight;
    const ctx = canvas.getContext('2d', { alpha: false });
    // The tab stream can change resolution while the encoded frame stays fixed.
    const draw = () => {
      const source = frameCrop();
      if (source) ctx.drawImage(video, source.x, source.y, source.width, source.height, 0, 0, canvas.width, canvas.height);
    };
    draw();
    output = canvas.captureStream(30);
    recorder = new MediaRecorder(output, { mimeType: 'video/webm;codecs=vp8', videoBitsPerSecond: 4_000_000 });
    const chunks = [];
    await new Promise((resolve, reject) => {
      recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      recorder.onstop = () => {
        clearInterval(drawTimer);
        clearTimeout(stopTimer);
        resolve();
      };
      recorder.onerror = (event) => reject(event.error);
      stream.getVideoTracks()[0].onended = () => reject(new Error('Tab capture ended. Try recording again.'));
      recorder.start();
      drawTimer = setInterval(draw, 1000 / 30);
      stopTimer = setTimeout(() => { if (recorder.state === 'recording') recorder.stop(); }, duration * 1000);
      chrome.runtime.sendMessage({ type: 'recording-started', seconds: duration });
    });
    const clip = new Blob(chunks, { type: 'video/webm' });
    if (!clip.size) throw new Error('Empty recording. Try a longer clip.');
    if (clip.size > 40 * 1024 * 1024) throw new Error('Recording too large. Try a smaller area.');
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve({ image: reader.result });
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(clip);
    });
  } finally {
    clearInterval(drawTimer);
    clearTimeout(stopTimer);
    for (const track of [...stream.getTracks(), ...(output?.getTracks() || [])]) track.stop();
    video.srcObject = null;
  }
}
