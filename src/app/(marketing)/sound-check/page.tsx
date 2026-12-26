import type { Metadata } from "next";
import { SoundCheck } from "@/components/content/sound-check";

export const metadata: Metadata = { title: "Sound check", robots: { index: false, follow: false } };

export default function SoundCheckPage() {
  return <SoundCheck />;
}
