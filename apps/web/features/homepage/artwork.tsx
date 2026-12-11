'use client';

import Image from 'next/image';
import { useState } from 'react';

export function Artwork({ src, sizes }: { src?: string; sizes: string }) {
  const [failed, setFailed] = useState(false);
  return <div className="absolute inset-0 overflow-hidden bg-[#2f2f31]">
    {src && !failed && <Image src={src} alt="" fill sizes={sizes} unoptimized
      className="object-cover" onError={() => setFailed(true)} />}
  </div>;
}
