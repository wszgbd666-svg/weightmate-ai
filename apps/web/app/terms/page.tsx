import type { Metadata } from 'next';
import { LegalLayout, LegalSection } from '@/components/LegalLayout';

export const metadata: Metadata = {
  title: '用户协议',
  description: 'WeightMate AI 用户协议：服务性质、数据准确性、会员条款与免责声明。',
};

export default function TermsPage() {
  return (
    <LegalLayout title="用户协议" updated="2026 年 12 月 10 日">
      <LegalSection title="服务性质">
        <p>WeightMate AI 是一款健康记录与管理工具，帮助你记录体重、饮食和运动，并给出参考性的分析。</p>
        <p>它不是医疗器械，不提供疾病诊断、治疗建议或用药指导。任何健康决策请咨询医生或注册营养师。</p>
      </LegalSection>

      <LegalSection title="数据准确性">
        <p>AI 估算的热量、营养和食物分量都是参考值，存在误差。请把它当作起点，按实际情况调整。</p>
        <p>基础代谢、热量目标基于公开公式计算，个体差异会导致偏差。</p>
        <p>你对自己录入的数据准确性负责。</p>
      </LegalSection>

      <LegalSection title="账号">
        <p>你需要一个有效邮箱来注册。请妥善保管邮箱和验证码。</p>
        <p>账号仅限本人使用。你可以随时注销，注销后数据不可恢复。</p>
      </LegalSection>

      <LegalSection title="会员服务">
        <p>Pro 会员为付费功能，价格以应用内展示为准（当前为 ¥19/月 或 ¥168/年）。</p>
        <p>当前采用人工开通：付款后由客服在后台开通，通常 24 小时内生效。</p>
        <p>会员到期后自动转为免费版，已记录的数据不会丢失，也不会被删除。</p>
      </LegalSection>

      <LegalSection title="服务变更与终止">
        <p>我们可能调整功能或价格，重大变更会提前在应用内通知。</p>
        <p>如果你违反本协议（如滥用 AI 接口、攻击服务），我们可以暂停或终止你的账号。</p>
      </LegalSection>

      <LegalSection title="免责">
        <p>因网络、设备、第三方服务（云数据库、模型服务商）故障导致的服务中断，我们不承担赔偿责任，但会尽力恢复。</p>
        <p>你依据应用内数据或建议做出的健康决策，风险由你自行承担。</p>
      </LegalSection>

      <section id="disclaimer" className="scroll-mt-24 rounded-2xl border border-amber-200 bg-amber-50/70 p-5">
        <h2 className="text-[16px] font-semibold text-amber-900">免责声明</h2>
        <p className="mt-2 text-[13.5px] leading-[1.85] text-amber-900/80">
          WeightMate AI 不提供医疗诊断，不承诺任何减重效果，不使用未经认证的医学背书。
          AI 生成的热量与营养数值为估算，可能存在显著误差。如出现胸痛、晕厥、异常心悸、
          轻微活动即明显气短或进行性麻木无力等情况，请立即就医。
        </p>
      </section>
    </LegalLayout>
  );
}
