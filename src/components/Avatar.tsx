import { useState } from 'react';

interface AvatarProps {
  src?: string | null;
  name: string;
  sizeClass?: string;
  className?: string;
}

export function Avatar({
  src,
  name,
  sizeClass = 'w-12 h-12 text-sm',
  className = '',
}: AvatarProps) {
  const [failed, setFailed] = useState(false);
  const initials = (name || 'TTU')
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');

  if (!src || failed) {
    return (
      <div
        aria-label={name}
        className={`${sizeClass} ${className} rounded-full bg-[#FCE7F3] text-[#7A1230] font-display font-semibold flex items-center justify-center shrink-0 border border-[#F3C6D6] select-none`}
      >
        {initials || 'TT'}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={name}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`${sizeClass} ${className} rounded-full object-cover shrink-0 border border-[#F1DCE2] bg-[#FDF2F5]`}
    />
  );
}
