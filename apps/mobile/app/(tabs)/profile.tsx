import { ageFromBirthDate, formatMeasure, type Language, type UnitSystem } from '@weightmate/shared';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Clipboard from 'expo-clipboard';
import { useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { Alert, AppState, Pressable, Switch, Text, View } from 'react-native';
import { ChevronIcon, LockIcon } from '../../src/components/icons';
import { Banner, Button, Card, Divider, Row, Screen, SectionHeader, Segmented, TextField } from '../../src/components/ui';
import { useI18n } from '../../src/i18n';
import { appVersion, isSupabaseConfigured } from '../../src/lib/env';
import {
  DEFAULT_REMINDERS,
  applyReminders,
  ensurePermission,
  getReminderDiagnostics,
  openAppSettings,
  openExactAlarmSettings,
  reportReminderDiagnostics,
  sendTestReminder,
  type ReminderDiagnostics,
  type ReminderSettings,
} from '../../src/lib/notifications';
import { exportCsv } from '../../src/lib/export';
import {
  getAgentConfig,
  loadAgentAccount,
  loginAgentAccount,
  logoutAgentAccount,
  type AgentAccount,
} from '../../src/lib/agent';
import { activityKey } from '../../src/lib/labels';
import { useApp } from '../../src/state/AppProvider';
import { useDashboard } from '../../src/state/selectors';
import { useTheme } from '../../src/theme';

const REMINDER_KEY = 'wm.reminders.v1';
/** Manual billing: the user pays out of band and an admin flips Premium. */
const WECHAT_ID = 'Z19212715895';

export default function ProfileScreen() {
  const { c, spacing, radius } = useTheme();
  const { t } = useI18n();
  const router = useRouter();
  const app = useApp();
  const d = useDashboard();

  const [name, setName] = useState(app.profile?.displayName ?? '');
  const [nameSaved, setNameSaved] = useState(false);
  const [reminders, setReminders] = useState<ReminderSettings>(DEFAULT_REMINDERS);
  const [reminderError, setReminderError] = useState<string | null>(null);
  const [diag, setDiag] = useState<ReminderDiagnostics | null>(null);
  const [agentAccount, setAgentAccount] = useState<AgentAccount | null>(null);
  const [agentUser, setAgentUser] = useState('');
  const [agentPass, setAgentPass] = useState('');
  const [agentBusy, setAgentBusy] = useState(false);
  const [agentErr, setAgentErr] = useState<string | null>(null);
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const agentConfigured = getAgentConfig() !== null;

  useEffect(() => {
    void loadAgentAccount().then(setAgentAccount);
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const raw = await AsyncStorage.getItem(REMINDER_KEY);
        if (raw) setReminders({ ...DEFAULT_REMINDERS, ...(JSON.parse(raw) as ReminderSettings) });
      } catch {
        // Corrupt cache — fall back to defaults.
      }
    })();
  }, []);

  const reminderCopy = {
    weighTitle: t('profile.weighReminderTitle'),
    weighBody: t('profile.weighReminderBody'),
    logTitle: t('profile.logReminderTitle'),
    logBody: t('profile.logReminderBody'),
    nightlyTitle: t('profile.nightlyReminderTitle'),
    nightlyBody: t('profile.nightlyReminderBody'),
  };

  useEffect(() => {
    void getReminderDiagnostics().then((d) => {
      setDiag(d);
      void reportReminderDiagnostics(true);
    });
  }, [reminders]);

  // Refresh diagnostics when coming back from system settings / a test notification.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void getReminderDiagnostics().then((d) => setDiag(d));
    });
    return () => sub.remove();
  }, []);

  const toggleReminder = async (key: 'weigh' | 'log' | 'nightly', value: boolean) => {
    setReminderError(null);
    if (value) {
      const granted = await ensurePermission();
      if (!granted) {
        setReminderError(t('profile.reminderDenied'));
        return;
      }
    }
    const next = { ...reminders, [key]: value };
    setReminders(next);
    try {
      await AsyncStorage.setItem(REMINDER_KEY, JSON.stringify(next));
      await applyReminders(next, reminderCopy);
    } catch {
      setReminderError('保存提醒设置失败，请再切换一次');
    }
    setDiag(await getReminderDiagnostics());
  };

  const handleAgentLogin = async () => {
    setAgentErr(null);
    setAgentBusy(true);
    try {
      const result = await loginAgentAccount(agentUser, agentPass);
      if (!result.ok) {
        setAgentErr(result.error ?? '登录失败，请检查用户名和密码');
        return;
      }
      setAgentAccount({
        username: result.username ?? agentUser.trim().toLowerCase(),
        password: agentPass,
        displayName: result.displayName,
      });
      setAgentPass('');
      void app.syncNow();
    } finally {
      setAgentBusy(false);
    }
  };

  const handleSyncNow = async () => {
    setSyncMsg(null);
    setSyncBusy(true);
    try {
      const result = await app.syncNow();
      if (result.ok) {
        setSyncMsg(`同步完成：本机 ${result.pushed ?? 0} 条已上传，拉取更新 ${result.pulled ?? 0} 条`);
      } else if (result.skipped) {
        setSyncMsg('请先登录同步账号');
      } else {
        setSyncMsg(result.error ?? '同步失败，请稍后重试');
      }
    } finally {
      setSyncBusy(false);
    }
  };

  const handleAgentLogout = async () => {
    await logoutAgentAccount();
    setAgentAccount(null);
    setAgentUser('');
    setAgentPass('');
    setAgentErr(null);
  };

  const age = ageFromBirthDate(app.profile?.birthDate ?? null);
  const unit = app.profile?.unitSystem ?? 'metric';

  const daysLeft = app.subscription.periodEnd
    ? Math.max(
        0,
        Math.ceil((new Date(app.subscription.periodEnd).getTime() - Date.now()) / 86_400_000),
      )
    : 0;

  const exportData = async () => {
    try {
      await exportCsv(
        {
          weight: app.weight,
          measurement: app.measurement,
          food: app.food,
          exercise: app.exercise,
          water: app.water,
          sleep: app.sleep,
        },
        t('profile.exportData'),
      );
    } catch {
      Alert.alert(t('errors.generic'));
    }
  };

  // Bug 9: every unimplemented entry explains its own reason instead of all of
  // them claiming "subscription not configured".
  return (
    <Screen>
      <View style={{ paddingTop: spacing.md, gap: spacing.xs }}>
        <Row>
          <View
            style={{
              width: 52,
              height: 52,
              borderRadius: 26,
              backgroundColor: c.accentSoft,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text style={{ color: c.accent, fontSize: 20, fontWeight: '700' }}>
              {(app.profile?.displayName ?? 'W').slice(0, 1).toUpperCase()}
            </Text>
          </View>
          <View style={{ flex: 1, marginLeft: spacing.md }}>
            <Text style={{ color: c.text, fontSize: 20, fontWeight: '700' }}>
              {app.profile?.displayName ?? t('profile.title')}
            </Text>
            <Text style={{ color: c.textTertiary, fontSize: 12 }}>
              {isSupabaseConfigured ? t('sub.free') : t('auth.localMode')} · v{appVersion}
            </Text>
          </View>
        </Row>
      </View>

      {!isSupabaseConfigured ? <Banner tone="warning" body={t('auth.localModeHint')} /> : null}

      <SectionHeader title={t('profile.editProfile')} />
      <Card>
        <TextField
          label={t('onboarding.name')}
          value={name}
          onChangeText={(v) => {
            setName(v);
            setNameSaved(false);
          }}
        />
        <Button
          label={nameSaved ? t('record.saved') : t('common.save')}
          variant="secondary"
          onPress={() => {
            void app.saveProfile({ displayName: name.trim() || null }).then(() => setNameSaved(true));
          }}
        />
        <Divider />
        <Row style={{ paddingVertical: 4 }}>
          <Text style={{ color: c.textSecondary, fontSize: 13 }}>{t('onboarding.sex')}</Text>
          <Text style={{ color: c.text, fontSize: 13, fontWeight: '600' }}>
            {app.profile?.sex === 'male'
              ? t('onboarding.sexMale')
              : app.profile?.sex === 'female'
                ? t('onboarding.sexFemale')
                : t('common.notSet')}
          </Text>
        </Row>
        <Row style={{ paddingVertical: 4 }}>
          <Text style={{ color: c.textSecondary, fontSize: 13 }}>{t('onboarding.birthDate')}</Text>
          <Text style={{ color: c.text, fontSize: 13, fontWeight: '600' }}>
            {app.profile?.birthDate ?? t('common.notSet')} {age !== null ? `· ${age}` : ''}
          </Text>
        </Row>
        <Row style={{ paddingVertical: 4 }}>
          <Text style={{ color: c.textSecondary, fontSize: 13 }}>{t('onboarding.height')}</Text>
          <Text style={{ color: c.text, fontSize: 13, fontWeight: '600' }}>
            {app.profile?.heightCm ? formatMeasure(app.profile.heightCm, 'height', unit) : t('common.notSet')}
          </Text>
        </Row>
        <Row style={{ paddingVertical: 4 }}>
          <Text style={{ color: c.textSecondary, fontSize: 13 }}>{t('onboarding.activity')}</Text>
          <Text style={{ color: c.text, fontSize: 13, fontWeight: '600' }}>
            {t(activityKey(app.profile?.activityLevel ?? 'light'))}
          </Text>
        </Row>
      </Card>

      <SectionHeader title={t('profile.goals')} action={t('home.editGoal')} onAction={() => router.push('/goal')} />
      <Card onPress={() => router.push('/goal')}>
        <Row>
          <View>
            <Text style={{ color: c.textSecondary, fontSize: 12 }}>{t('home.targetWeight')}</Text>
            <Text style={{ color: c.text, fontSize: 18, fontWeight: '700' }}>
              {app.goal?.targetWeightKg ? formatMeasure(app.goal.targetWeightKg, 'weight', unit) : t('common.notSet')}
            </Text>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={{ color: c.textSecondary, fontSize: 12 }}>{t('home.goalProgress')}</Text>
            <Text style={{ color: c.accent, fontSize: 18, fontWeight: '700' }}>
              {d.progress.percent === null ? '—' : `${d.progress.percent}%`}
            </Text>
          </View>
        </Row>
      </Card>

      <SectionHeader title={t('profile.units')} />
      <Card>
        <Segmented
          value={unit}
          onChange={(value: UnitSystem) => void app.saveProfile({ unitSystem: value })}
          options={[
            { value: 'metric', label: t('profile.unitsMetric') },
            { value: 'imperial', label: t('profile.unitsImperial') },
          ]}
        />
        <Text style={{ color: c.textSecondary, fontSize: 13, fontWeight: '500', marginTop: spacing.xs }}>
          {t('profile.language')}
        </Text>
        <Segmented
          value={app.language}
          onChange={(value: Language) => void app.saveProfile({ language: value })}
          options={[
            { value: 'zh', label: '简体中文' },
            { value: 'en', label: 'English' },
          ]}
        />
      </Card>

      <SectionHeader title={t('profile.notifications')} />
      <Card>
        <Row>
          <View style={{ flex: 1 }}>
            <Text style={{ color: c.text, fontSize: 14 }}>{t('profile.weighReminder')}</Text>
            <Text style={{ color: c.textTertiary, fontSize: 11, lineHeight: 15 }}>
              {String(reminders.weighHour).padStart(2, '0')}:00
            </Text>
          </View>
          <Switch
            value={reminders.weigh}
            onValueChange={(v) => void toggleReminder('weigh', v)}
            trackColor={{ true: c.accent, false: c.surfaceMuted }}
          />
        </Row>
        <Row>
          <View style={{ flex: 1 }}>
            <Text style={{ color: c.text, fontSize: 14 }}>{t('profile.logReminder')}</Text>
            <Text style={{ color: c.textTertiary, fontSize: 11, lineHeight: 15 }}>
              {String(reminders.logHour).padStart(2, '0')}:00
            </Text>
          </View>
          <Switch
            value={reminders.log}
            onValueChange={(v) => void toggleReminder('log', v)}
            trackColor={{ true: c.accent, false: c.surfaceMuted }}
          />
        </Row>
        <Row>
          <View style={{ flex: 1 }}>
            <Text style={{ color: c.text, fontSize: 14 }}>{t('profile.nightlyReminder')}</Text>
            <Text style={{ color: c.textTertiary, fontSize: 11, lineHeight: 15 }}>21:00</Text>
          </View>
          <Switch
            value={reminders.nightly}
            onValueChange={(v) => void toggleReminder('nightly', v)}
            trackColor={{ true: c.accent, false: c.surfaceMuted }}
          />
        </Row>
        {reminderError ? (
          <Text style={{ color: c.danger, fontSize: 12 }}>{reminderError}</Text>
        ) : (
          <Text style={{ color: c.textTertiary, fontSize: 11, lineHeight: 15 }}>
            {t('profile.reminderHint')}
          </Text>
        )}
        <Pressable
          onPress={() =>
            void (async () => {
              setReminderError(null);
              const granted = await ensurePermission();
              if (!granted) {
                setReminderError(t('profile.reminderDenied'));
                return;
              }
              try {
                await sendTestReminder(t('profile.weighReminderTitle'), t('profile.testReminderBody'));
              } catch {
                setReminderError('测试通知排定失败');
                return;
              }
              Alert.alert(t('profile.testReminder'), t('profile.testSent'));
              setTimeout(() => {
                void getReminderDiagnostics().then((d) => {
                  setDiag(d);
                  void reportReminderDiagnostics(true);
                });
              }, 4200);
            })()
          }
        >
          <Text style={{ color: c.accent, fontSize: 13 }}>{t('profile.testReminder')}</Text>
        </Pressable>
        {diag ? (
          <View style={{ gap: 3, marginTop: 4 }}>
            <Text style={{ color: diag.permission === 'granted' ? c.textTertiary : c.warning, fontSize: 11 }}>
              {`通知权限：${diag.permission === 'granted' ? '已授予' : diag.permission === 'denied' ? '被拒绝' : '未授权（系统设置里打开通知权限）'} · 系统已排定 ${diag.count} 条本地提醒`}
            </Text>
            {reminders.nightly ? (
              <Text style={{ color: diag.nightly ? c.textTertiary : c.warning, fontSize: 11 }}>
                {diag.nightly
                  ? `每晚小结已排定：每天 ${diag.nightly}${diag.nextAt ? `（下次 ${new Date(diag.nextAt).toLocaleString()}）` : ''}`
                  : '每晚小结尚未排定，请把开关关掉再打开一次'}
              </Text>
            ) : null}
            {diag.lastFiredAt ? (
              <Text style={{ color: diag.lastFiredOk ? c.textTertiary : c.warning, fontSize: 11 }}>
                {`最近触发：${new Date(diag.lastFiredAt).toLocaleString()} ${diag.lastFiredOk ? '已发出通知' : '已触发但通知被系统拦截（检查通知总开关/勿扰/通知类别）'}`}
              </Text>
            ) : (
              <Text style={{ color: c.textTertiary, fontSize: 11 }}>最近触发：暂无（点“发送测试通知”可验证整条链路）</Text>
            )}
            {!diag.exactAllowed ? (
              <Pressable onPress={() => void openExactAlarmSettings()}>
                <Text style={{ color: c.warning, fontSize: 11, textDecorationLine: 'underline' }}>
                  {t('profile.exactAlarmHint')}
                </Text>
              </Pressable>
            ) : null}
            <Pressable onPress={() => void openAppSettings()} style={{ marginTop: 2 }}>
              <Text style={{ color: c.accent, fontSize: 11, textDecorationLine: 'underline' }}>
                {t('profile.bgSettingsHint')}
              </Text>
            </Pressable>
          </View>
        ) : null}
      </Card>

      <SectionHeader title="账号与云同步" />
      <Card>
        <Text style={{ color: c.textSecondary, fontSize: 12, lineHeight: 17 }}>
          用与网页端相同的邮箱和密码登录后，手机上的饮食、体重、运动、步数会同步到你的账号，网页端 app.zhinengzhuli.xyz/agent/ 的记录也会拉取回手机；两边看到的是同一份数据。
        </Text>
        {!agentConfigured ? (
          <Text style={{ color: c.warning, fontSize: 12, marginTop: spacing.sm }}>
            未配置智能体服务地址，暂不可同步。
          </Text>
        ) : agentAccount ? (
          <>
            <Row style={{ marginTop: spacing.md }}>
              <View style={{ flex: 1 }}>
                <Text style={{ color: c.textTertiary, fontSize: 11 }}>已登录同步账号</Text>
                <Text style={{ color: c.text, fontSize: 16, fontWeight: '700' }}>
                  {agentAccount.displayName || agentAccount.username}
                </Text>
                <Text style={{ color: c.textTertiary, fontSize: 11 }}>
                  @{agentAccount.username} · 饮食·体重·运动·步数 双向同步
                </Text>
              </View>
              <Button label="退出同步" variant="secondary" full={false} onPress={() => void handleAgentLogout()} />
            </Row>
            <View style={{ marginTop: spacing.md }}>
              <Button
                label={syncBusy ? '同步中…' : '立即同步'}
                variant="secondary"
                loading={syncBusy}
                onPress={() => void handleSyncNow()}
              />
            </View>
            {syncMsg ? (
              <Text style={{ color: c.textSecondary, fontSize: 11.5, marginTop: spacing.xs }}>{syncMsg}</Text>
            ) : null}
            {app.lastSyncAt ? (
              <Text style={{ color: c.textTertiary, fontSize: 11, marginTop: spacing.xs }}>
                上次同步：{new Date(app.lastSyncAt).toLocaleString()}
              </Text>
            ) : null}
          </>
        ) : (
          <>
            <View style={{ marginTop: spacing.sm, gap: spacing.sm }}>
              <TextField
                label="邮箱"
                value={agentUser}
                onChangeText={setAgentUser}
                placeholder="与网页端相同的邮箱，如 name@example.com"
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                maxLength={64}
              />
              <TextField
                label="密码"
                value={agentPass}
                onChangeText={setAgentPass}
                placeholder="至少 6 位"
                secureTextEntry
                autoCapitalize="none"
                maxLength={64}
              />
            </View>
            {agentErr ? (
              <Text style={{ color: c.danger, fontSize: 12, marginTop: spacing.xs }}>{agentErr}</Text>
            ) : null}
            <View style={{ marginTop: spacing.md }}>
              <Button
                label={agentBusy ? '登录中…' : '登录并开启同步'}
                disabled={agentBusy}
                onPress={() => void handleAgentLogin()}
              />
            </View>
            <Text style={{ color: c.textTertiary, fontSize: 11, marginTop: spacing.xs, lineHeight: 15 }}>
              还没有账号？先在网页版 https://app.zhinengzhuli.xyz/agent/ 注册，再回到这里登录。
            </Text>
          </>
        )}
      </Card>

      <SectionHeader title="我的私有资料" action="管理 ›" onAction={() => router.push('/my-files')} />
      <Card onPress={() => router.push('/my-files')}>
        <Row>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ color: c.text, fontSize: 14, fontWeight: '600' }}>体检报告 · 术后康复计划 · 饮食方案</Text>
            <Text style={{ color: c.textTertiary, fontSize: 11.5, lineHeight: 16 }}>
              每位用户独立保存，只有你自己能看到。上传后 AI 教练回答时会引用并注明出自哪份资料；网页端与 App 共用同一份资料库。
            </Text>
          </View>
          <ChevronIcon color={c.textTertiary} />
        </Row>
      </Card>

      <SectionHeader title={t('profile.privacy')} />
      <Card>
        <Row>
          <View style={{ flex: 1 }}>
            <Text style={{ color: c.text, fontSize: 14 }}>{t('privacy.aiSharing')}</Text>
            <Text style={{ color: c.textTertiary, fontSize: 11, lineHeight: 15 }}>
              {t('privacy.aiSharingHint')}
            </Text>
          </View>
          <Switch
            value={app.preferences.aiDataSharing}
            onValueChange={(value) => void app.savePreferences({ aiDataSharing: value })}
            trackColor={{ true: c.accent, false: c.borderStrong }}
          />
        </Row>
        {!app.preferences.aiDataSharing ? (
          <Text style={{ color: c.warning, fontSize: 11, fontWeight: '600' }}>
            {t('privacy.aiSharingOff')}
          </Text>
        ) : null}
        <Divider />
        <Row>
          <View style={{ flex: 1 }}>
            <Text style={{ color: c.text, fontSize: 14 }}>{t('profile.cycleTracking')}</Text>
            <Text style={{ color: c.textTertiary, fontSize: 11 }}>
              {t('safety.disclaimer')}
            </Text>
          </View>
          <Switch
            value={app.profile?.cycleTrackingEnabled ?? false}
            onValueChange={(value) => void app.saveProfile({ cycleTrackingEnabled: value })}
            trackColor={{ true: c.accent, false: c.borderStrong }}
          />
        </Row>
        <Divider />
        <Pressable onPress={() => void exportData()} style={{ paddingVertical: 8 }}>
          <Row>
            <Text style={{ color: c.text, fontSize: 14 }}>{t('profile.exportData')}</Text>
            <ChevronIcon color={c.textTertiary} />
          </Row>
        </Pressable>
        <Divider />
        <Pressable
          onPress={() => Alert.alert(t('profile.devices'), t('profile.devicesHint'))}
          style={{ paddingVertical: 8 }}
        >
          <Row>
            <View>
              <Text style={{ color: c.text, fontSize: 14 }}>{t('profile.devices')}</Text>
              <Text style={{ color: c.textTertiary, fontSize: 11 }}>
                {t('profile.appleHealth')} · {t('profile.healthConnect')}
              </Text>
            </View>
            <LockIcon color={c.textTertiary} />
          </Row>
        </Pressable>
      </Card>

      <SectionHeader title={t('profile.subscription')} />
      <Card>
        <Row>
          <View>
            <Text style={{ color: c.text, fontSize: 16, fontWeight: '700' }}>
              {app.isPremium ? t('premium.title') : t('sub.free')}
            </Text>
            <Text style={{ color: c.textTertiary, fontSize: 12 }}>
              {app.subscription.status === 'none'
                ? t('sub.trial')
                : app.subscription.periodEnd
                  ? `${t('premium.daysLeft', { days: daysLeft })} · ${new Date(
                      app.subscription.periodEnd,
                    ).toLocaleDateString(app.language === 'zh' ? 'zh-CN' : 'en-US')}`
                  : app.subscription.status}
            </Text>
          </View>
          <View
            style={{
              paddingHorizontal: 10,
              paddingVertical: 4,
              borderRadius: radius.pill,
              backgroundColor: app.isPremium ? c.accentSoft : c.surfaceMuted,
            }}
          >
            <Text
              style={{
                color: app.isPremium ? c.accent : c.textSecondary,
                fontSize: 11,
                fontWeight: '600',
              }}
            >
              {app.mode === 'local' ? 'LOCAL' : app.isPremium ? 'PREMIUM' : 'FREE'}
            </Text>
          </View>
        </Row>
        <Button
          label={t('sub.upgrade')}
          onPress={() =>
            Alert.alert(t('premium.upgradeTitle'), t('premium.upgradeBody'), [
              { text: t('common.cancel'), style: 'cancel' },
              {
                text: t('premium.copyWechat'),
                onPress: () => {
                  void Clipboard.setStringAsync(WECHAT_ID);
                  Alert.alert(t('premium.copied'), WECHAT_ID);
                },
              },
            ])
          }
        />
        <Pressable
          onPress={() => void app.refreshSubscription()}
          style={{ alignItems: 'center' }}
        >
          <Text style={{ color: c.textSecondary, fontSize: 13 }}>{t('premium.refresh')}</Text>
        </Pressable>
        <Text style={{ color: c.textTertiary, fontSize: 11 }}>{t('premium.refreshHint')}</Text>
      </Card>

      <SectionHeader title={t('profile.help')} />
      <Card>
        <Pressable onPress={() => router.push('/help')}>
          <Row style={{ paddingVertical: 10 }}>
            <Text style={{ color: c.text, fontSize: 14 }}>{t('profile.help')}</Text>
            <ChevronIcon color={c.textTertiary} />
          </Row>
        </Pressable>
      </Card>

      <SectionHeader title={t('profile.about')} />
      <Card>
        <Row style={{ paddingVertical: 4 }}>
          <Text style={{ color: c.textSecondary, fontSize: 13 }}>{t('profile.appearance')}</Text>
          <Text style={{ color: c.text, fontSize: 13 }}>{t('profile.appearanceSystem')}</Text>
        </Row>
        <Divider />
        <Pressable onPress={() => router.push('/legal')}>
          <Row style={{ paddingVertical: 10 }}>
            <Text style={{ color: c.textSecondary, fontSize: 13 }}>{t('profile.privacyPolicy')}</Text>
            <ChevronIcon color={c.textTertiary} />
          </Row>
        </Pressable>
        <Divider />
        <Pressable onPress={() => router.push('/legal')}>
          <Row style={{ paddingVertical: 10 }}>
            <Text style={{ color: c.textSecondary, fontSize: 13 }}>{t('profile.terms')}</Text>
            <ChevronIcon color={c.textTertiary} />
          </Row>
        </Pressable>
        <Divider />
        <Row style={{ paddingVertical: 10 }}>
          <Text style={{ color: c.textSecondary, fontSize: 13 }}>{t('profile.version')}</Text>
          <Text style={{ color: c.textTertiary, fontSize: 13 }}>{appVersion}</Text>
        </Row>
        <Divider />
        <Button label={t('auth.signOut')} variant="secondary" onPress={() => void app.signOut().then(() => router.replace('/'))} />
        <Button
          label={t('auth.deleteAccount')}
          variant="danger"
          onPress={() =>
            Alert.alert(t('auth.deleteAccount'), t('record.deleteConfirm'), [
              { text: t('common.cancel'), style: 'cancel' },
              {
                text: t('common.delete'),
                style: 'destructive',
                onPress: () => void app.deleteAccount().then(() => router.replace('/')),
              },
            ])
          }
        />
      </Card>

      <View style={{ height: spacing['3xl'] }} />
    </Screen>
  );
}
