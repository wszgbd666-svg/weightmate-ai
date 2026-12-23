import { useVideoPlayer, VideoView } from 'expo-video';
import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { Card, Screen, SectionHeader } from '../../src/components/ui';
import { useTheme } from '../../src/theme';

/**
 * Videos live on the marketing host, not inside the APK — the three clips are
 * ~129 MB total and bundling them would triple the download size for a tab most
 * users open rarely.
 */
const VIDEO_BASE = 'https://app.zhinengzhuli.xyz/downloads/videos';

interface Routine {
  id: string;
  name: string;
  subtitle: string;
  duration: string;
  level: string;
  video: string;
  meridians: string;
  benefits: string[];
  tips: string[];
}

const ROUTINES: Routine[] = [
  {
    id: 'baduanjin',
    name: '八段锦',
    subtitle: '国家体育总局标准版 · 带呼吸口令',
    duration: '12 分钟',
    level: '入门',
    meridians: '通调三焦、脾胃、肝肾',
    video: `${VIDEO_BASE}/baduanjin.mp4`,
    benefits: [
      '拉伸全身筋膜，改善久坐后的肩颈僵硬',
      '配合呼吸口令，容易掌握节奏，适合零基础',
      '八式各自对应一个脏腑，可按需单练',
    ],
    tips: [
      '起势先站桩调息 30 秒，再开始动作',
      '「两手托天理三焦」上托时吸气，下落时呼气',
      '「摇头摆尾去心火」幅度以腰不痛为度',
    ],
  },
  {
    id: 'taiji',
    name: '二十四式太极拳',
    subtitle: '完整套路示范',
    duration: '5 分钟',
    level: '入门',
    meridians: '以腰为轴，通任督、调气血',
    video: `${VIDEO_BASE}/taiji.mp4`,
    benefits: [
      '重心转换多，练平衡与下肢力量',
      '动作缓慢连贯，适合血压偏高人群',
      '长期练习对睡眠质量有正向影响',
    ],
    tips: [
      '「野马分鬃」后腿蹬地、力从脊发',
      '「倒卷肱」退步先坐胯，膝盖不过脚尖',
      '全程舌抵上腭，呼吸自然不憋气',
    ],
  },
  {
    id: 'jingang',
    name: '八部金刚功',
    subtitle: '张至顺道长传授 · 节选',
    duration: '约 5 分钟',
    level: '进阶',
    meridians: '强筋骨、通八脉',
    video: `${VIDEO_BASE}/jingang.mp4`,
    benefits: [
      '动作幅度大，对腰背与肩关节活动度要求较高',
      '道家功法，强调「松、静、自然」',
      '适合已有基础、想增加强度的人',
    ],
    tips: [
      '「双手插顶利三焦」上插时脚跟离地',
      '不追求速度，以呼吸顺畅为准',
      '有腰椎问题者，前屈类动作减半幅度',
    ],
  },
];

