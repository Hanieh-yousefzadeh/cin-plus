'use client';

import { createElement, useEffect, useRef, useState, useTransition, type FormEvent } from 'react';
import { renderSubscriptionPlanIcon } from '../../../../shared/subscription-plan-icon';
import type { BillingPlan } from '../../lib/server/api';
import { savePlan } from './actions';
import styles from './billing.module.css';

const terms = { one_month: 'یک ماه', three_months: 'سه ماه', one_year: 'یک سال' } as const;
const number = new Intl.NumberFormat('fa-IR');
const glyphs = {
  plus: 'M12 5v14M5 12h14',
  close: 'm6 6 12 12M18 6 6 18',
  edit: 'm4 16 11-11a2 2 0 0 1 3 3L7 19H4z M11 19h9',
  trash: 'M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13M10 10v6M14 10v6',
  check: 'm6 12 4 4 8-8',
} as const;

function Glyph({ name }: { name: keyof typeof glyphs }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none"
    stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={glyphs[name]} /></svg>;
}

type Intent = { kind: 'add' } | { kind: 'edit' | 'delete'; plan: BillingPlan };

export function Plans({ plans }: { plans: BillingPlan[] }) {
  const [intent, setIntent] = useState<Intent | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [iconName, setIconName] = useState('');
  const [pending, startTransition] = useTransition();
  const dialog = useRef<HTMLDialogElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const iconInput = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (intent && !dialog.current?.open) dialog.current?.showModal();
  }, [intent]);

  useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => setNotice(''), 5000);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  function open(next: Intent, button: HTMLButtonElement) {
    trigger.current = button;
    setError('');
    setNotice('');
    setIconName('');
    setIntent(next);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!intent || pending) return;
    const form = new FormData(event.currentTarget);
    const icon = form.get('iconFile');
    if (icon instanceof File && !icon.name) form.delete('iconFile');
    setError('');
    startTransition(async () => {
      const result = await savePlan(intent.kind === 'add' ? null : intent.plan.id,
        intent.kind === 'delete' ? 'delete' : 'save', form);
      if (result) {
        setError(result);
        return;
      }
      dialog.current?.close();
      setNotice(intent.kind === 'add' ? 'پلن با موفقیت اضافه شد.'
        : intent.kind === 'edit' ? 'تغییرات پلن ذخیره شد.' : 'پلن حذف شد.');
    });
  }

  const plan = intent && intent.kind !== 'add' ? intent.plan : null;
  const deleting = intent?.kind === 'delete';
  const title = deleting ? 'حذف پلن اشتراک' : plan ? 'ویرایش اشتراک' : 'افزودن اشتراک';

  return <>
    <div className={styles.toolbar}>
      <button ref={addButton} type="button" className={styles.primary} onClick={event => open({ kind: 'add' }, event.currentTarget)}>
        افزودن اشتراک جدید <Glyph name="plus" />
      </button>
    </div>
    {plans.length === 0 ? <p className={styles.message}>پلنی ثبت نشده است.</p>
      : <div className={styles.tableScroll} tabIndex={0} role="region" aria-label="جدول پلن‌های اشتراک">
        <table className={styles.table}>
          <thead><tr><th scope="col">پلن</th><th scope="col">مدت زمان</th><th scope="col">قیمت</th>
            <th scope="col">قیمت تخفیفی</th><th scope="col">وضعیت</th><th scope="col">عملیات</th></tr></thead>
          <tbody>{plans.map(plan => <tr key={plan.id}>
            <th scope="row"><div className={styles.planName}><span className={styles.planIcon} data-term={plan.term}>
              {renderSubscriptionPlanIcon(createElement, plan.term, plan.icon, plan.iconSvg)}</span><div><bdi>{plan.name}</bdi>
              {plan.badge && <small className={styles.planBadge}><bdi>{plan.badge}</bdi></small>}
            </div></div></th>
            <td>{terms[plan.term]}</td>
            <td><bdi>{number.format(BigInt(plan.priceToman))}</bdi> تومان</td>
            <td>{plan.discountPriceToman ? <><bdi>{number.format(BigInt(plan.discountPriceToman))}</bdi> تومان</>
              : <span aria-label="بدون تخفیف">—</span>}</td>
            <td><span className={styles.pill} data-active={plan.isActive}>{plan.isActive ? 'فعال' : 'غیرفعال'}</span></td>
            <td><div className={styles.rowActions}>
              <button type="button" aria-label={`ویرایش ${plan.name}`} title="ویرایش"
                onClick={event => open({ kind: 'edit', plan }, event.currentTarget)}><Glyph name="edit" /></button>
              <button type="button" aria-label={`حذف ${plan.name}`} title="حذف پلن"
                onClick={event => open({ kind: 'delete', plan }, event.currentTarget)}><Glyph name="trash" /></button>
            </div></td>
          </tr>)}</tbody>
        </table>
      </div>}
    <dialog ref={dialog} className={'catalog-dialog ' + (deleting ? 'catalog-delete-dialog' : styles.planDialog)}
      aria-labelledby="billing-dialog-title" aria-describedby={deleting ? 'billing-confirm-note' : undefined}
      onCancel={event => { if (pending) event.preventDefault(); }}
      onClose={() => {
        setIntent(null);
        if (trigger.current?.isConnected && trigger.current !== document.activeElement) trigger.current.focus();
        else if (!trigger.current?.isConnected) addButton.current?.focus();
      }}>
      {intent && (deleting && plan ? <>
        <div className="catalog-delete-icon"><Glyph name="trash" /></div>
        <h2 id="billing-dialog-title">{title}</h2>
        <p id="billing-confirm-note">این پلن برای همیشه حذف می‌شود. این کار قابل بازگشت نیست.</p>
        <div className="catalog-delete-item"><span>پلن اشتراک</span><bdi>{plan.name}</bdi></div>
        <form onSubmit={submit} className="catalog-delete-buttons">
          <button type="button" autoFocus disabled={pending} onClick={() => dialog.current?.close()}>انصراف</button>
          <button type="submit" disabled={pending}>{pending ? 'در حال حذف…' : 'حذف پلن'}</button>
        </form>
      </> : <>
        <header className={styles.dialogHeader}>
          <h2 id="billing-dialog-title"><Glyph name={plan ? 'edit' : 'plus'} />{title}</h2>
          <button type="button" aria-label="بستن" disabled={pending} onClick={() => dialog.current?.close()}><Glyph name="close" /></button>
        </header>
        <form key={plan?.id ?? 'add'} onSubmit={submit} className={styles.planForm}>
          <label>نام پلن <input name="name" required maxLength={250} defaultValue={plan?.name} autoFocus /></label>
          <label>مدت زمان <select name="term" defaultValue={plan?.term ?? ''} required>
            <option value="" disabled>انتخاب مدت زمان</option>
            {Object.entries(terms).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
          <div className={styles.planPrices}>
            <label>قیمت اصلی (تومان) <input name="priceToman" required maxLength={19} inputMode="numeric" defaultValue={plan?.priceToman} /></label>
            <label>قیمت تخفیفی (تومان) <input name="discountPriceToman" maxLength={19} inputMode="numeric"
              defaultValue={plan?.discountPriceToman ?? ''} /></label>
          </div>
          <div className={plan ? styles.planOptions : 'grid grid-cols-2 items-start gap-2'}>
            <label>برچسب پلن <input name="badge" maxLength={80} defaultValue={plan?.badge} /></label>
            <div className={styles.iconUpload}>
              <span>{plan ? 'آیکون پلن (SVG)' : 'آیکون پلن'}</span>
              <output id="billing-icon-filename" dir="auto"
                className={plan ? undefined : 'flex min-w-0 items-center self-stretch rounded-[14px] bg-[#212121] px-2'}>
                {iconName || (plan ? (plan.iconSvg ? 'آیکون قبلی ذخیره شده است' : 'فایلی انتخاب نشده است') : '')}
              </output>
              <input hidden ref={iconInput} name="iconFile" type="file" accept=".svg,image/svg+xml"
                onChange={event => {
                  const file = event.currentTarget.files?.[0];
                  if (file && (!file.name.toLowerCase().endsWith('.svg') || !file.size || file.size > 16 * 1024)) {
                    event.currentTarget.value = '';
                    setIconName('');
                    setError('یک فایل SVG با حجم حداکثر ۱۶ کیبی‌بایت انتخاب کنید.');
                    return;
                  }
                  setIconName(file?.name ?? '');
                  setError('');
                }} />
              <button className={styles.primary} type="button" disabled={pending} aria-describedby="billing-icon-filename"
                onClick={() => iconInput.current?.click()}>انتخاب فایل</button>
            </div>
            <fieldset className={plan ? styles.status : styles.status + ' col-span-2'}>
              <legend>وضعیت</legend>
              <label>فعال <input type="checkbox" role="switch" name="active" defaultChecked={plan?.isActive ?? true} /></label>
            </fieldset>
          </div>
          <label>ویژگی‌ها <textarea name="features" rows={4} maxLength={1931}
            placeholder="هر ویژگی در یک خط" defaultValue={plan?.features?.join('\n')} /></label>
          <button className={styles.primary} type="submit" disabled={pending}>
            {pending ? 'در حال ذخیره…' : plan ? 'ذخیره تغییرات' : 'افزودن پلن اشتراک'}
            {!plan && <Glyph name="plus" />}
          </button>
        </form>
      </>)}
      {error && <p role="alert" className={styles.error}>{error}</p>}
    </dialog>
    <div role="status" className={notice ? styles.toast : undefined}>
      {notice && <><span><Glyph name="check" /></span>{notice}</>}
    </div>
  </>;
}
