import { FreeSampleSection } from "@/components/marketing/free-sample-section";
import { FoundingMemberOffer } from "@/components/marketing/founding-member-offer";
import { LandingHero } from "@/components/marketing/landing-hero";
import { LandingMotionGate } from "@/components/marketing/landing-motion-gate";
import { LandingSections } from "@/components/marketing/landing-sections";
import { MarketingFooter } from "@/components/marketing/marketing-footer";
import { MobileCtaBar } from "@/components/marketing/mobile-cta-bar";

// Picks up a newly chosen free sample within five minutes.
export const revalidate = 300;

/** Screens 01 + 02 */
export default function LandingPage() {
  return (
    <LandingMotionGate>
      <LandingHero />
      <FreeSampleSection />
      <LandingSections />
      <FoundingMemberOffer />
      <MarketingFooter />
      <MobileCtaBar />
    </LandingMotionGate>
  );
}
