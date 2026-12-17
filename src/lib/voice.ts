import { NativeModules, PermissionsAndroid, Platform } from 'react-native';

/**
 * Thin JS wrapper over the native Voice module (Android SpeechRecognizer +
 * TextToSpeech). Every method is best-effort: callers show a friendly message if
 * speech is unavailable on the device instead of failing the coach screen.
 */
interface VoiceNative {
  isSpeechAvailable(): Promise<boolean>;
  startListening(lang: string): Promise<string>;
  stopListening(): void;
  cancelListening(): void;
  speak(text: string, lang: string): Promise<boolean>;
  stopSpeaking(): void;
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
