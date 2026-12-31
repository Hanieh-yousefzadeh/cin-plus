'use client';

import { useId, useRef, useState, useTransition, type RefObject } from 'react';

export function useHomepageSelection() {
  const [ids, setIds] = useState<string[]>([]);

  return {
    ids,
    toggle(id: string, checked: boolean) {
      setIds(current => checked ? [...current, id] : current.filter(value => value !== id));
    },
    clear(removed: readonly string[]) {
      setIds(current => current.filter(id => !removed.includes(id)));
    },
  };
}

export function HomepageCheckbox({ title, checked, disabled, onChange }: {
  title: string; checked: boolean; disabled?: boolean; onChange: (checked: boolean) => void;
}) {
  return <span className="relative inline-grid size-5 shrink-0 place-items-center">
    <input type="checkbox" aria-label={'انتخاب ' + title} checked={checked} disabled={disabled}
      className="peer m-0 size-full cursor-pointer appearance-none rounded border border-white/55 bg-[#212121] checked:border-[#8c55ee] checked:bg-[#702bc7] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:opacity-50"
      onChange={event => onChange(event.currentTarget.checked)} />
    <svg aria-hidden="true" viewBox="0 0 16 16" className="pointer-events-none absolute hidden size-3.5 peer-checked:block"
      fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="m3.5 8 3 3 6-6" />
    </svg>
  </span>;
}

const danger = 'rounded-xl border-0 bg-red-800 px-4 py-3 text-white hover:bg-red-700 disabled:opacity-50';

export function HomepageDeleteControl({ items, disabled, addButton, onConfirm }: {
  items: { id: string; title: string }[];
  disabled?: boolean;
  addButton: RefObject<HTMLButtonElement | null>;
  onConfirm: (ids: string[]) => Promise<string | null>;
}) {
  const heading = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, run] = useTransition();

  return <>
    {items.length > 0 && <button ref={trigger} type="button" className={danger} disabled={disabled || pending}
      aria-haspopup="dialog" onClick={() => { setError(null); dialog.current?.showModal(); }}>حذف</button>}
    <dialog ref={dialog} aria-labelledby={heading}
      className="m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-md overflow-auto rounded-2xl border border-white/15 bg-[#181818] p-5 text-white backdrop:bg-black/65"
      onCancel={event => { if (pending) event.preventDefault(); }}
      onClose={() => (trigger.current ?? addButton.current)?.focus()}>
      <div className="grid gap-4">
        <h2 id={heading}>حذف از صفحه اصلی</h2>
        <p className="text-sm text-white/80">موارد انتخاب‌شده از صفحه اصلی حذف شوند؟</p>
        <ul className="m-0 grid max-h-44 list-disc gap-1 overflow-auto ps-5 text-sm">
          {items.map(item => <li key={item.id} className="wrap-anywhere"><bdi>{item.title}</bdi></li>)}
        </ul>
        {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" disabled={pending} onClick={() => dialog.current?.close()}
            className="rounded-lg border border-white/20 bg-transparent px-3 py-2 hover:bg-white/10 disabled:opacity-40">انصراف</button>
          <button type="button" className={danger} disabled={pending || disabled || !items.length} onClick={() => {
            setError(null);
            run(async () => {
              const failure = await onConfirm(items.map(item => item.id));
              if (failure) setError(failure);
              else dialog.current?.close();
            });
          }}>{pending ? 'در حال ذخیره…' : 'تأیید حذف'}</button>
        </div>
      </div>
    </dialog>
  </>;
}
