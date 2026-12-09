import type { Metadata } from "next";
import Link from "next/link";

import { EludaMark } from "../eluda-mark";

export const metadata: Metadata = {
  title: "Terms of Service — Eluda",
  robots: { index: false, follow: false },
};

export default function TermsPage() {
  return (
    <main className="min-h-screen bg-[#FBF6F0] px-5 py-10 text-[#28142B]">
      <div className="mx-auto flex w-full max-w-md flex-col items-start gap-6">
        <Link aria-label="Eluda home" href="/"><EludaMark size={48} /></Link>
        <h1 className="text-3xl font-semibold tracking-tight">Terms of Service</h1>
        <p className="text-base leading-7 text-[#6B5A69]">This page is coming soon. We are finalising it before launch.</p>
        <Link className="inline-flex min-h-11 items-center rounded-full px-4 font-semibold text-[#4A2148] underline underline-offset-4" href="/">Back to home</Link>
      </div>
    </main>
  );
}
