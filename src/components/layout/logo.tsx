import { cn } from "@/lib/utils";

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden className={cn("size-8", className)}>
      <rect width="32" height="32" rx="9" fill="#111827" />
      <path d="M10 8.5h12.5v4H14.4v3.6h6.4v3.9h-6.4v3.5H10z" fill="#fff" />
      <rect x="20.2" y="20" width="3.6" height="3.6" rx="1.1" fill="#B8FF3B" />
    </svg>
  );
}

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <LogoMark />
      <span className="text-[1.05rem] font-semibold tracking-[0.14em] text-foreground">FORGE</span>
    </span>
  );
}
