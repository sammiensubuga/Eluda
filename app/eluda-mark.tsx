type EludaMarkProps = {
  size?: number;
  className?: string;
};

export function EludaMark({ size = 44, className }: EludaMarkProps) {
  return (
    <svg aria-hidden="true" className={className} height={size} viewBox="0 0 128 128" width={size}>
      {/* Geometry must match scripts/generate-icons.mjs. */}
      <rect width="128" height="128" rx="30" fill="#4A2148" />
      <g fill="#FBF6F0">
        <rect x="30" y="30" width="12" height="68" rx="6" />
        <rect x="30" y="30" width="46" height="12" rx="6" />
        <rect x="30" y="58" width="36" height="12" rx="6" />
        <rect x="30" y="86" width="46" height="12" rx="6" />
      </g>
      <circle cx="90" cy="64" r="7.5" fill="#C4476F" />
    </svg>
  );
}
