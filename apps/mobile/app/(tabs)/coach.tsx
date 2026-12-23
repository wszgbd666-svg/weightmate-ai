import { assessPromptRisk, type ChatMessage, type MealType } from '@weightmate/shared';
import * as ImageManipulator from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Banner, EmptyState, Row } from '../../src/components/ui';
import { useI18n } from '../../src/i18n';
import { askCoach, estimateFoodFromPhoto, type FoodEstimate } from '../../src/lib/ai';
import { aiErrorMessage } from '../../src/lib/errorMessage';
import { buildCoachContext } from '../../src/lib/coachContext';
import { isoFromParts, nowTime, todayIso } from '../../src/lib/datetime';
import { loadMyDocsSummary, loadPrivateDocsForCoach } from '../../src/lib/privateDocs';
import {
  canRecordVoice,
  cancelRecording,
  cleanForSpeech,
  recordVoice,
  requestMicPermission,
  speak,
  stopRecording,
  stopSpeaking,
  transcribeVoice,
} from '../../src/lib/voice';
import { useApp } from '../../src/state/AppProvider';
import { useDashboard } from '../../src/state/selectors';
import { useTheme } from '../../src/theme';

/** Chat bubble plus optional photo / food estimate that only lives on this screen. */
type CoachBubble = ChatMessage & {
  imageUri?: string;
  food?: FoodEstimate;
  recorded?: boolean;
};

function toPlain(list: CoachBubble[]): ChatMessage[] {
  return list.map(({ id, role, content, createdAt, kind }) => ({ id, role, content, createdAt, kind }));
}

