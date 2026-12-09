import Link from "next/link";
import { EludaMark } from "./eluda-mark";

export function BrandHeader({ className = "" }: { className?: string }) {
  return (
    <header className={`mx-auto flex w-full max-w-7xl items-center px-5 py-5 sm:px-8 lg:px-12 ${className}`}>
      <Link href="/" aria-label="Eluda home" className="flex min-h-11 items-center gap-3 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4A2148]">
        <EludaMark size={44} />
        <span className="text-xl font-semibold tracking-[0.08em]">Eluda</span>
      </Link>
    </header>
  );
}
