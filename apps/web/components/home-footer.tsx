import { HomeIcon } from './home-icon';
import Image from 'next/image';
import Link from 'next/link';

function Wordmark() {
  return <Link href="/" aria-label="CIN+، صفحهٔ اصلی" className="shrink-0 cursor-pointer">
    <Image src="/cin-plus.svg" alt="" width={120} height={48} unoptimized className="h-auto w-24 sm:w-30" />
  </Link>;
}

export function HomeFooter() {
  return <footer dir="rtl" className="px-4 sm:px-8 lg:px-19">
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-4 border-t border-white/10 py-6 sm:gap-x-8">
      <div className='flex items-center'>
        <Wordmark />
        <Link href="/contact" className="cursor-pointer text-sm text-white pr-14">تماس با ما</Link>
        <Link href="/about" className="cursor-pointer text-sm text-white pr-10">درباره ما</Link>

      </div>
      <div className="flex shrink-0 flex-row-reverse items-center gap-4 text-white sm:gap-7">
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
    </div>
  </footer>;
}
