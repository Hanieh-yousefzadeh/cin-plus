'use client';

import Image from 'next/image';
import { useState } from 'react';

export function Artwork({ src, sizes, useDefaultAvatar }: { src?: string; sizes: string; useDefaultAvatar?: boolean }) {
  const [failed, setFailed] = useState(false);
  return <div className="absolute inset-0 overflow-hidden bg-[#2f2f31]">
    {src && !failed && <Image src={src} alt="" fill sizes={sizes} unoptimized
      className="object-cover" onError={() => setFailed(true)} />}
    {useDefaultAvatar && (!src || failed) && <div className="absolute inset-0 grid place-items-center">
      <svg aria-hidden="true" viewBox="0 0 64 64" className="size-[68%] text-white/50" fill="currentColor">
        <circle cx="32" cy="20" r="13" />
        <path d="M7 56a25 21 0 0 1 50 0v1a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2Z" />
      </svg>
    </div>}
  </div>;
}
