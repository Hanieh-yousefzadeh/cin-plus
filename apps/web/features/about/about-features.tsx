export type Feature = { icon: 'devices' | 'speed' | 'quality'; title: string; description: string };

function FeatureIcon({ icon }: { icon: Feature['icon'] }) {
  return <svg aria-hidden="true" viewBox="0 0 32 32" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="mx-auto size-8 text-[#7942bc]">
    {icon === 'devices' ? <>
      <path d="M5 21V9a3 3 0 0 1 3-3h14a3 3 0 0 1 3 3v6M5 21h14m-14 0-3 3v2h17" />
      <rect x="20" y="15" width="9" height="11" rx="2" /><path d="M23 23h3" />
    </> : icon === 'speed' ? (
      <path d="M16 3h10l-7 10h7L10 29l4-12H7l9-14Z" />
    ) : <>
      <path d="M13 26H5a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3h19a3 3 0 0 1 3 3v6M12 3v7l3-2 3 2V3" />
      <circle cx="21" cy="21" r="6" /><path d="m25.3 25.3 4 4" />
    </>}
  </svg>;
}

export function AboutFeatures({ items }: { items: Feature[] }) {
  return <ul className="grid gap-6 sm:grid-flow-col sm:auto-cols-fr sm:gap-0">
  {items.map(item => <li key={item.icon} className="relative min-w-0 px-3 text-center sm:not-last:after:absolute sm:not-last:after:inset-e-0 sm:not-last:after:top-8 sm:not-last:after:h-10 sm:not-last:after:w-1 sm:not-last:after:rounded-full sm:not-last:after:bg-white/35">
    <FeatureIcon icon={item.icon} />
    {item.title && <p className="mt-4 text-sm leading-6">{item.title}</p>}
    {item.description && <p className="mt-1 text-xs leading-5 text-white/85">{item.description}</p>}
  </li>)}
</ul>;
}
