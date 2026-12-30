import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import TrustCenterView from '../src/web/TrustCenterView';
import TrialBanner from '../src/web/TrialBanner';
import UpgradeModal from '../src/web/UpgradeModal';
import GuidedSetupModal from '../src/web/GuidedSetupModal';
import OnboardingWizard from '../src/web/OnboardingWizard';
import HelpCenterView from '../src/web/HelpCenterView';

describe('Part 0 Persian RTL UI components SSR smoke tests', () => {
  it('renders TrustCenterView without crashing', () => {
    const html = renderToStaticMarkup(<TrustCenterView />);
    expect(html).toContain('مرکز حریم خصوصی، مجوز و اعتماد');
  });

  it('renders TrialBanner for active trial with countdown and upgrade CTA', () => {
    const html = renderToStaticMarkup(
      <TrialBanner
        license={{
          enforced: true,
          valid: true,
          code: 'active',
          reason: 'ok',
          hwidCode: 'LR-AAAA-BBBB-CCCC-DDDD-EEEE',
          hwidHash: 'a'.repeat(64),
          plan: 'trial',
          normalizedPlan: 'trial',
          customer: 'مشتری آزمایشی',
          licenseId: 'TRIAL-1',
          issuedAt: new Date().toISOString(),
          expiresAt: new Date(Date.now() + 4 * 86_400_000).toISOString(),
          daysRemaining: 4,
          features: ['scraper', 'export'],
        }}
        onUpgrade={() => {}}
      />,
    );
    expect(html).toContain('دوره آزمایشی فعال');
    expect(html).toContain('ارتقا به نسخه کامل');
  });

  it('renders UpgradeModal with plans and sales inquiry pricing', () => {
    const html = renderToStaticMarkup(
      <UpgradeModal
        open={true}
        license={null}
        context={{ reason: 'تست ارتقا', initialPlan: 'basic' }}
        onClose={() => {}}
      />,
    );
    expect(html).toContain('استعلام قیمت / گفتگو با فروش');
    expect(html).toContain('پایه (Basic)');
    expect(html).toContain('حرفه‌ای (Pro)');
    expect(html).toContain('تیمی (Team)');
  });

  it('renders GuidedSetupModal with annotated Chrome SVG steps and repair button', () => {
    const html = renderToStaticMarkup(<GuidedSetupModal open={true} onClose={() => {}} />);
    expect(html).toContain('راه‌اندازی هدایت‌شده');
    expect(html).toContain('Developer mode');
    expect(html).toContain('Load unpacked');
    expect(html).toContain('تعمیر و جفت‌سازی خودکار افزونه');
  });

  it('renders OnboardingWizard and HelpCenterView cleanly in Persian', () => {
    const wizardHtml = renderToStaticMarkup(
      <OnboardingWizard open={true} onClose={() => {}} onSeeded={() => {}} onStartRealSearch={() => {}} />,
    );
    expect(wizardHtml).toContain('شروع سریع در ۴ قدم ساده');
    expect(wizardHtml).toContain('پیداکردن مشتری جدید');

    const helpHtml = renderToStaticMarkup(
      <HelpCenterView onOpenWizard={() => {}} onOpenGuidedSetup={() => {}} onNavigate={() => {}} />,
    );
    expect(helpHtml).toContain('مرکز راهنما و آموزش رادار سرنخ');
    expect(helpHtml).toContain('حالت دمو');
  });
});
