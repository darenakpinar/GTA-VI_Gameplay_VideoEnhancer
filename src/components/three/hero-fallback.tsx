/**
 * Static illustration of the hero scene. Shown while the 3D scene loads, when
 * WebGL is unavailable, and if the WebGL context is lost.
 */
export function HeroFallback({ className }: { className?: string }) {
  return (
    <svg viewBox="0 30 600 480" aria-hidden className={className} fill="none">
      <defs>
        <radialGradient id="hf-core" cx="0.5" cy="0.45" r="0.6">
          <stop offset="0" stopColor="#67e8f9" />
          <stop offset="0.55" stopColor="#2563eb" />
          <stop offset="1" stopColor="#1e3a8a" />
        </radialGradient>
        <radialGradient id="hf-glass" cx="0.38" cy="0.3" r="0.8">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.95" />
          <stop offset="0.6" stopColor="#dbeafe" stopOpacity="0.45" />
          <stop offset="1" stopColor="#bfdbfe" stopOpacity="0.55" />
        </radialGradient>
        <linearGradient id="hf-silver" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f8fafc" />
          <stop offset="0.45" stopColor="#cbd5e1" />
          <stop offset="1" stopColor="#f1f5f9" />
        </linearGradient>
        <linearGradient id="hf-frame" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#2563eb" />
          <stop offset="0.6" stopColor="#7cc4f8" />
          <stop offset="1" stopColor="#e8f6ff" />
        </linearGradient>
        <radialGradient id="hf-shadow" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#1e3a8a" stopOpacity="0.16" />
          <stop offset="1" stopColor="#1e3a8a" stopOpacity="0" />
        </radialGradient>
      </defs>

      <ellipse cx="300" cy="478" rx="230" ry="26" fill="url(#hf-shadow)" />

      {/* Source frames */}
      <g transform="translate(58 122) skewY(8)">
        <rect width="132" height="78" rx="9" fill="#fff" fillOpacity="0.7" stroke="#dbe6f6" />
        <rect x="6" y="6" width="120" height="66" rx="5" fill="url(#hf-frame)" opacity="0.55" />
        <path d="M6 28h120M6 50h120M36 6v66M66 6v66M96 6v66" stroke="#fff" strokeOpacity="0.55" />
      </g>
      <g transform="translate(36 262) skewY(7)">
        <rect width="156" height="92" rx="10" fill="#fff" fillOpacity="0.75" stroke="#dbe6f6" />
        <rect x="7" y="7" width="142" height="78" rx="6" fill="url(#hf-frame)" opacity="0.6" />
        <path d="M7 33h142M7 59h142M42 7v78M78 7v78M114 7v78" stroke="#fff" strokeOpacity="0.55" />
      </g>

      {/* Output frames */}
      <g transform="translate(398 176) skewY(-7)">
        <rect width="178" height="104" rx="11" fill="#fff" fillOpacity="0.8" stroke="#dbe6f6" />
        <rect x="8" y="8" width="162" height="88" rx="6" fill="url(#hf-frame)" />
        <path d="M8 74c30-22 52-6 80-18s46 4 82-8v48H8z" fill="#2f5fb3" opacity="0.8" />
        <circle cx="128" cy="36" r="11" fill="#fff" />
      </g>
      <g transform="translate(404 352) skewY(-8)">
        <rect width="134" height="78" rx="9" fill="#fff" fillOpacity="0.75" stroke="#dbe6f6" />
        <rect x="6" y="6" width="122" height="66" rx="5" fill="url(#hf-frame)" />
        <path d="M6 56c24-16 40-4 62-14s34 4 60-6v36H6z" fill="#2f5fb3" opacity="0.8" />
      </g>

      {/* Rings and core */}
      <ellipse cx="300" cy="282" rx="188" ry="62" stroke="#1f2937" strokeOpacity="0.5" strokeWidth="1.2" transform="rotate(-24 300 282)" />
      <ellipse cx="300" cy="282" rx="156" ry="150" stroke="url(#hf-silver)" strokeWidth="9" transform="rotate(-18 300 282) scale(1 0.42)" style={{ transformOrigin: "300px 282px" }} />
      <circle cx="300" cy="282" r="94" fill="url(#hf-glass)" stroke="#fff" strokeOpacity="0.9" strokeWidth="1.5" />
      <path d="M300 240l36 26-14 44h-44l-14-44z" fill="url(#hf-core)" />
      <path d="M300 240v70M264 266l58 44M336 266l-58 44" stroke="#fff" strokeOpacity="0.35" />
      <ellipse cx="300" cy="282" rx="128" ry="128" stroke="url(#hf-silver)" strokeWidth="4" transform="rotate(62 300 282) scale(1 0.3)" style={{ transformOrigin: "300px 282px" }} />
      <circle cx="412" cy="226" r="5.5" fill="#B8FF3B" />
      <path d="M70 320C150 300 220 290 300 282s150-22 196-54" stroke="#06b6d4" strokeOpacity="0.55" strokeWidth="1.4" strokeDasharray="2 7" strokeLinecap="round" />
    </svg>
  );
}
