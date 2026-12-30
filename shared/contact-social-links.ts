export function contactSocialLinks(links: readonly { label: string; url: string }[] = []) {
  return links.flatMap(({ label, url }) => {
    const target = URL.parse(url);
    if (!target || !['https:', 'http:'].includes(target.protocol) || target.username || target.password) return [];
    const host = target.hostname;
    const icon = host === 't.me' || host === 'telegram.me' ? 'telegram'
      : host === 'instagram.com' || host === 'www.instagram.com' ? 'instagram' : 'link';
    const username = target.pathname.split('/').filter(Boolean)[0];
    return [{ label: icon !== 'link' && username ? '@' + username : label, href: target.href, icon } as const];
  });
}
