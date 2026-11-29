// 16kHz mono Web Audio API capture with WebRTC noise suppression, echo cancellation, and VAD

function encodeWav16kMono(samples, sampleRate = 16000) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);

  const writeString = (offset, str) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, "data");
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i += 1) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: "audio/wav" });
}

function downsampleBuffer(float32Buffer, inputSampleRate, targetSampleRate = 16000) {
  if (inputSampleRate === targetSampleRate) {
    return float32Buffer;
  }
  const ratio = inputSampleRate / targetSampleRate;
  const newLength = Math.round(float32Buffer.length / ratio);
  const result = new Float32Array(newLength);
  let offsetResult = 0;
  let offsetBuffer = 0;

  while (offsetResult < result.length) {
    const nextOffsetBuffer = Math.round((offsetResult + 1) * ratio);
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer && i < float32Buffer.length; i += 1) {
      accum += float32Buffer[i];
      count += 1;
    }
    result[offsetResult] = count > 0 ? accum / count : 0;
    offsetResult += 1;
    offsetBuffer = nextOffsetBuffer;
  }

  return result;
}

function formatMicError(err) {
  if (!err) return "Microphone unavailable.";
  const name = err.name || "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return "Microphone permission denied in browser — click the lock/site-settings icon in the address bar to allow Mic, or type below.";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return "No microphone device detected on this machine — connect a mic or type below.";
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return "Microphone is busy in another app — close other audio apps and retry.";
  }
  return err.message || "Microphone unavailable — use text input below.";
}

export class VoiceRecorderSession {
  constructor({ onSpeechChunk, onRmsLevel } = {}) {
    this.onSpeechChunk = onSpeechChunk;
    this.onRmsLevel = onRmsLevel;
    this.mediaStream = null;
    this.audioContext = null;
    this.processor = null;
    this.source = null;
    this.silenceGain = null;
    this.chunks = [];
    this.isRecording = false;
    this.isStarting = false;
    this.vadMode = false;
    this.speaking = false;
    this.silenceMs = 0;
  }

