'use client';

import Image from 'next/image';
import { useEffect, useRef, useState } from 'react';
import { Icon } from '../../components/icon';

type RankedTitle = { id: string; title: string; kind: 'movie' | 'series'; posterUrl: string | null;
  genres: string[]; likes: number; views: number | null };
const number = new Intl.NumberFormat('fa-IR');

function Poster({ src }: { src: string | null }) {
  const [broken, setBroken] = useState(false);
  return src && !broken
    ? <Image className="ranked-poster" src={src} alt="" width={56} height={56} unoptimized onError={() => setBroken(true)} />
    : <span className="ranked-poster poster-fallback" aria-hidden="true"><Icon name="poster" /></span>;
}

export function RankedTable({ titles }: { titles: RankedTitle[] | null }) {
  const [selected, setSelected] = useState<string[]>([]);
  const selectAll = useRef<HTMLInputElement>(null);
  const selectedCount = titles?.filter(item => selected.includes(item.id)).length ?? 0;
  const allSelected = Boolean(titles?.length && titles.length === selectedCount);

  useEffect(() => {
    if (selectAll.current) selectAll.current.indeterminate = selectedCount > 0 && !allSelected;
  }, [selectedCount, allSelected]);

  function toggle(id: string) {
    setSelected(ids => ids.includes(id) ? ids.filter(value => value !== id) : [...ids, id]);
  }

  return <section className="rankings" aria-labelledby="ranking-title">
    <h2 className="dashboard-heading" id="ranking-title">محتوای دارای بالاترین لایک</h2>
    <div className="table-scroll" tabIndex={0} role="region" aria-labelledby="ranking-title">
      <table className="ranked-table">
        <thead><tr>
          <th scope="col"><input type="checkbox" ref={selectAll} checked={allSelected} disabled={!titles?.length}
            aria-label="انتخاب همهٔ ردیف‌ها" onChange={() => setSelected(allSelected ? [] : titles?.map(item => item.id) ?? [])} /></th>
          {['ردیف', 'تصویر', 'عنوان', 'نوع', 'ژانر', 'لایک', 'بازدید'].map(label => <th scope="col" key={label}>{label}</th>)}
        </tr></thead>
        <tbody>
          {!titles?.length && <tr><td colSpan={8}>{titles ? 'هنوز محتوای لایک‌شده‌ای وجود ندارد.' : 'داده‌های رتبه‌بندی در دسترس نیست.'}</td></tr>}
          {titles?.map((item, index) => <tr key={item.id} data-selected={selected.includes(item.id)}>
            <td><input type="checkbox" checked={selected.includes(item.id)} aria-label={'انتخاب ' + item.title}
              onChange={() => toggle(item.id)} /></td>
            <td>{number.format(index + 1)}</td>
            <td><Poster key={item.posterUrl} src={item.posterUrl} /></td>
            <th scope="row"><bdi>{item.title}</bdi></th>
            <td>{item.kind === 'movie' ? 'فیلم' : 'سریال'}</td>
            <td><ul className="genre-tags">{item.genres.map(genre => <li key={genre}>{genre}</li>)}</ul></td>
            <td>{number.format(item.likes)}</td>
            <td>{item.views === null ? <abbr title="آمار بازدید در دسترس نیست">—</abbr> : number.format(item.views)}</td>
          </tr>)}
        </tbody>
      </table>
    </div>
  </section>;
}
