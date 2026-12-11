import Image from 'next/image';
import Link from 'next/link';
import localFont from 'next/font/local';

const iranYekan = localFont({
  src: './fonts/IRANYekanRegularFaNum.ttf',
  weight: '400',
  style: 'normal',
});

function HeaderIcon({ name }: { name: 'home' | 'movie' | 'series' | 'search' }) {
  return <Image src={`/header/${name}.svg`} alt="" width={24} height={24} unoptimized className="shrink-0" />;
}

export function HomeHeader() {
  return (
    <header className={`${iranYekan.className} mx-auto max-w-[1440px] bg-[#101013]/33 px-4 pb-4 pt-4 backdrop-blur-[18.8px] sm:px-8 lg:px-[34px] lg:pt-8`}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-3 lg:grid-cols-[120px_1fr_minmax(0,320px)_52px] lg:gap-x-6">
        <Link href="/" aria-label="CIN+، صفحهٔ اصلی" className="col-start-1 row-start-1 w-fit rounded-sm">
          <Image src="/cin-plus.svg" alt="" width={120} height={48} unoptimized />
        </Link>

        <nav aria-label="ناوبری اصلی" className="col-span-2 row-start-2 flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 text-[18px] font-normal leading-none sm:gap-x-8 lg:col-span-1 lg:col-start-2 lg:row-start-1 lg:ms-6 lg:gap-x-12">
          <Link href="/" aria-current="page" className="inline-flex min-h-11 items-center gap-2 rounded-sm text-white lg:w-[65px]">
            <HeaderIcon name="home" />خانه
          </Link>
          <span aria-disabled="true" className="inline-flex min-h-11 items-center gap-2 text-[#939393] lg:w-[67px]">
            <HeaderIcon name="movie" />فیلم
          </span>
          <span aria-disabled="true" className="inline-flex min-h-11 items-center gap-2 text-[#939393]">
            <HeaderIcon name="series" />سریال
          </span>
        </nav>

        <label className="col-span-2 row-start-3 flex h-12 min-w-0 items-center gap-4 rounded-[13px] border-b border-[#5915ba] bg-[#191a25] px-4 shadow-[inset_0_0_4px_1px_#e4e4e499] lg:col-span-1 lg:col-start-3 lg:row-start-1 lg:border-0 lg:bg-transparent lg:bg-[url('/header/search-surface.svg')] lg:bg-no-repeat lg:shadow-none">
          <HeaderIcon name="search" />
          <input type="search" disabled aria-label="جست‌وجو" placeholder="نام فیلم، سریال ، بازیگر یا کارگردان ..."
            className="min-w-0 flex-1 appearance-none border-0 bg-transparent p-0 text-start text-[12px] leading-[21px] placeholder:text-[#b1b1b1] placeholder:opacity-100 disabled:opacity-100 lg:max-w-[188px]" />
        </label>

        <button type="button" disabled aria-label="پروفایل کاربری" className="col-start-2 row-start-1 grid size-12 place-items-center justify-self-end lg:col-start-4 lg:justify-self-center">
          <Image src="/header/profile-control.svg" alt="" width={48} height={48} unoptimized />
        </button>
      </div>
    </header>
  );
}
