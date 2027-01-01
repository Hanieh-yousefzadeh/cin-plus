'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import type { PlaybackQuality } from '../../../../shared/playback-settings';
import { Icon } from '../../components/icon';
import { prepareSeriesEpisode, publishContent, saveContentDraft } from './actions';
import { catalogInput, episodeTarget, seriesInput, type ContentKind, type FormInput, type Option, type PublicationChoice,
  type PublicationMode, type SelectedCredit, type SeriesCounts } from './content-input';
import { CreditsFields } from './credits-fields';
import { fileLabels, MediaFields } from './media-fields';
import { ExtraFields, FormIcon, MainFields, panel } from './metadata-fields';
import { fileError, uploadAsset, uploadMedia, type AssetSlot, type Files, type FileSlot, type UploadState } from './media-upload';
import { PublishingFields } from './publishing-fields';
import { SeriesEpisodeFields } from './series-fields';

type Props = {
  kind: ContentKind; username?: string; genres: Option[];
  collections: Option[] | null;
  countries: string[]; languages: string[]; ageRatings: string[];
  available: { genres: boolean; catalog: boolean };
};
type Notice = { error: boolean; text: string };
const assetSlots: AssetSlot[] = ['poster', 'backdrop', 'trailer'];

function readForm(data: FormData, kind: ContentKind, genres: string[], credits: SelectedCredit[],
  access: FormInput['access']): FormInput {
  const text = (name: string) => String(data.get(name) ?? '');
  if (text('newActor').trim() || text('newDirector').trim()) {
    throw new Error('پیش از ذخیره، نام واردشده را با دکمه افزودن به فهرست اضافه کنید.');
  }
  return {
    kind, title: text('title'), synopsis: text('synopsis'), year: text('year'), score: text('score'),
    originalReleaseDate: text('originalReleaseDate'),
    ...(kind === 'series' && { series: {
      titleFa: text('titleFa'), shortSynopsis: text('shortSynopsis'), airingStatus: text('airingStatus'),
    } }),
    runtime: text('runtime'), country: data.getAll('country').map(String), language: data.getAll('language').map(String), ageRating: text('ageRating'),
    access, genres, credits: credits.map(credit => 'person' in credit
      ? { personId: credit.person.id, role: credit.role } : { name: credit.name, role: credit.role }),
  };
}

