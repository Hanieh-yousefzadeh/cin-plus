import type { Metadata } from 'next';
import { CollectionManager } from '../../../features/admin/collections/manager';

export const metadata: Metadata = {
  title: 'مدیریت مجموعه‌ها | CIN+',
  robots: { index: false, follow: false },
};

export default function AdminCollectionsPage() {
  return <main className="mx-auto max-w-7xl px-4 py-10 sm:px-8" lang="fa" dir="rtl">
    <h1 className="mb-6 text-2xl font-bold">مدیریت مجموعه‌ها</h1>
    <CollectionManager />
  </main>;
}