export default function CoachScreen() {
  const { c, spacing, radius } = useTheme();
  const { t, language } = useI18n();
  const app = useApp();
  const d = useDashboard();
  const router = useRouter();

  const [messages, setMessages] = useState<CoachBubble[]>([]);
  const [docsCount, setDocsCount] = useState<number | null>(null);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [ttsOn, setTtsOn] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [remaining, setRemaining] = useState<number | null>(null);
  const scrollRef = useRef<ScrollView>(null);
  const aliveRef = useRef(true);
  const voiceAbortRef = useRef<AbortController | null>(null);
  const messagesRef = useRef<CoachBubble[]>([]);
  messagesRef.current = messages;
  const speechLang = language === 'zh' ? 'zh-CN' : 'en-US';

  const suggestions = [t('coach.suggestion1'), t('coach.suggestion2'), t('coach.suggestion3'), t('coach.suggestion4')];

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      cancelRecording();
      voiceAbortRef.current?.abort();
      stopSpeaking();
    };
  }, []);

  // How many private documents are on this account — refreshed when the tab regains focus.
  useFocusEffect(
    useCallback(() => {
      let alive = true;
      void loadMyDocsSummary()
        .then((summary) => {
          if (alive) setDocsCount(summary ? summary.count : null);
        })
        .catch(() => {
          /* offline or signed out — the chip just invites an upload */
        });
      return () => {
        alive = false;
      };
    }, []),
  );

  // Bug 8: restore the transcript so closing the app does not lose the conversation.
  const loadChatHistory = app.loadChatHistory;
  useEffect(() => {
    let alive = true;
    void loadChatHistory()
      .then((history) => {
        if (alive && history.length > 0) setMessages(history);
      })
      .catch(() => {
        // History is a convenience, never a blocker.
      });
    return () => {
      alive = false;
    };
  }, [loadChatHistory]);

  const maybeSpeak = (text: string) => {
    if (!ttsOn) return;
    const clean = cleanForSpeech(text);
    if (clean) void speak(clean, speechLang);
  };

  const toggleTts = () => {
    setTtsOn((prev) => {
      const next = !prev;
      if (!next) stopSpeaking();
      return next;
    });
  };

  // ------------------------------------------------------- delete a message
  const deleteMessage = (id: string) => {
    const current = messagesRef.current;
    const next = current.filter((m) => m.id !== id);
    if (next.length === current.length) return;
    messagesRef.current = next;
    setMessages(next);
    void app.saveChatHistory(toPlain(next));
  };

  const promptDeleteMessage = (message: CoachBubble) => {
    if (busy || photoBusy || listening) return;
    const flat = message.content.replace(/\s+/g, ' ').trim();
    const preview = flat.slice(0, 48);
    Alert.alert(
      t('coach.deleteTitle'),
      `${preview}${flat.length > 48 ? '…' : ''}\n\n${t('coach.deleteConfirm')}`,
      [
        { text: t('common.cancel'), style: 'cancel' },
        { text: t('coach.deleteAction'), style: 'destructive', onPress: () => deleteMessage(message.id) },
      ],
    );
  };

  const send = async (text: string) => {
    const content = text.trim();
    if (!content || busy || photoBusy) return;
    setError(null);
    const userMessage: CoachBubble = {
      id: `u-${Date.now()}`,
      role: 'user',
      content,
      createdAt: new Date().toISOString(),
      kind: 'text',
    };
    const nextMessages = [...messages, userMessage];
    setMessages(nextMessages);
    setInput('');

    // Same gate as the server: answer dangerous requests locally so the user gets
    // an immediate, consistent reply and no quota is spent.
    const risk = assessPromptRisk(content, language);
    if (risk.level === 'block' && risk.message) {
      const refusal: CoachBubble = {
        id: `s-${Date.now()}`,
        role: 'assistant',
        content: t(risk.message),
        createdAt: new Date().toISOString(),
        kind: 'text',
      };
      setMessages((prev) => [...prev, refusal]);
      await app.saveChatHistory(toPlain([...nextMessages, refusal]));
      maybeSpeak(refusal.content);
      return;
    }

    setBusy(true);

    try {
      const context = buildCoachContext({
        profile: app.profile,
        goal: app.goal,
        weight: app.weight,
        food: app.food,
        exercise: app.exercise,
        water: app.water,
        sleep: app.sleep,
        safetyFlags: d.flags,
        aiDataSharing: app.preferences.aiDataSharing,
      });
      // Private documents (体检报告 / 康复计划): attach condensed excerpts so the coach
      // can answer from them. Skipped when the user turned AI data sharing off.
      if (context.dataSharing !== 'disabled') {
        const digest = await loadPrivateDocsForCoach().catch(() => null);
        if (digest) {
          context.privateDocs = digest.docs;
          context.privateDocsNote = digest.note;
        }
      }
      const result = await askCoach({
        messages: nextMessages.map((m) => ({ role: m.role, content: m.content })),
        context,
      });
      const answer: CoachBubble = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        content: result.content,
        createdAt: new Date().toISOString(),
        kind: 'text',
      };
      if (typeof result.remaining === 'number') setRemaining(result.remaining);
      setMessages((prev) => [...prev, answer]);
      // Persist the turn so the next launch can restore it.
      await app.saveChatHistory(toPlain([...nextMessages, answer]));
      maybeSpeak(answer.content);
    } catch (e) {
      setError(aiErrorMessage(t, e));
    } finally {
      setBusy(false);
      requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true }));
    }
  };

  // ------------------------------------------------------------- voice input
  const startVoice = async () => {
    if (listening) {
      // Second tap ends the recording; a tap while uploading is ignored.
      if (!transcribing) stopRecording();
      return;
    }
    if (busy || photoBusy) return;
    setError(null);
    setInput('');

    const granted = await requestMicPermission();
    if (!aliveRef.current) return;
    if (!granted) {
      setError(t('coach.micPermission'));
      return;
    }
    if (!canRecordVoice()) {
      setError(t('coach.voiceUnavailable'));
      return;
    }

    setListening(true);
    setTranscribing(false);
    try {
      // Records up to 20 s natively; resolves when the user taps again or time is up.
      const clip = await recordVoice(20);
      if (!aliveRef.current) return;
      setTranscribing(true);
      const controller = new AbortController();
      voiceAbortRef.current = controller;
      const text = (await transcribeVoice(clip.path, speechLang, controller.signal)).trim();
      voiceAbortRef.current = null;
      if (!aliveRef.current) return;
      setListening(false);
      setTranscribing(false);
      if (text) {
        setInput(text);
        void send(text);
      } else {
        setError(t('coach.voiceEmpty'));
      }
    } catch (e) {
      voiceAbortRef.current = null;
      if (!aliveRef.current) return;
      setListening(false);
      setTranscribing(false);
      const message = e instanceof Error ? e.message : String(e ?? '');
      if (message.includes('E_CANCELLED') || message.includes('AbortError')) return;
      if (message.includes('E_TOO_SHORT')) {
        setError(t('coach.voiceTooShort'));
        return;
      }
      if (message.includes('E_SILENT')) {
        setError(t('coach.voiceEmpty'));
        return;
      }
      if (message.includes('E_PERMISSION')) {
        setError(t('coach.micPermission'));
        return;
      }
      setError(t('coach.voiceFailed'));
    }
  };

  // ---------------------------------------------------------- photo estimate
  const recordEstimate = async (messageId: string, est: FoodEstimate) => {
    try {
      const consumedAt = isoFromParts(todayIso(), nowTime()) ?? new Date().toISOString();
      const hour = new Date().getHours();
      const mealType: MealType = hour < 10 ? 'breakfast' : hour < 15 ? 'lunch' : hour < 21 ? 'dinner' : 'snack';
      await app.addRecord('food', {
        consumedAt,
        mealType,
        name: est.name,
        quantityG: est.quantityG,
        kcal: est.kcal,
        proteinG: est.proteinG,
        carbsG: est.carbsG,
        fatG: est.fatG,
        fiberG: est.fiberG,
        source: 'ai_estimate',
        confidence: est.confidence,
        note: null,
      });
      if (!aliveRef.current) return;
      setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, recorded: true } : m)));
    } catch {
      if (aliveRef.current) setError(t('coach.recordFailed'));
    }
  };

  const takePhoto = async (fromCamera: boolean) => {
    if (busy || photoBusy || listening) return;
    setError(null);
    const permission = fromCamera
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!aliveRef.current) return;
    if (!permission.granted) {
      setError(t('record.needPhotoPermission'));
      return;
    }
    const result = fromCamera
      ? await ImagePicker.launchCameraAsync({ quality: 0.7, allowsEditing: false })
      : await ImagePicker.launchImageLibraryAsync({
          quality: 0.7,
          mediaTypes: ImagePicker.MediaTypeOptions.Images,
        });
    if (!aliveRef.current) return;
    if (result.canceled) return;
    const asset = result.assets[0];
    if (!asset?.uri) return;

    const userMessage: CoachBubble = {
      id: `uph-${Date.now()}`,
      role: 'user',
      content: t('coach.photoUserMsg'),
      createdAt: new Date().toISOString(),
      kind: 'text',
      imageUri: asset.uri,
    };
    const nextMessages = [...messages, userMessage];
    setMessages(nextMessages);
    setPhotoBusy(true);
    requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true }));

    try {
      // Same downscale as the food form: keeps the base64 payload well under the
      // Edge Function body limit while staying clear enough for recognition.
      const shrunk = await ImageManipulator.manipulateAsync(
        asset.uri,
        [{ resize: { width: 1024 } }],
        { compress: 0.7, format: ImageManipulator.SaveFormat.JPEG, base64: true },
      );
      if (!shrunk.base64) throw new Error('image_encode_failed');
      const est = await estimateFoodFromPhoto({
        base64: shrunk.base64,
        mimeType: 'image/jpeg',
        locale: language,
      });
      if (!aliveRef.current) return;
      const answer: CoachBubble = {
        id: `aph-${Date.now()}`,
        role: 'assistant',
        content: t('coach.foodEstimate', {
          name: est.name,
          kcal: est.kcal,
          protein: Math.round(est.proteinG),
          carbs: Math.round(est.carbsG),
          fat: Math.round(est.fatG),
          grams: Math.round(est.quantityG),
          confidence: Math.round(est.confidence * 100),
        }),
        createdAt: new Date().toISOString(),
        kind: 'text',
        food: est,
        recorded: false,
      };
      const withAnswer = [...nextMessages, answer];
      setMessages(withAnswer);
      await app.saveChatHistory(toPlain(withAnswer));
      maybeSpeak(answer.content);
    } catch (e) {
      if (aliveRef.current) setError(aiErrorMessage(t, e));
    } finally {
      if (aliveRef.current) setPhotoBusy(false);
      requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true }));
    }
  };

  const pickPhoto = () => {
    if (busy || photoBusy || listening) return;
    Alert.alert(t('coach.photo'), undefined, [
      { text: t('coach.photoCamera'), onPress: () => void takePhoto(true) },
      { text: t('coach.photoLibrary'), onPress: () => void takePhoto(false) },
      { text: t('common.cancel'), style: 'cancel' },
    ]);
  };

  const toolbarChip = {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: radius.pill,
    borderWidth: 1,
  } as const;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.canvas }} edges={['top']}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 88 : 0}
      >
        <View style={{ paddingHorizontal: spacing.lg, paddingTop: spacing.md, gap: 2 }}>
          <Text style={{ color: c.text, fontSize: 26, fontWeight: '700', letterSpacing: -0.4 }}>
            {t('coach.title')}
          </Text>
          <Text style={{ color: c.textTertiary, fontSize: 12 }}>
            {d.dataDays > 0 ? t('coach.dataUsed', { days: d.dataDays }) : t('empty.ai')}
          </Text>
          <Pressable onPress={() => router.push('/my-files')} hitSlop={6}>
            <Text style={{ color: c.accent, fontSize: 12, fontWeight: '600' }}>
              {docsCount && docsCount > 0 ? t('coach.myDocsCount', { count: docsCount }) : t('coach.myDocs')}
            </Text>
          </Pressable>
          {messages.length > 0 ? (
            <Text style={{ color: c.textTertiary, fontSize: 11 }}>{t('coach.deleteHint')}</Text>
          ) : null}
          {remaining !== null ? (
            <Text style={{ color: c.textTertiary, fontSize: 11 }}>
              {remaining > 90 ? t('coach.remainingUnlimited') : t('coach.remaining', { count: remaining })}
            </Text>
          ) : null}
          {!app.preferences.aiDataSharing ? (
            <Text style={{ color: c.warning, fontSize: 11, fontWeight: '600' }}>
              {t('privacy.aiSharingOff')}
            </Text>
          ) : null}
        </View>

        <ScrollView
          ref={scrollRef}
          contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, flexGrow: 1 }}
          showsVerticalScrollIndicator={false}
        >
          {messages.length === 0 ? (
            <View style={{ gap: spacing.md, paddingTop: spacing.lg }}>
              <EmptyState
                title={d.dataDays >= 2 ? t('coach.title') : t('empty.title')}
                hint={d.dataDays >= 2 ? t('coach.dataUsed', { days: d.dataDays }) : t('empty.ai')}
              />
              <View style={{ gap: spacing.sm }}>
                {suggestions.map((suggestion) => (
                  <Pressable
                    key={suggestion}
                    onPress={() => void send(suggestion)}
                    style={{
                      padding: spacing.md,
                      borderRadius: radius.md,
                      backgroundColor: c.surface,
                      borderWidth: 1,
                      borderColor: c.border,
                    }}
                  >
                    <Text style={{ color: c.text, fontSize: 14 }}>{suggestion}</Text>
                  </Pressable>
                ))}
              </View>
            </View>
          ) : (
            messages.map((message) => {
              const mine = message.role === 'user';
              const est = message.food;
              return (
                <Pressable
                  key={message.id}
                  onLongPress={() => promptDeleteMessage(message)}
                  delayLongPress={420}
                  style={{
                    alignSelf: mine ? 'flex-end' : 'flex-start',
                    maxWidth: '88%',
                    backgroundColor: mine ? c.accent : c.surface,
                    borderRadius: radius.lg,
                    borderWidth: mine ? 0 : 1,
                    borderColor: c.border,
                    padding: spacing.md,
                  }}
                >
                  {message.imageUri ? (
                    <Image
                      source={{ uri: message.imageUri }}
                      style={{ width: 180, height: 180, borderRadius: radius.md, marginBottom: 6 }}
                      resizeMode="cover"
                    />
                  ) : null}
                  <Text
                    style={{
                      color: mine ? c.accentContrast : c.text,
                      fontSize: 14,
                      lineHeight: 21,
                    }}
                  >
                    {message.content}
                  </Text>
                  {est ? (
                    <Pressable
                      onPress={() => void recordEstimate(message.id, est)}
                      disabled={Boolean(message.recorded)}
                      style={{
                        marginTop: 8,
                        alignSelf: 'flex-start',
                        paddingHorizontal: 12,
                        paddingVertical: 7,
                        borderRadius: radius.md,
                        backgroundColor: message.recorded ? c.surfaceMuted : c.accent,
                      }}
                    >
                      <Text
                        style={{
                          color: message.recorded ? c.textTertiary : c.accentContrast,
                          fontSize: 13,
                          fontWeight: '600',
                        }}
                      >
                        {message.recorded ? t('coach.recorded') : t('coach.recordMeal')}
                      </Text>
                    </Pressable>
                  ) : null}
                </Pressable>
              );
            })
          )}

          {busy || photoBusy ? (
            <Row justify="flex-start" style={{ gap: 8 }}>
              <ActivityIndicator color={c.accent} />
              <Text style={{ color: c.textTertiary, fontSize: 12 }}>
                {photoBusy ? t('coach.recognizing') : t('coach.thinking')}
              </Text>
            </Row>
          ) : null}

          {error ? <Banner tone="warning" body={error} /> : null}

          <Text style={{ color: c.textTertiary, fontSize: 11, lineHeight: 16, marginTop: 'auto' }}>
            {t('coach.disclaimer')}
          </Text>
        </ScrollView>

        <View style={{ borderTopWidth: 1, borderTopColor: c.border, backgroundColor: c.surface }}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              paddingHorizontal: spacing.lg,
              paddingTop: spacing.sm,
            }}
          >
            <Pressable
              onPress={() => void startVoice()}
              disabled={busy || photoBusy}
              style={{
                ...toolbarChip,
                borderColor: listening ? c.danger : c.border,
                backgroundColor: listening ? c.accentSoft : c.surfaceMuted,
                opacity: busy || photoBusy ? 0.5 : 1,
              }}
            >
              <Text
                style={{
                  color: listening ? c.danger : c.textSecondary,
                  fontSize: 12.5,
                  fontWeight: '600',
                }}
              >
                {listening ? (transcribing ? t('coach.transcribing') : t('coach.listening')) : t('coach.voice')}
              </Text>
            </Pressable>
            <Pressable
              onPress={pickPhoto}
              disabled={busy || photoBusy || listening}
              style={{
                ...toolbarChip,
                borderColor: c.border,
                backgroundColor: c.surfaceMuted,
                opacity: busy || photoBusy || listening ? 0.5 : 1,
              }}
            >
              <Text style={{ color: c.textSecondary, fontSize: 12.5, fontWeight: '600' }}>
                {photoBusy ? t('coach.recognizing') : t('coach.photo')}
              </Text>
            </Pressable>
            <View style={{ flex: 1 }} />
            <Pressable
              onPress={toggleTts}
              style={{
                ...toolbarChip,
                borderColor: ttsOn ? c.accent : c.border,
                backgroundColor: ttsOn ? c.accentSoft : c.surfaceMuted,
              }}
            >
              <Text
                style={{
                  color: ttsOn ? c.accent : c.textSecondary,
                  fontSize: 12.5,
                  fontWeight: '600',
                }}
              >
                {ttsOn ? t('coach.ttsOn') : t('coach.ttsOff')}
              </Text>
            </Pressable>
          </View>

          <View
            style={{
              flexDirection: 'row',
              alignItems: 'flex-end',
              gap: spacing.sm,
              padding: spacing.md,
              paddingHorizontal: spacing.lg,
              backgroundColor: c.surface,
            }}
          >
            <TextInput
              value={input}
              onChangeText={setInput}
              placeholder={t('coach.placeholder')}
              placeholderTextColor={c.textTertiary}
              multiline
              style={{
                flex: 1,
                maxHeight: 110,
                color: c.text,
                fontSize: 15,
                paddingHorizontal: spacing.md,
                paddingVertical: spacing.sm + 2,
                backgroundColor: c.surfaceMuted,
                borderRadius: radius.lg,
              }}
            />
            <Pressable
              onPress={() => void send(input)}
              disabled={busy || photoBusy || input.trim().length === 0}
              style={{
                paddingHorizontal: spacing.lg,
                paddingVertical: spacing.md,
                borderRadius: radius.lg,
                backgroundColor: input.trim() && !busy && !photoBusy ? c.accent : c.surfaceMuted,
              }}
            >
              <Text
                style={{
                  color: input.trim() && !busy && !photoBusy ? c.accentContrast : c.textTertiary,
                  fontSize: 14,
                  fontWeight: '600',
                }}
              >
                {t('coach.send')}
              </Text>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
