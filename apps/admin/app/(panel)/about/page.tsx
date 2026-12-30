import { cookies } from 'next/headers';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { contactSocialLinks } from '../../../../../shared/contact-social-links';
import { Icon } from '../../../components/icon';
import { AboutEditor } from '../../../features/about/about-editor';
import { ContactEditor } from '../../../features/contact/contact-editor';
import { aboutAssetUrl, contactAssetUrl, adminSessionCookie, loadAdminAbout, loadDashboard, loadAdminContact } from '../../../lib/server/api';

const tabs = [{ key: 'about', href: '/about', label: 'درباره ما' },
  { key: 'contact', href: '/about?tab=contact', label: 'تماس با ما' }] as const;

export default async function AdminAboutPage({ searchParams }: {
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  const token = (await cookies()).get(adminSessionCookie)?.value;
  if (!token) redirect('/login');
  const contactSelected = (await searchParams).tab === 'contact';
  const [about, contact, dashboard] = await Promise.all([
    contactSelected ? null : loadAdminAbout(token),
    loadAdminContact(token),
    loadDashboard(token, '30d', 'current'),
  ]);
  if (about?.status === 'expired' || contact?.status === 'expired' || dashboard.status === 'expired') redirect('/login');
  const contactData = contact?.status === 'ready' ? contact.data : null;
  const aboutLinks = contactSelected ? [] : contactSocialLinks(contactData?.socialLinks).filter(link => link.icon !== 'link');
  return <div className="min-w-0 pb-10">
    <header className="account">
      <span className="avatar"><Icon name="user" /></span>
      <bdi>{dashboard.status === 'ready' ? dashboard.snapshot.admin.username : 'مدیر سین‌پلاس'}</bdi>
    </header>
    <h1 className="visually-hidden">{contactSelected ? tabs[1].label : tabs[0].label}</h1>
    <nav aria-label="صفحات سایت" className="mb-8 flex flex-wrap items-center gap-x-6 gap-y-2">
      {tabs.map(({ key, href, label }) => <Link key={key} href={href}
        aria-current={(contactSelected ? 'contact' : 'about') === key ? 'page' : undefined}
        className="rounded-[10px] px-4 py-1.5 text-base leading-6 font-medium aria-[current=page]:bg-[#702bc7]">
        {label}
      </Link>)}
    </nav>
    {contactSelected ? (contactData
      ? <ContactEditor initial={{ body: contactData.body, phone: contactData.phone, email: contactData.email,
        address: contactData.address, socialLinks: contactData.socialLinks }}
        assets={Object.fromEntries((contactData.assets ?? []).map(slot => [slot, contactAssetUrl(slot)]))}
        lastEditedAt={contactData.lastEditedAt} />
      : <div role="alert">
        <p>دریافت اطلاعات تماس ممکن نشد.</p><Link href="/about?tab=contact" className="mt-3 inline-block underline">تلاش دوباره</Link>
      </div>) : about?.status === 'ready'
      ? <AboutEditor initial={about.data.content ?? {
        order: ['banner', 'introduction', 'features'],
        introduction: { heading: '', body: about.data.body },
        features: { heading: '', items: [] },
      }} assets={Object.fromEntries((about.data.assets ?? []).map(slot => [slot, aboutAssetUrl(slot)]))}
        hasContent={Boolean(about.data.content || about.data.body || about.data.assets?.length)}
        lastEditedAt={about.data.lastEditedAt} />
      : <section role="alert" className="rounded-2xl bg-[#181818] p-6">
        <p>دریافت محتوای درباره ما ممکن نشد.</p><Link href="/about" className="mt-3 inline-block underline">تلاش دوباره</Link>
      </section>}
    {aboutLinks.length > 0 && <section aria-label="شبکه‌های اجتماعی" className="mt-6 flex flex-wrap justify-center gap-4 rounded-2xl bg-[#181818] p-6">
      {aboutLinks.map(({ label, href, icon }, index) => <a key={href + index} href={href}
        aria-label={(icon === 'telegram' ? 'تلگرام ' : 'اینستاگرام ') + label}
        className="rounded-xl border border-white/20 bg-white/5 px-4 py-2 hover:bg-white/10"><bdi>{label}</bdi></a>)}
    </section>}
  </div>;
}