function RoutineCard({ routine }: { routine: Routine }) {
  const { c, spacing, radius } = useTheme();
  const [playing, setPlaying] = useState(false);
  const player = useVideoPlayer(routine.video, (p) => {
    p.loop = false;
  });

  return (
    <Card style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' }}>
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 18, fontWeight: '600', color: c.text }}>{routine.name}</Text>
          <Text style={{ fontSize: 12, color: c.textTertiary, marginTop: 2 }}>{routine.subtitle}</Text>
        </View>
        <View
          style={{
            paddingHorizontal: 8,
            paddingVertical: 3,
            borderRadius: radius.pill,
            backgroundColor: c.accentSoft,
          }}
        >
          <Text style={{ fontSize: 11, fontWeight: '600', color: c.accent }}>{routine.level}</Text>
        </View>
      </View>

      <Text style={{ fontSize: 12, color: c.textSecondary }}>
        {routine.duration} · {routine.meridians}
      </Text>

      {playing ? (
        <View style={{ borderRadius: radius.lg, overflow: 'hidden', backgroundColor: '#000' }}>
          <VideoView
            player={player}
            style={{ width: '100%', aspectRatio: 16 / 9 }}
            nativeControls
            contentFit="contain"
          />
        </View>
      ) : (
        <Pressable
          onPress={() => {
            setPlaying(true);
            player.play();
          }}
          style={{
            aspectRatio: 16 / 9,
            borderRadius: radius.lg,
            backgroundColor: c.surfaceMuted,
            alignItems: 'center',
            justifyContent: 'center',
            borderWidth: 1,
            borderColor: c.border,
          }}
        >
          <Text style={{ fontSize: 13, fontWeight: '600', color: c.accent }}>▶ 观看示范</Text>
          <Text style={{ fontSize: 11, color: c.textTertiary, marginTop: 4 }}>
            需要联网 · {routine.duration}
          </Text>
        </Pressable>
      )}

      <View style={{ gap: 6, marginTop: 4 }}>
        {routine.benefits.map((b) => (
          <View key={b} style={{ flexDirection: 'row', gap: 6 }}>
            <Text style={{ color: c.accent, fontSize: 13, lineHeight: 20 }}>·</Text>
            <Text style={{ flex: 1, fontSize: 13, lineHeight: 20, color: c.textSecondary }}>{b}</Text>
          </View>
        ))}
      </View>

      <View
        style={{
          marginTop: 6,
          paddingTop: spacing.sm,
          borderTopWidth: 1,
          borderTopColor: c.border,
          gap: 4,
        }}
      >
        <Text style={{ fontSize: 12, fontWeight: '600', color: c.text }}>动作要点</Text>
        {routine.tips.map((t, i) => (
          <Text key={t} style={{ fontSize: 12, lineHeight: 19, color: c.textTertiary }}>
            {i + 1}. {t}
          </Text>
        ))}
      </View>
    </Card>
  );
}

export default function WellnessScreen() {
  const { c, spacing, radius } = useTheme();

  return (
    <Screen>
      <View style={{ marginTop: spacing.md, gap: 4 }}>
        <Text style={{ fontSize: 26, fontWeight: '700', color: c.text }}>养生功法</Text>
        <Text style={{ fontSize: 13, lineHeight: 20, color: c.textSecondary }}>
          饮食和记录管住「入」，功法管住「化」。三条路径各有所长，跟着视频练即可。
        </Text>
      </View>

      <SectionHeader title="功法" />
      {ROUTINES.map((r) => (
        <RoutineCard key={r.id} routine={r} />
      ))}

      <SectionHeader title="先辨体质，再选功法" />
      <Card style={{ gap: spacing.sm }}>
        <Text style={{ fontSize: 13, lineHeight: 21, color: c.textSecondary }}>
          同样一套八段锦，阳虚的人练完发热，阴虚的人练完口干。参考六经辨证的思路：
        </Text>
        {[
          ['怕冷、手脚凉、易感冒', '温热饮食，护腰护足，晨练优于晚练。'],
          ['口干、便秘、易上火', '多水多菜，少辛辣油炸，早睡。不要「排毒」断食。'],
          ['腹胀、便溏、乏力', '规律进食，温热软食，少生冷，饭后散步。'],
          ['腰酸、夜尿多、畏寒', '保护睡眠，避免过度训练，循序渐进加力量。'],
          ['情绪郁结、胁胀、月经不调', '节律性有氧 + 呼吸练习；持续不缓解请就医。'],
        ].map(([title, desc]) => (
          <View key={title} style={{ gap: 2 }}>
            <Text style={{ fontSize: 13, fontWeight: '600', color: c.text }}>{title}</Text>
            <Text style={{ fontSize: 12, lineHeight: 19, color: c.textTertiary }}>{desc}</Text>
          </View>
        ))}
      </Card>

      <View
        style={{
          padding: spacing.md,
          borderRadius: radius.md,
          backgroundColor: c.accentSoft,
          gap: 4,
        }}
      >
        <Text style={{ fontSize: 12, fontWeight: '600', color: c.accent }}>重要提示</Text>
        <Text style={{ fontSize: 12, lineHeight: 19, color: c.textSecondary }}>
          本页为传统养生功法介绍与中医理论参考，不构成医疗建议。有明确疾病、正在服药、孕期或术后恢复期，请先咨询执业医师。练功中出现疼痛、头晕、心慌，立即停止。
        </Text>
      </View>
    </Screen>
  );
}
