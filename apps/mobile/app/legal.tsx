import React, { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { Screen, SectionHeader, Segmented } from '../src/components/ui';
import { useTheme } from '../src/theme';

/**
 * Legal text lives in code rather than the i18n dictionary: it is long-form,
 * reviewed as a block, and must match what the app actually does. Keeping it
 * beside the screens makes drift obvious during review.
 */

type Doc = 'privacy' | 'terms';

const UPDATED = '2026-12-06';
const CONTACT = 'Z19212715895';

const PRIVACY = [
  {
    h: '我们收集什么',
    p: [
      '账号信息：邮箱地址，以及你设置的昵称、性别、出生日期、身高、活动水平。这些用于计算你的热量目标。',
      '健康记录：你主动记录的体重、围度、饮食、运动、饮水、睡眠。不记录时不产生数据。',
      'AI 对话：你与 AI 教练的对话内容，用于在会话中保持上下文。',
    ],
  },
  {
    h: '数据存在哪里',
    p: [
      '数据存储在我们使用的云数据库（Supabase，服务器位于亚太区域）。传输过程使用 TLS 加密。',
      '你的账号只能读写自己的数据，数据库层面做了行级权限隔离，其他用户无法访问你的记录。',
    ],
  },
  {
    h: 'AI 功能会发送什么',
    p: [
      '当你使用 AI 分析、AI 对话或拍照识别时，相关数据会发送给模型服务商（阿里云百炼）处理：',
      '· AI 对话：你的问题，以及你同意共享的身体数据摘要（体重、目标、当日营养）。',
      '· 拍照识别：仅发送你选择的那张食物照片。',
      '· 每日分析：当日营养与体重摘要。',
      '我们不会把你的姓名、邮箱或账号 ID 发送给模型服务商。你可以随时在「我的 → 隐私」里关闭 AI 数据共享。',
    ],
  },
  {
    h: '我们不做什么',
    p: [
      '不出售、不出租你的数据。',
      '不将你的健康数据用于广告投放。',
      '不把数据用于训练第三方模型。',
      '不向任何第三方披露，法律强制要求除外。',
    ],
  },
  {
    h: '你的权利',
    p: [
      '导出：随时在「我的 → 导出我的数据」导出全部记录（CSV）。',
      '删除：在「我的 → 注销账号」删除账号，关联的记录会一并删除，不可恢复。',
      '关闭 AI：在「我的 → 隐私」关闭 AI 数据共享后，AI 功能将不再发送你的数据。',
    ],
  },
  {
    h: '联系我们',
    p: [`对隐私有疑问，可以加微信 ${CONTACT}。`],
  },
];

const TERMS = [
  {
    h: '服务性质',
    p: [
      'WeightMate AI 是一款健康记录与管理工具，帮助你记录体重、饮食和运动，并给出参考性的分析。',
      '它不是医疗器械，不提供疾病诊断、治疗建议或用药指导。任何健康决策请咨询医生或注册营养师。',
    ],
  },
  {
    h: '数据准确性',
    p: [
      'AI 估算的热量、营养和食物分量都是参考值，存在误差。请把它当作起点，按实际情况调整。',
      '基础代谢、热量目标基于公开公式计算，个体差异会导致偏差。',
      '你对自己录入的数据准确性负责。',
    ],
  },
  {
    h: '账号',
    p: [
      '你需要一个有效邮箱来注册。请妥善保管邮箱和验证码。',
      '账号仅限本人使用。你可以随时注销，注销后数据不可恢复。',
    ],
  },
  {
    h: '会员服务',
    p: [
      'Pro 会员为付费功能，价格以应用内展示为准（当前为 ¥19/月 或 ¥168/年）。',
      '当前采用人工开通：付款后由客服在后台开通，通常 24 小时内生效。',
      '会员到期后自动转为免费版，已记录的数据不会丢失，也不会被删除。',
      '如需退款，请在开通后 7 天内联系客服，未使用超过 3 天的情况下可全额退款。',
    ],
  },
  {
    h: '服务变更与终止',
    p: [
      '我们可能调整功能或价格，重大变更会提前在应用内通知。',
      '如果你违反本协议（如滥用 AI 接口、攻击服务），我们可以暂停或终止你的账号。',
    ],
  },
  {
    h: '免责',
    p: [
      '因网络、设备、第三方服务（云数据库、模型服务商）故障导致的服务中断，我们不承担赔偿责任，但会尽力恢复。',
      '你依据应用内数据或建议做出的健康决策，风险由你自行承担。',
    ],
  },
];

export default function LegalScreen() {
  const { c, spacing } = useTheme();
  const [doc, setDoc] = useState<Doc>('privacy');

  const sections = doc === 'privacy' ? PRIVACY : TERMS;

  return (
    <Screen>
      <Segmented
        value={doc}
        onChange={(v: Doc) => setDoc(v)}
        options={[
          { value: 'privacy', label: '隐私政策' },
          { value: 'terms', label: '用户协议' },
        ]}
      />

      <Text style={{ color: c.textTertiary, fontSize: 11, marginTop: spacing.sm }}>
        最后更新：{UPDATED}
      </Text>

      <ScrollView contentContainerStyle={{ paddingBottom: spacing['2xl'] }}>
        {sections.map((section) => (
          <View key={section.h} style={{ marginTop: spacing.lg }}>
            <SectionHeader title={section.h} />
            {section.p.map((line, i) => (
              <Text
                key={i}
                style={{
                  color: c.textSecondary,
                  fontSize: 13,
                  lineHeight: 21,
                  marginBottom: 6,
                }}
              >
                {line}
              </Text>
            ))}
          </View>
        ))}
      </ScrollView>
    </Screen>
  );
}
