import { HomeIcon } from './home-icon';
import Image from 'next/image';
import Link from 'next/link';

function Wordmark() {
  return <Link href="/" aria-label="CIN+، صفحهٔ اصلی" className="shrink-0 cursor-pointer">
    <Image src="/cin-plus.svg" alt="" width={120} height={48} unoptimized className="h-auto w-24 sm:w-30" />
  </Link>;
}

export function HomeFooter() {
  return <footer className="mx-auto flex max-w-344 flex-wrap items-center gap-x-8 gap-y-3 border-t border-white/10 px-4 py-6 sm:px-8">
      <Wordmark />
      <span aria-disabled="true" className="cursor-pointer text-sm text-white">تماس با ما</span>
      <span aria-disabled="true" className="cursor-pointer text-sm text-white">دربارهٔ ما</span>
      <div aria-hidden="true" className="ms-auto flex shrink-0 flex-row-reverse items-center gap-7 text-white [&>svg]:cursor-pointer">
        <HomeIcon name="telegram" />
        <HomeIcon name="instagram" />
      </div>
    </footer>;
}
