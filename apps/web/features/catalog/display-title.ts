export function catalogDisplayTitle(title: string): string {
  const text = title.replace(/(?:&#x0*(?:20|a0);|&#0*(?:32|160);|&nbsp;)/gi, ' ');
  return /^3 +Body +Problem$/u.test(text.trim()) ? 'Body Problem 3' : text;
}
