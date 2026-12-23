import { NativeModules, PermissionsAndroid, Platform } from 'react-native';
import { getAgentConfig } from './agent';

/**
 * Thin JS wrapper over the native Voice module (Android).
 *
 * Voice input records 16 kHz mono WAV natively and uploads it to the agent's
 * `/api/asr` endpoint: Android's system SpeechRecognizer relies on Google's
 * service, which is unavailable on most phones in mainland China. Read-aloud
 * still goes through the system TextToSpeech engine.
 */
export interface VoiceClip {
  path: string;
  durationMs: number;
  bytes: number;
  peak: number;
}

interface VoiceNative {
  isSpeechAvailable(): Promise<boolean>;
  startListening(lang: string): Promise<string>;
  stopListening(): void;
  cancelListening(): void;
  speak(text: string, lang: string): Promise<boolean>;
  stopSpeaking(): void;
  record(maxSeconds: number): Promise<VoiceClip>;
  stopRecording(): void;
  cancelRecording(): void;
}

function getNative(): VoiceNative | null {
  if (Platform.OS !== 'android') return null;
  const mod = (NativeModules as { Voice?: Partial<VoiceNative> }).Voice;
  if (!mod || typeof mod.startListening !== 'function') return null;
  return mod as VoiceNative;
}

export function isVoiceSupported(): boolean {
  return getNative() !== null;
}

/** True when the native module can record audio for server-side transcription. */
export function canRecordVoice(): boolean {
  const mod = getNative();
  return mod !== null && typeof mod.record === 'function';
}

/** Starts recording; resolves when stopRecording() is called or maxSeconds elapses. */
export async function recordVoice(maxSeconds = 20): Promise<VoiceClip> {
  const native = getNative();
  if (!native || typeof native.record !== 'function') throw new Error('voice_unavailable');
  return native.record(maxSeconds);
}

export function stopRecording(): void {
  try {
    getNative()?.stopRecording?.();
  } catch {
    // ignore
  }
}

export function cancelRecording(): void {
  try {
    getNative()?.cancelRecording?.();
  } catch {
    // ignore
  }
}

/**
 * Uploads a recorded WAV clip to the agent and returns the transcript.
 * Pass `signal` to cancel (e.g. screen unmount); 30 s hard timeout otherwise.
 */
export async function transcribeVoice(
  path: string,
  lang: string,
  signal?: AbortSignal,
): Promise<string> {
  const cfg = getAgentConfig();
  if (!cfg) throw new Error('agent_unconfigured');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  const onAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onAbort);
  }

  try {
    const hint = lang.toLowerCase().startsWith('zh') ? 'zh' : 'en';
    const form = new FormData();
    form.append(
      'file',
      {
        uri: path.startsWith('file://') ? path : `file://${path}`,
        name: 'voice.wav',
        type: 'audio/wav',
      } as unknown as Blob,
    );
    const res = await fetch(`${cfg.baseUrl}/api/asr?lang=${hint}`, {
      method: 'POST',
      body: form,
      signal: controller.signal,
    });
    const raw = await res.text();
    let data: { text?: string; detail?: string } = {};
    try {
      data = JSON.parse(raw) as { text?: string; detail?: string };
    } catch {
      // non-JSON error page
    }
    if (!res.ok) throw new Error(data.detail || `asr_http_${res.status}`);
    return (data.text ?? '').trim();
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

export async function requestMicPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  const recordAudio = PermissionsAndroid.PERMISSIONS.RECORD_AUDIO;
  if (!recordAudio) return false;
  try {
    const result = await PermissionsAndroid.request(
      recordAudio,
      {
        title: '麦克风权限',
        message: '用于 AI 教练的语音输入（只在你点麦克风时录音识别）。',
        buttonPositive: '允许',
        buttonNegative: '拒绝',
      },
    );
    return result === PermissionsAndroid.RESULTS.GRANTED;
  } catch {
    return false;
  }
}

export async function canRecognizeSpeech(): Promise<boolean> {
  const native = getNative();
  if (!native) return false;
  try {
    return await native.isSpeechAvailable();
  } catch {
    return false;
  }
}

export async function listenOnce(lang: string): Promise<string> {
  const native = getNative();
  if (!native) throw new Error('voice_unavailable');
  return native.startListening(lang);
}

export function stopListening(): void {
  try {
    getNative()?.stopListening();
  } catch {
    // ignore
  }
}

export function cancelListening(): void {
  try {
    getNative()?.cancelListening();
  } catch {
    // ignore
  }
}

export async function speak(text: string, lang: string): Promise<boolean> {
  const native = getNative();
  if (!native) return false;
  try {
    return await native.speak(text, lang);
  } catch {
    return false;
  }
}

export function stopSpeaking(): void {
  try {
    getNative()?.stopSpeaking();
  } catch {
    // ignore
  }
}

/** Strip markdown decoration so the TTS engine does not read asterisks/hashes. */
export function cleanForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[*#`>_~]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 700);
}
