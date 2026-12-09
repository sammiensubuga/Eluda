import type { Metadata } from "next";
import Link from "next/link";

import { BrandHeader } from "../brand-header";

export const metadata: Metadata = {
  title: "Terms of Service — Eluda",
  robots: { index: false, follow: false },
};

export default function TermsPage() {
  return (
    <main className="min-h-screen bg-[#FBF6F0] text-[#28142B]">
      <BrandHeader />
      <div className="mx-auto w-full max-w-7xl px-5 sm:px-8 lg:px-12">
        <div className="flex max-w-md flex-col items-start gap-6">
          <h1 className="text-3xl font-semibold tracking-tight">Terms of Service</h1>
          <p className="text-base leading-7 text-[#6B5A69]">This page is coming soon. We are finalising it before launch.</p>
          <Link className="inline-flex min-h-11 items-center rounded-full font-semibold text-[#4A2148] underline underline-offset-4" href="/">Back to home</Link>
        </div>
      </div>
    </main>
  );
}
