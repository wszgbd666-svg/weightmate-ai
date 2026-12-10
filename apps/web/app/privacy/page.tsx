import type { Metadata } from 'next';
import { LegalLayout, LegalSection } from '@/components/LegalLayout';

export const metadata: Metadata = {
  title: '隐私政策',
  description: 'WeightMate AI 隐私政策：我们收集哪些数据、如何使用、以及你如何导出或删除它们。',
};

export default function PrivacyPage() {
  return (
    <LegalLayout title="隐私政策" updated="2026 年 12 月 10 日">
      <LegalSection title="我们收集什么">
        <p>账号信息：邮箱地址，以及你设置的昵称、性别、出生日期、身高、活动水平。这些用于计算你的热量目标。</p>
        <p>健康记录：你主动记录的体重、围度、饮食、运动、饮水、睡眠。不记录时不产生数据。</p>
        <p>AI 对话：你与 AI 教练的对话内容，用于在会话中保持上下文。</p>
      </LegalSection>

      <LegalSection title="数据存在哪里">
        <p>数据存储在我们使用的云数据库（Supabase，服务器位于亚太区域）。传输过程使用 TLS 加密。</p>
        <p>你的账号只能读写自己的数据，数据库层面做了行级权限隔离，其他用户无法访问你的记录。</p>
      </LegalSection>

      <LegalSection title="AI 功能会发送什么">
        <p>当你使用 AI 分析、AI 对话或拍照识别时，相关数据会发送给模型服务商处理：</p>
        <ul className="list-disc space-y-1.5 pl-5">
          <li>AI 对话：你的问题，以及你同意共享的身体数据摘要（体重、目标、当日营养）。</li>
          <li>拍照识别：仅发送你选择的那张食物照片。</li>
          <li>每日分析：当日营养与体重摘要。</li>
        </ul>
        <p>我们不会把你的姓名、邮箱或账号 ID 发送给模型服务商。你可以随时在「我的 → 隐私」里关闭 AI 数据共享。</p>
      </LegalSection>

      <LegalSection title="我们不做什么">
        <p>不出售、不出租你的数据。</p>
        <p>不将你的健康数据用于广告投放。</p>
        <p>不把数据用于训练第三方模型。</p>
        <p>不向任何第三方披露，法律强制要求除外。</p>
      </LegalSection>

      <LegalSection title="你的权利">
        <p>导出：随时在「我的 → 导出我的数据」导出全部记录（CSV）。</p>
        <p>删除：在「我的 → 注销账号」删除账号，关联的记录会一并删除，不可恢复。</p>
        <p>关闭 AI：在「我的 → 隐私」关闭 AI 数据共享后，AI 功能将不再发送你的数据。</p>
      </LegalSection>

      <LegalSection title="联系我们">
        <p>
          对隐私有疑问，可以发送邮件至 support@weightmate.ai，或加微信 Z19212715895。
        </p>
      </LegalSection>
    </LegalLayout>
  );
}
