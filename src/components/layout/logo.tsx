import Image from "next/image";
import forgeMark from "@/app/icon.svg";
import { cn } from "@/lib/utils";

export function LogoMark({ className }: { className?: string }) {
  return (
    <Image src={forgeMark} alt="" width={32} height={32} unoptimized data-site-mark className={cn("size-8", className)} />
  );
}

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <LogoMark />
      <span data-site-wordmark className="text-[1.05rem] font-semibold tracking-[0.14em] text-foreground">FORGE</span>
    </span>
  );
}
