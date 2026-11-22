import type { ReactNode } from 'react';
import { focusRing } from './design';

const cls = `rounded-full px-3 py-1 text-xs font-medium text-secondary hover:bg-secondary-soft ${focusRing}`;

/** A small text action: a download link when `href` is given, else a button. */
export function AttachmentAction({
  href,
  download,
  onClick,
  children,
}: {
  href?: string;
  download?: string;
  onClick?: (event: React.MouseEvent<HTMLElement>) => void;
  children: ReactNode;
}) {
  if (href) {
    return (
      <a href={href} download={download} className={cls}>
        {children}
      </a>
    );
  }
  return (
    <button type="button" onClick={onClick} className={cls}>
      {children}
    </button>
  );
}
