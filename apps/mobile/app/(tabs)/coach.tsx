import { assessPromptRisk, type ChatMessage } from '@weightmate/shared';
import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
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
import { AIError, askCoach } from '../../src/lib/ai';
import { buildCoachContext } from '../../src/lib/coachContext';
import { useApp } from '../../src/state/AppProvider';
import { useDashboard } from '../../src/state/selectors';
import { useTheme } from '../../src/theme';

export default function CoachScreen() {
  const { c, spacing, radius } = useTheme();
  const { t, language } = useI18n();
  const app = useApp();
  const d = useDashboard();

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [remaining, setRemaining] = useState<number | null>(null);
  const scrollRef = useRef<ScrollView>(null);

  const suggestions = [t('coach.suggestion1'), t('coach.suggestion2'), t('coach.suggestion3'), t('coach.suggestion4')];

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

  const send = async (text: string) => {
    const content = text.trim();
    if (!content || busy) return;
    setError(null);
    const userMessage: ChatMessage = {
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
      const refusal: ChatMessage = {
        id: `s-${Date.now()}`,
        role: 'assistant',
        content: t(risk.message),
        createdAt: new Date().toISOString(),
        kind: 'text',
      };
      setMessages((prev) => [...prev, refusal]);
      await app.saveChatHistory([...nextMessages, refusal]);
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
      const result = await askCoach({
        messages: nextMessages.map((m) => ({ role: m.role, content: m.content })),
        context,
      });
      const answer: ChatMessage = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        content: result.content,
        createdAt: new Date().toISOString(),
        kind: 'text',
      };
      if (typeof result.remaining === 'number') setRemaining(result.remaining);
      setMessages((prev) => [...prev, answer]);
      // Persist the turn so the next launch can restore it.
      await app.saveChatHistory([...nextMessages, answer]);
    } catch (e) {
      const message =
        e instanceof AIError && e.code === 'not_configured'
          ? t('coach.notConfigured')
          : e instanceof AIError && e.code === 'quota'
            ? t('coach.limitReached')
            : t('errors.generic');
      setError(message);
    } finally {
      setBusy(false);
      requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true }));
    }
  };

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
              return (
                <View
                  key={message.id}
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
                  <Text
                    style={{
                      color: mine ? c.accentContrast : c.text,
                      fontSize: 14,
                      lineHeight: 21,
                    }}
                  >
                    {message.content}
                  </Text>
                </View>
              );
            })
          )}

          {busy ? (
            <Row justify="flex-start" style={{ gap: 8 }}>
              <ActivityIndicator color={c.accent} />
              <Text style={{ color: c.textTertiary, fontSize: 12 }}>{t('coach.thinking')}</Text>
            </Row>
          ) : null}

          {error ? <Banner tone="warning" body={error} /> : null}

          <Text style={{ color: c.textTertiary, fontSize: 11, lineHeight: 16, marginTop: 'auto' }}>
            {t('coach.disclaimer')}
          </Text>
        </ScrollView>

        <View
          style={{
            flexDirection: 'row',
            alignItems: 'flex-end',
            gap: spacing.sm,
            padding: spacing.md,
            paddingHorizontal: spacing.lg,
            borderTopWidth: 1,
            borderTopColor: c.border,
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
            disabled={busy || input.trim().length === 0}
            style={{
              paddingHorizontal: spacing.lg,
              paddingVertical: spacing.md,
              borderRadius: radius.lg,
              backgroundColor: input.trim() ? c.accent : c.surfaceMuted,
            }}
          >
            <Text style={{ color: input.trim() ? c.accentContrast : c.textTertiary, fontSize: 14, fontWeight: '600' }}>
              {t('coach.send')}
            </Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
