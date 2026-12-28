export type Feature = { icon: 'devices' | 'speed' | 'quality'; title: string; description: string };

function FeatureIcon({ icon, muted }: { icon: Feature['icon']; muted: boolean }) {
  return <svg aria-hidden="true" viewBox="0 0 32 32" fill="none" stroke="currentColor"
    strokeWidth={muted ? 1.4 : 1.6} strokeLinecap="round" strokeLinejoin="round"
    className={`mx-auto ${muted ? 'size-9 text-[#4e3077]' : 'size-8 text-[#7942bc]'}`}>
    {icon === 'devices' ? <>
      <path d={muted ? 'M5 21V8a3 3 0 0 1 3-3h14a3 3 0 0 1 3 3v5M5 21h14M5 21l-3 4v2h17M2 25h17' : 'M5 21V9a3 3 0 0 1 3-3h14a3 3 0 0 1 3 3v6M5 21h14m-14 0-3 3v2h17M2 24h17'} />
      <rect x="20" y={muted ? 13 : 15} width="9" height={muted ? 14 : 11} rx="2" /><path d={muted ? 'M23 16h3' : 'M23 23h3'} />
    </> : icon === 'speed' ? (
      <path d={muted ? 'M13 4h11a1 1 0 0 1 .8 1.6L18 13h8L9 29a1 1 0 0 1-1.6-1.1L13 17H7a1 1 0 0 1-.8-1.5L13 4Z' : 'M16 3h10l-7 10h7L10 29l4-12H7l9-14Z'} />
    ) : <>
      <path d={muted ? 'M13 27H5a3 3 0 0 1-3-3V5a3 3 0 0 1 3-3h18a3 3 0 0 1 3 3v9M11 2v6h6V2' : 'M13 26H5a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3h19a3 3 0 0 1 3 3v6M12 3v7l3-2 3 2V3'} />
      <circle cx="21" cy="21" r="6" /><path d="m25.3 25.3 4 4m-11-8.3 1.8 1.8 3.2-3.5" />
    </>}
  </svg>;
}

export function AboutFeatures({ items, mutedIcons = false, compactText = false, loginLayout = false }: {
  items: Feature[]; mutedIcons?: boolean; compactText?: boolean; loginLayout?: boolean;
}) {
  return <ul data-login-layout={loginLayout || undefined} className="grid gap-6 sm:grid-flow-col sm:auto-cols-fr sm:gap-0">
    {items.map(item => {
      const content = <>
        <FeatureIcon icon={item.icon} muted={mutedIcons} />
        {item.title && <p className={mutedIcons && !compactText ? 'mt-4 text-base leading-7 text-white' : 'mt-4 text-sm leading-6'}>{item.title}</p>}
        {item.description && <p className={mutedIcons ? `mt-2 text-[#a6a4aa] ${compactText ? 'text-xs leading-5' : 'text-sm leading-6'}` : 'mt-1 text-xs leading-5 text-white/85'}>{item.description}</p>}
      </>;
      return <li key={item.icon} className={`relative min-w-0 px-3 ${loginLayout ? 'text-start' : 'text-center'} sm:not-last:after:absolute sm:not-last:after:inset-e-0 sm:not-last:after:rounded-full sm:not-last:after:bg-white/35 ${mutedIcons ? 'sm:not-last:after:top-10 sm:not-last:after:h-12 sm:not-last:after:w-1' : 'sm:not-last:after:top-8 sm:not-last:after:h-10 sm:not-last:after:w-1'}`}>
        {loginLayout ? <div className="mx-auto w-fit max-w-full">{content}</div> : content}
      </li>;
    })}
  </ul>;
}
