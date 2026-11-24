import type { Metadata } from "next";
import { ClosingCta } from "@/components/home/closing-cta";
import { Hero } from "@/components/home/home-hero";
import { HowItWorks } from "@/components/home/how-it-works";
import { RangePreview } from "@/components/home/range-preview";
import { Services } from "@/components/home/services";
import { ShadeTeaser } from "@/components/home/shade-teaser";
import { ThreadStory } from "@/components/thread/thread-story";
import { threadTones } from "@/components/thread/tones";
import { copy } from "@/content/copy";
import { shadeColors, threadShade } from "@/content/home-shades";

export const metadata: Metadata = {
  title: { absolute: copy.meta.home.title },
  description: copy.meta.home.description,
  alternates: { canonical: "/" },
};

const tones = threadTones(threadShade ? shadeColors(threadShade) : []);

/** The home story: one thread from the hero hanks to the closing cone. */
export default function HomePage() {
  return (
    <ThreadStory tones={tones}>
      <Hero />
      <Services />
      <RangePreview />
      <HowItWorks />
      <ShadeTeaser />
      <ClosingCta tones={tones} />
    </ThreadStory>
  );
}
