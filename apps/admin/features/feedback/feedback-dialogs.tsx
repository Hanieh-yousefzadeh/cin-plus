'use client';

import { useId, useRef, useState, useTransition } from 'react';
import { decideFeedback } from './actions';

export function FeedbackDialog({ kind, id, subject, status }: {
  kind: 'requests' | 'reviews'; id: string; subject: string; status: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState('');
  const accepted = kind === 'requests' ? 'accepted' : 'approved';

  function decide(next: string) {
    setError('');
    startTransition(async () => {
      const message = await decideFeedback(kind, id, next);
      if (message) setError(message);
      else dialog.current?.close();
    });
  }

  return <>
    <button type="button" className="cursor-pointer rounded-lg px-3 py-2 hover:bg-white/10"
      onClick={() => { setError(''); dialog.current?.showModal(); }}>بررسی</button>
    <dialog ref={dialog} aria-labelledby={title} dir="rtl"
      className="m-auto w-[calc(100%-2rem)] max-w-lg rounded-2xl border border-white/10 bg-[#181818] p-6 text-white backdrop:bg-black/65 sm:p-8"
      onCancel={event => { if (pending) event.preventDefault(); }}>
      <h2 id={title} className="mb-4 text-lg font-semibold">{kind === 'requests' ? 'بررسی درخواست' : 'بررسی نظر'}</h2>
      <p dir="auto" className="mb-4 whitespace-pre-wrap break-words rounded-xl bg-white/5 p-4">{subject}</p>
      {kind === 'requests' && <p className="mb-4 text-sm text-white/70">تصمیم نهایی است و محتوا را به فهرست اضافه نمی‌کند.</p>}
      {error && <p role="alert" className="mb-4 text-sm text-red-300">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={pending} onClick={() => dialog.current?.close()}
          className="rounded-lg bg-white/5 px-4 py-2">انصراف</button>
        <button type="button" disabled={pending || status === accepted} onClick={() => decide(accepted)}
          className="rounded-lg bg-[#702bc7] px-4 py-2 disabled:opacity-50">تأیید</button>
        <button type="button" disabled={pending || status === 'rejected'} onClick={() => decide('rejected')}
          className="rounded-lg bg-[#812422] px-4 py-2 disabled:opacity-50">رد</button>
      </div>
    </dialog>
  </>;
}
