import { HomeIcon } from './home-icon';
import Image from 'next/image';
import Link from 'next/link';

function Wordmark() {
  return <Link href="/" aria-label="CIN+، صفحهٔ اصلی" className="shrink-0 cursor-pointer">
    <Image src="/cin-plus.svg" alt="" width={120} height={48} unoptimized className="h-auto w-24 sm:w-30" />
  </Link>;
}

export function HomeFooter() {
  return <footer className="mx-auto flex max-w-344 flex-wrap items-center gap-x-8 gap-y-3 border-t border-white/10 px-4 py-6">
    <Wordmark />
    <Link href="/contact" className="cursor-pointer text-sm text-white">تماس با ما</Link>
    <Link href="/about" className="cursor-pointer text-sm text-white">درباره ما</Link>

    <div className="ms-auto flex shrink-0 flex-row-reverse items-center gap-7 text-white">
      <a
        href="https://t.me/cineplusmovie"
        target="_blank"
        rel="noopener noreferrer"
        aria-label="تلگرام سین‌پلاس"
        className="cursor-pointer hover:text-[#8E3FF5]"
      >
        <HomeIcon name="telegram" />
      </a>

      <a
        href="https://instagram.com/cineplusmovie"
        target="_blank"
        rel="noopener noreferrer"
        aria-label="اینستاگرام سین‌پلاس"
        className="cursor-pointer hover:text-[#8E3FF5]"
      >
        <HomeIcon name="instagram" />
      </a>
    </div>
  
  </footer>;
}