export function ContentForm({ kind, username, genres, collections, countries, languages, ageRatings, available }: Props) {
  const [selected, setSelected] = useState<string[]>([]);
  const [credits, setCredits] = useState<SelectedCredit[]>([]);
  const [files, setFiles] = useState<Files>({});
  const [errors, setErrors] = useState<Partial<Record<FileSlot, string>>>({});
  const [done, setDone] = useState<Partial<Record<FileSlot, boolean>>>({});
  const [access, setAccess] = useState<FormInput['access']>('free');
  const [dubbed, setDubbed] = useState(false);
  const [qualities, setQualities] = useState<PlaybackQuality[]>([]);
  const [pending, setPending] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [mode, setMode] = useState<PublicationMode | ''>('');
  const [collectionId, setCollectionId] = useState('');
  const [retry, setRetry] = useState<{ id: string; publication: PublicationChoice }>();
  const [notice, setNotice] = useState<Notice>();
  const [progress, setProgress] = useState('');
  const [seriesCounts, setSeriesCounts] = useState<SeriesCounts>({ seasons: 0, episodes: 0 });
  const [episodeLocked, setEpisodeLocked] = useState(false);
  const draftId = useRef<string | null>(null);
  const inFlight = useRef(false);
  const sessions = useRef<Partial<Record<'video' | 'subtitle', UploadState>>>({});
  const subtitleSource = useRef<string | undefined>(undefined);
  const [episodeIds, setEpisodeIds] = useState<string[]>([]);

  function addNextEpisode() {
    setFiles(previous => ({ ...previous, video: undefined, subtitle: undefined }));
    setDone(previous => ({ ...previous, video: false, subtitle: false }));
    setErrors(previous => ({ ...previous, video: undefined, subtitle: undefined }));
    setEpisodeLocked(false);
    sessions.current = {};
    subtitleSource.current = undefined;
  }

  function selectFile(slot: FileSlot, file: File | undefined) {
    const error = file ? fileError(slot, file) : null;
    setErrors(previous => ({ ...previous, [slot]: error ?? undefined }));
    if (error) return;
    setFiles(previous => ({ ...previous, [slot]: file }));
    setDone(previous => ({ ...previous, [slot]: false, ...(slot === 'subtitle' && { video: false }) }));
    if (slot === 'video' || slot === 'subtitle') delete sessions.current[slot];
    if (slot === 'subtitle') {
      subtitleSource.current = undefined;
      delete sessions.current.video;
    }
  }

  function changeDubbed(value: boolean) {
    setDubbed(value);
    delete sessions.current.video;
    setDone(previous => ({ ...previous, video: false }));
  }

  function toggleQuality(quality: PlaybackQuality) {
    delete sessions.current.video;
    setQualities(previous => previous.includes(quality) ? previous.filter(value => value !== quality) : [...previous, quality]);
  }

  async function finishPublication(id: string, publication: PublicationChoice) {
    setProgress('در حال ثبت محتوا…');
    setRetry({ id, publication });
    const result = await publishContent(id, publication);
    if (!result.uncertain) setRetry(undefined);
    if (result.error) throw new Error(result.error);
    setSubmitted(true);
    setNotice({ error: false, text: publication.mode === 'coming-soon'
      ? 'محتوا در بخش به‌زودی قرار گرفت.'
      : publication.mode === 'collection' ? 'محتوا منتشر و به کالکشن اضافه شد.' : 'محتوا منتشر شد.' });
  }

  async function save(formElement: HTMLFormElement, stageEpisode = false) {
    if (inFlight.current || submitted) return;
    let step = 'اطلاعات محتوا';
    setNotice(undefined);
    inFlight.current = true;
    setPending(true);
    try {
      if (retry) {
        step = 'ثبت محتوا';
        await finishPublication(retry.id, retry.publication);
        return;
      }
      if (!stageEpisode && !mode) throw new Error('روش انتشار را انتخاب کنید.');
      if (!stageEpisode && mode === 'collection' && !collections?.some(option => option.id === collectionId)) {
        throw new Error('یک کالکشن را انتخاب کنید.');
      }
      const publication: PublicationChoice | null = stageEpisode || !mode ? null
        : mode === 'collection' ? { mode, collectionId } : { mode };
      const form = new FormData(formElement);
      const input = readForm(form, kind, selected, credits, access);
      const data = catalogInput(input, publication);
      if (input.series) seriesInput(input.series);
      const episode = kind === 'series' && files.video
        ? episodeTarget(String(form.get('seasonNumber') ?? ''), String(form.get('episodeNumber') ?? '')) : undefined;
      if (files.video && !qualities.length) throw new Error('دست‌کم یک کیفیت را برای ویدیو انتخاب کنید.');
      if (files.video && !dubbed && !files.subtitle) throw new Error('برای ویدیوی زبان اصلی، فایل زیرنویس فارسی SRT را انتخاب کنید.');
      setProgress('در حال ذخیره پیش‌نویس…');
      const saved = await saveContentDraft(input, draftId.current, publication);
      draftId.current = saved.id;
      if (saved.error || !saved.id) throw new Error(saved.error ?? 'شناسه پیش‌نویس دریافت نشد.');
      const id = saved.id;
      for (const slot of assetSlots) {
        const file = files[slot];
        if (!file || done[slot]) continue;
        step = fileLabels[slot];
        setProgress('در حال بارگذاری ' + step + '…');
        await uploadAsset(slot, id, file);
        setDone(previous => ({ ...previous, [slot]: true }));
      }
      let playableId = id;
      if (episode) {
        step = 'فصل و قسمت';
        setProgress('در حال ذخیره فصل و قسمت…');
        const prepared = await prepareSeriesEpisode(id, episode, access, data.runtimeMinutes);
        if (!prepared.result) throw new Error(prepared.error);
        setEpisodeLocked(true);
        setSeriesCounts(prepared.result.counts);
        playableId = prepared.result.id;
      }
      let completedEpisodes = episodeIds;
      if (files.video && !done.video) {
        if (!dubbed && files.subtitle && !subtitleSource.current) {
          step = fileLabels.subtitle;
          setProgress('در حال بارگذاری ' + step + '…');
          subtitleSource.current = await uploadMedia(playableId, files.subtitle, 'subtitle', undefined, sessions.current.subtitle,
            value => { sessions.current.subtitle = value; }, value => setProgress(step + ' ' + value + '٪'));
          setDone(previous => ({ ...previous, subtitle: true }));
        }
        step = 'ویدیو';
        setProgress('در حال بارگذاری ویدیو…');
        await uploadMedia(playableId, files.video, dubbed ? 'persian_dubbed' : 'original_fa_burned',
          dubbed ? undefined : subtitleSource.current, sessions.current.video,
          value => { sessions.current.video = value; }, value => setProgress(step + ' ' + value + '٪'), qualities);
        if (episode && !episodeIds.includes(playableId)) {
          completedEpisodes = [...episodeIds, playableId];
          setEpisodeIds(completedEpisodes);
        }
        setDone(previous => ({ ...previous, video: true }));
      }
      if (publication) {
        step = 'ثبت محتوا';
        await finishPublication(id, completedEpisodes.length ? { ...publication, episodeIds: completedEpisodes } : publication);
      } else {
        setNotice({ error: false, text: 'قسمت به پیش‌نویس سریال اضافه شد.' });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'درخواست انجام نشد.';
      setNotice({ error: true, text: step + ' — ' + message });
    } finally {
      inFlight.current = false;
      setPending(false);
      setProgress('');
    }
  }

  const fieldsDisabled = pending || submitted || !!retry;
  return <div className="min-w-0 pb-12">
    {username && <header className="account"><span className="avatar"><Icon name="user" /></span><bdi>{username}</bdi></header>}
    <h1 className="flex items-center gap-4 text-xl! font-medium! sm:gap-6 sm:text-2xl!"><FormIcon name="plus" />اضافه کردن محتوا</h1>
    <nav aria-label="نوع محتوا" className="mt-8 flex gap-5 sm:mt-10">
      {([['movie', 'فیلم'], ['series', 'سریال']] as const).map(([tab, label]) => <Link key={tab}
        href={tab === 'movie' ? '/add-content' : '/add-content?kind=series'} aria-current={kind === tab ? 'page' : undefined}
        aria-disabled={pending || !!retry || undefined} tabIndex={pending || retry ? -1 : undefined} onClick={event => {
          if (pending || retry) event.preventDefault();
        }}
        className={'rounded-lg px-4 py-2 text-base ' + (kind === tab ? 'bg-[#702bc7]' : 'hover:bg-white/10')}>{label}</Link>)}
    </nav>

    <form onSubmit={event => {
      event.preventDefault();
      void save(event.currentTarget);
    }} className="mt-10 grid min-w-0 gap-6 lg:gap-10">
      <fieldset disabled={fieldsDisabled} className="m-0 min-w-0 border-0 p-0">
        <MainFields kind={kind} genres={genres} selected={selected} onGenres={setSelected}
          ageRatings={ageRatings} genresAvailable={available.genres} />
      </fieldset>
      <div className={panel + ' grid gap-8 sm:gap-12'}>
        <fieldset disabled={fieldsDisabled} className="m-0 grid min-w-0 gap-8 border-0 p-0 sm:gap-12">
          <ExtraFields kind={kind} countries={countries} languages={languages} dubbed={dubbed}
            onDubbed={changeDubbed} catalogAvailable={available.catalog} seriesCounts={seriesCounts} />
          <MediaFields dubbed={dubbed} access={access} onAccess={setAccess} files={files}
            done={done} onFile={selectFile} errors={errors} qualities={qualities} onQuality={toggleQuality}
            episodeFields={kind === 'series' && (files.video || episodeLocked) && <div className="grid min-w-0 gap-4">
              <SeriesEpisodeFields locked={episodeLocked} />
              {done.video ? episodeIds.length < 100 && (
                <button type="button" onClick={addNextEpisode}
                  className="min-h-11 w-fit rounded-lg border border-white/60 bg-transparent px-4 enabled:cursor-pointer">
                  افزودن قسمت دیگر
                </button>
              ) : files.video && (
                <button type="button" onClick={event => {
                  if (event.currentTarget.form) void save(event.currentTarget.form, true);
                }}
                  className="min-h-11 w-fit rounded-lg border border-white/60 bg-transparent px-4 enabled:cursor-pointer">
                  ذخیره قسمت
                </button>
              )}
            </div>}>
            <CreditsFields credits={credits} onChange={setCredits} />
          </MediaFields>
          <PublishingFields mode={mode} onMode={setMode} collections={collections} collectionId={collectionId}
            onCollection={setCollectionId} />
        </fieldset>
        {(notice || progress) && <p role={notice?.error ? 'alert' : 'status'} className={notice?.error ? 'text-sm text-red-300' : 'text-sm text-white/80'}>
          {progress || notice?.text}
        </p>}
        <div className="flex flex-wrap justify-end gap-4">
          <button type="submit" disabled={pending || submitted}
            className="min-h-14 flex-1 rounded-xl border-0 bg-[#5830e5] px-5 enabled:cursor-pointer disabled:opacity-55 sm:flex-none sm:px-12">
            {retry ? 'تلاش دوباره برای ثبت' : 'ثبت محتوا'}
          </button>
        </div>
      </div>
    </form>
  </div>;
}
