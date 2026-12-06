import * as Clipboard from 'expo-clipboard';
import React, { useState } from 'react';
import { Alert, Pressable, ScrollView, Text, View } from 'react-native';
import { Button, Card, Divider, Row, Screen, SectionHeader } from '../src/components/ui';
import { ChevronIcon } from '../src/components/icons';
import { useTheme } from '../src/theme';

/**
 * Answers to the questions support actually gets. Each entry explains the "why",
 * not just the taps — a user who understands the calorie target stops filing
 * tickets about it.
 */

const WECHAT = 'Z19212715895';

const FAQS: { q: string; a: string }[] = [
  {
    q: '怎么开始记录？',
    a: '底部「记录」标签里有六种：体重、饮食、运动、饮水、睡眠、围度。每天记体重和饮食就够了，其他的可选。记完首页会自动算热量缺口和趋势。',
  },
  {
    q: 'AI 拍照识别不准怎么办？',
    a: '拍照后表单会填上估算值，你可以直接改数字再保存。估算是参考，中餐的油量和份量本来就难判断。如果差得多，记完可以在页面底部「最近记录」里删掉重记。',
  },
  {
    q: '每日热量目标是怎么算的？',
    a: '先用 Mifflin-St Jeor 公式算基础代谢，乘以你的活动水平得到每日消耗，再按你的减重速度目标（每周 0.25–1 kg）扣减。想调目标，去「我的 → 目标」改减重速度。',
  },
  {
    q: '数据存在哪里？换手机会丢吗？',
    a: '存在云端，换手机后用同一个邮箱登录就能看到全部记录。你也可以随时「导出我的数据」拿一份 CSV 自己保存。',
  },
  {
    q: '记错了怎么删？',
    a: '每种记录页面底部有「最近记录」列表，每行右侧有「删除」。删掉后图表和平均值会立刻更新。',
  },
  {
    q: '通知不响怎么办？',
    a: '先在「我的 → 提醒」里打开开关，点「发送测试通知」验证。如果 5 秒后没收到，去手机设置 → 应用 → WeightMate → 通知，确认允许通知，并且没有被省电策略限制后台。',
  },
  {
    q: 'Pro 会员怎么开通？',
    a: `在「我的 → 会员订阅 → 升级 Pro」里点「复制微信号」，加 ${WECHAT} 转账。开通后回到会员页点「刷新会员状态」，或重开 App 即可生效。`,
  },
  {
    q: '会员到期后数据会丢吗？',
    a: '不会。到期只是回到免费版功能，所有记录都保留。免费版依然可以记录、看图表、导出数据。',
  },
  {
    q: '怎么注销账号？',
    a: '「我的」页面最底部有「注销账号」。注销会删除账号和你所有的健康记录，不可恢复。如果只是想清空数据重新开始，建议先导出备份。',
  },
  {
    q: '为什么体重每天波动这么大？',
    a: '水分、盐分、排便、女性生理周期都会让体重上下浮动 1–2 kg，这是正常的。看趋势别看单日数字，应用里的移动平均线才是真实变化。',
  },
];

export default function HelpScreen() {
  const { c, spacing } = useTheme();
  const [open, setOpen] = useState<number | null>(0);

  return (
    <Screen>
      <SectionHeader title="常见问题" />
      <Card>
        {FAQS.map((item, index) => {
          const expanded = open === index;
          return (
            <View key={item.q}>
              <Pressable
                onPress={() => setOpen(expanded ? null : index)}
                style={{ paddingVertical: spacing.sm }}
              >
                <Row>
                  <Text style={{ color: c.text, fontSize: 14, fontWeight: '600', flex: 1 }}>
                    {item.q}
                  </Text>
                  <View style={{ transform: [{ rotate: expanded ? '90deg' : '0deg' }] }}>
                    <ChevronIcon color={c.textTertiary} />
                  </View>
                </Row>
              </Pressable>
              {expanded ? (
                <Text
                  style={{
                    color: c.textSecondary,
                    fontSize: 13,
                    lineHeight: 21,
                    paddingBottom: spacing.sm,
                  }}
                >
                  {item.a}
                </Text>
              ) : null}
              {index < FAQS.length - 1 ? <Divider /> : null}
            </View>
          );
        })}
      </Card>

      <SectionHeader title="还有问题" />
      <Card>
        <Text style={{ color: c.textSecondary, fontSize: 13, lineHeight: 21 }}>
          加微信 {WECHAT}，说明你遇到的问题和手机型号，我会尽快回复。
        </Text>
        <Button
          label="复制微信号"
          onPress={() => {
            void Clipboard.setStringAsync(WECHAT);
            Alert.alert('已复制', WECHAT);
          }}
        />
      </Card>

      <ScrollView />
    </Screen>
  );
}
