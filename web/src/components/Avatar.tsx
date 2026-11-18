import { useState } from 'react';
import clsx from 'clsx';
import { photoUrl } from '../lib/api';

/**
 * FR-10.1 / GAP-13 - a person's photo, falling back to their initials.
 *
 * The photo is served from the private disk behind a session (NFR-3), so this
 * is an ordinary same-origin <img>: the browser sends the session cookie with
 * it. If it fails to load — removed, purged, or simply absent — the initials
 * stay, rather than leaving a broken image where a face should be.
 */
export function Avatar({
  name,
  userId,
  hasPhoto,
  size = 'md',
  className,
}: {
  name: string;
  userId?: string | null;
  /** Whether the record carries a photo at all; avoids a pointless request. */
  hasPhoto?: boolean | null;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  const showPhoto = Boolean(userId) && Boolean(hasPhoto) && !failed;

  const dimensions =
    size === 'sm' ? 'h-7 w-7 text-xs' : size === 'lg' ? 'h-20 w-20 text-xl' : 'h-8 w-8 text-xs';

  return (
    <span
      className={clsx(
        'grid shrink-0 place-items-center overflow-hidden rounded-full bg-slate-200 font-semibold text-slate-700',
        dimensions,
        className,
      )}
    >
      {showPhoto ? (
        <img
          src={photoUrl(userId!)}
          alt=""
          className="h-full w-full object-cover"
          onError={() => setFailed(true)}
        />
      ) : (
        initials(name)
      )}
    </span>
  );
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}
