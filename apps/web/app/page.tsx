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

/** Fallback build link; overridable per deployment via NEXT_PUBLIC_APK_URL. */
const DEFAULT_APK =
  'https://expo.dev/artifacts/eas/Ng8mg1jVNyjEgQImDQ0lYGSW5wseyyQp3-6m79UXbRA.apk';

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
