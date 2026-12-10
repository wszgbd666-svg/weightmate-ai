import { About } from '@/components/About';
import { DownloadCta } from '@/components/Download';
import { FAQ } from '@/components/FAQ';
import { Features } from '@/components/Features';
import { Footer } from '@/components/Footer';
import { Hero } from '@/components/Hero';
import { Nav } from '@/components/Nav';
import { ScrollReveal } from '@/components/ScrollReveal';
import { Showcase } from '@/components/Showcase';
import { Steps } from '@/components/Steps';

/**
 * Served from our own host so the link never expires the way an EAS artifact
 * URL does. Override with NEXT_PUBLIC_APK_URL if the file moves.
 */
const DEFAULT_APK = '/downloads/weightmate.apk';

export default function HomePage() {
  const buildUrl = process.env.NEXT_PUBLIC_APK_URL || DEFAULT_APK;

  return (
    <>
      <Nav latestBuild={buildUrl} />
      <main>
        <Hero latestBuild={buildUrl} />
        <Features />
        <Showcase />
        <Steps />
        <About />
        <DownloadCta buildUrl={buildUrl} />
        <FAQ />
      </main>
      <Footer />
      <ScrollReveal />
    </>
  );
}
