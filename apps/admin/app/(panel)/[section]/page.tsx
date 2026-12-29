import { notFound } from 'next/navigation';
import { plannedPages } from '../../../lib/admin-navigation';

export default async function AdminSectionPage({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  const destination = plannedPages.sections.find(page => page.href === '/' + section);
  if (!destination) notFound();

  return <section aria-labelledby="section-heading">
    <h1 id="section-heading">{destination.title}</h1>
    <p>امکانات این بخش هنوز در دسترس نیست.</p>
  </section>;
}
