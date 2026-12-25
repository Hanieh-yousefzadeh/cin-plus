import { HomeHeader } from '../../components/home-header';
import { HomeFooter } from '../../components/home-footer';

export default function Loading() {
  return <><HomeHeader /><main dir="rtl" lang="fa" className="mx-auto min-h-[70svh] max-w-7xl px-4 pb-24 pt-8 sm:px-8 lg:pt-12">
    <p role="status">در حال دریافت فهرست…</p>
  </main><HomeFooter /></>;
}