  async _openStream() {
    if (typeof window === "undefined") {
      throw new Error("Microphone capture only runs in the browser.");
    }
    if (!navigator?.mediaDevices?.getUserMedia) {
      throw new Error(
        "Microphone API requires http://localhost:3000 or HTTPS (current origin is not a secure context)."
      );
    }
    try {
      return await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          noiseSuppression: true,
          echoCancellation: true,
          autoGainControl: true,
        },
        video: false,
      });
    } catch (err) {
      if (err?.name === "OverconstrainedError" || err?.name === "TypeError") {
        return await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      }
      throw err;
    }
  }

  async start({ vadMode = false } = {}) {
    if (this.isRecording || this.isStarting) return;
    this.isStarting = true;
    this.vadMode = vadMode;
    this.chunks = [];
    this.speaking = false;
    this.silenceMs = 0;

    try {
      this.mediaStream = await this._openStream();

      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) {
        throw new Error("Web Audio API is not supported in this browser.");
      }

      // Use native hardware sampleRate to avoid NotSupportedError, then downsample to 16kHz
      this.audioContext = new AudioCtx();
      if (this.audioContext.state === "suspended") {
        await this.audioContext.resume();
      }
      const actualRate = this.audioContext.sampleRate;

      this.source = this.audioContext.createMediaStreamSource(this.mediaStream);
      this.processor = this.audioContext.createScriptProcessor(4096, 1, 1);
      this.silenceGain = this.audioContext.createGain();
      this.silenceGain.gain.value = 0;

      this.processor.onaudioprocess = (event) => {
        if (!this.isRecording) return;
        const input = event.inputBuffer.getChannelData(0);
        const mono16k = downsampleBuffer(input, actualRate, 16000);

        let sumSq = 0;
        for (let i = 0; i < mono16k.length; i += 1) {
          sumSq += mono16k[i] * mono16k[i];
        }
        const rms = Math.sqrt(sumSq / Math.max(1, mono16k.length));
        if (this.onRmsLevel) {
          this.onRmsLevel(rms);
        }

        if (this.vadMode) {
          const frameMs = (mono16k.length / 16000) * 1000;
          if (rms > 0.018) {
            this.speaking = true;
            this.silenceMs = 0;
            this.chunks.push(new Float32Array(mono16k));
          } else if (this.speaking) {
            this.chunks.push(new Float32Array(mono16k));
            this.silenceMs += frameMs;
            if (this.silenceMs >= 850) {
              const blob = this._flushWav();
              this.speaking = false;
              this.silenceMs = 0;
              if (blob && this.onSpeechChunk) {
                this.onSpeechChunk(blob);
              }
            }
          }
        } else {
          this.chunks.push(new Float32Array(mono16k));
        }
      };

      this.source.connect(this.processor);
      this.processor.connect(this.silenceGain);
      this.silenceGain.connect(this.audioContext.destination);
      this.isRecording = true;
    } catch (err) {
      this._cleanupResources();
      throw new Error(formatMicError(err));
    } finally {
      this.isStarting = false;
    }
  }

  _flushWav() {
    const totalLen = this.chunks.reduce((acc, arr) => acc + arr.length, 0);
    if (totalLen === 0) {
      this.chunks = [];
      return null;
    }
    const merged = new Float32Array(totalLen);
    let offset = 0;
    for (const arr of this.chunks) {
      merged.set(arr, offset);
      offset += arr.length;
    }
    this.chunks = [];
    return encodeWav16kMono(merged, 16000);
  }

  _cleanupResources() {
    try {
      if (this.processor) this.processor.disconnect();
      if (this.silenceGain) this.silenceGain.disconnect();
      if (this.source) this.source.disconnect();
      if (this.audioContext && this.audioContext.state !== "closed") {
        this.audioContext.close();
      }
      if (this.mediaStream) {
        this.mediaStream.getTracks().forEach((t) => t.stop());
      }
    } catch (_) {
      // Ignore cleanup errors
    }

    this.processor = null;
    this.silenceGain = null;
    this.source = null;
    this.audioContext = null;
    this.mediaStream = null;
  }

  stop() {
    if (!this.isRecording) return null;
    this.isRecording = false;
    const wavBlob = this._flushWav();
    this._cleanupResources();
    if (this.onRmsLevel) {
      this.onRmsLevel(0);
    }
    return wavBlob;
  }
}

const SPEECH_LANG_MAP = {
  en: "en-US",
  hi: "hi-IN",
  mr: "mr-IN",
  ta: "ta-IN",
  es: "es-ES",
};

export function startBrowserSpeech({ lang = "en", onResult, onError, onEnd } = {}) {
  if (typeof window === "undefined") {
    if (onError) onError("Browser speech only runs on the client.");
    return null;
  }

  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) {
    if (onError) {
      onError(
        "STT key not set in .env and browser speech is unavailable here — please type your message."
      );
    }
    return null;
  }

  const recognition = new SpeechRec();
  recognition.lang = SPEECH_LANG_MAP[lang] || "en-US";
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;
  recognition.continuous = false;

  let handled = false;
  recognition.onresult = (event) => {
    handled = true;
    const transcript = event?.results?.[0]?.[0]?.transcript?.trim() || "";
    if (transcript && onResult) {
      onResult(transcript);
    } else if (onError) {
      onError("Could not hear anything — please try again.");
    }
  };

  recognition.onerror = (event) => {
    handled = true;
    const code = event?.error || "unknown";
    if (code === "not-allowed" || code === "service-not-allowed") {
      if (onError) {
        onError(
          "Microphone permission denied in browser — allow Mic in site settings or type below."
        );
      }
    } else if (code === "no-speech") {
      if (onError) onError("No speech detected — tap Speak and try again.");
    } else if (onError) {
      onError(`Voice capture error (${code}) — you can type your message below.`);
    }
  };

  recognition.onend = () => {
    if (!handled && onEnd) onEnd();
    else if (onEnd) onEnd();
  };

  recognition.start();
  return recognition;
}
