import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { Option } from './content-input';

export const field = 'min-h-14 w-full min-w-0 rounded-xl border-0 bg-[#212121] px-4 text-base text-inherit focus-visible:outline-2 disabled:opacity-55';

export function ContentSelect({ label, placeholder, options, value, onChange, disabled }: {
  label: string; placeholder: string; options: Option[]; value?: string;
  onChange: (value: string) => void; disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const listId = useId();

  useEffect(() => {
    if (!open) return;
    function closeOutside(event: PointerEvent) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [open]);

  function close() {
    setOpen(false);
    trigger.current?.focus();
  }

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      close();
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    if (!open) {
      if (event.target === trigger.current) {
        event.preventDefault();
        setOpen(true);
      }
      return;
    }
    const buttons = Array.from(root.current?.querySelectorAll<HTMLButtonElement>('li button') ?? []);
    if (!buttons.length) return;
    event.preventDefault();
    const current = buttons.findIndex(button => button === document.activeElement);
    const next = event.key === 'ArrowDown' ? (current + 1) % buttons.length
      : (current <= 0 ? buttons.length - 1 : current - 1);
    buttons[next].focus();
  }

  return <div ref={root} className="relative min-w-0" onKeyDown={navigate} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }}>
    <button type="button" ref={trigger} disabled={disabled} aria-expanded={open} aria-controls={open ? listId : undefined}
      aria-label={label} onClick={() => setOpen(previous => !previous)}
      className={field + ' relative block pe-12 text-start enabled:cursor-pointer'}>
      {options.find(option => option.id === value)?.label ?? placeholder}
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
        strokeLinecap="round" strokeLinejoin="round"
        className="pointer-events-none absolute inset-e-5 top-1/2 size-5 -translate-y-1/2"><path d="m6 9 6 6 6-6" /></svg>
    </button>
    {open && <ul id={listId} aria-label={label} className="absolute inset-x-0 top-full z-20 m-0 mt-2 max-h-56 list-none overflow-y-auto rounded-xl border border-white/10 bg-[#212121] p-1 shadow-xl">
      {options.length ? options.map(option => <li key={option.id}>
        <button type="button" className="w-full cursor-pointer rounded-lg border-0 bg-transparent px-3 py-2 text-start hover:bg-white/10 focus-visible:outline-2"
          onClick={() => { onChange(option.id); close(); }}>{option.label}</button>
      </li>) : <li className="p-3 text-sm text-white/65">گزینه‌ای در دسترس نیست.</li>}
    </ul>}
  </div>;
}

export function SelectionBadges({ items, onRemove, keepSpace }: {
  items: Option[]; onRemove: (id: string) => void; keepSpace?: boolean;
}) {
  if (!keepSpace && !items.length) return null;
  return <div className={'flex min-w-0 flex-wrap content-start gap-2' + (keepSpace ? ' min-h-26 rounded-xl bg-[#151515] p-4' : '')}>
    {items.map(item => <button type="button" key={item.id} aria-label={'حذف ' + item.label} onClick={() => onRemove(item.id)}
      className="flex max-w-full cursor-pointer items-center gap-2 rounded-lg border border-white/15 bg-[#2c2c2e] px-3 py-2 text-sm">
      <span className="wrap-anywhere">{item.label}</span><span aria-hidden="true" className="text-lg leading-none">×</span>
    </button>)}
  </div>;
}
