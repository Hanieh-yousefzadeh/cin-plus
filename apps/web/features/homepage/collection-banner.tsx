import Image from 'next/image';
import Link from 'next/link';
import { homepageCollections } from '../../../../shared/homepage-collections';
import galaxy from '../../public/collections/marvel/galaxy.jpg';
import shadow from '../../public/collections/marvel/shadow.png';
import scarletWitch from '../../public/collections/marvel/scarlet-witch.png';
import deadpool from '../../public/collections/marvel/deadpool.png';
import doctorStrange from '../../public/collections/marvel/doctor-strange.png';
import catwoman from '../../public/collections/marvel/catwoman.png';
import batman from '../../public/collections/marvel/batman.png';
import hulk from '../../public/collections/marvel/hulk.png';
import spiderMan from '../../public/collections/marvel/spider-man.png';
import theFlash from '../../public/collections/marvel/the-flash.png';
import wonderWoman from '../../public/collections/marvel/wonder-woman.png';
import superman from '../../public/collections/marvel/superman.png';
import captainAmerica from '../../public/collections/marvel/captain-america.png';
import blackWidow from '../../public/collections/marvel/black-widow.png';
import vision from '../../public/collections/marvel/vision.png';
import guardians from '../../public/collections/marvel/guardians.png';
import marvelStudios from '../../public/collections/marvel/marvel-studios.png';
import ironMan from '../../public/collections/marvel/iron-man.png';
import hawkeye from '../../public/collections/marvel/hawkeye.png';
import thor from '../../public/collections/marvel/thor.png';
import blackPanther from '../../public/collections/marvel/black-panther.png';
import './collection-banner.css';

// Coordinates use a 720 × 560 artwork canvas. Array order sets the overlap.
const layers = [
  { artwork: scarletWitch, position: [54, -55], width: 549 },
  { artwork: deadpool, position: [393, 37], width: 220 },
  { artwork: doctorStrange, position: [134, 90], width: 258 },
  { artwork: catwoman, position: [20, 125], width: 248 },
  { artwork: batman, position: [-46, 121], width: 229 },
  { artwork: hulk, position: [288, 108], width: 238 },
  { artwork: spiderMan, position: [187, 116], width: 290 },
  { artwork: theFlash, position: [142, 154], width: 197 },
  { artwork: wonderWoman, position: [484, 137], width: 310 },
  { artwork: superman, position: [345, 174], width: 249 },
  { artwork: captainAmerica, position: [440, 121], width: 229 },
  { artwork: blackWidow, position: [68, 195], width: 193 },
  { artwork: vision, position: [-71, 234], width: 248 },
  { artwork: guardians, position: [158, 192], width: 222 },
  { artwork: marvelStudios, position: [139, 197], width: 411 },
  { artwork: ironMan, position: [-5, 202], width: 242 },
  { artwork: hawkeye, position: [466, 201], width: 238 },
  { artwork: thor, position: [224, 256], width: 253 },
  { artwork: blackPanther, position: [497, 284], width: 249 },
] as const;

const heading = 'دنیای مارول؛ جایی که قهرمانان';
const headingSecondLine = 'زاده می‌شوند';
const description = 'قهرمانان محبوبتان را در بزرگ‌ترین ماجراجویی‌های سینمایی دنبال کنید.';

export function CollectionBanner({ standalone = false, image, preview = false }: {
  standalone?: boolean; image?: string; preview?: boolean;
}) {
  const cta = 'مشاهده کالکشن مارول';
  const Heading = standalone ? 'h1' : 'h2';
  return (
    <section className="collection-banner" data-banner-preview={preview || undefined} aria-label={`${heading} ${headingSecondLine}`} lang="fa" dir="rtl">
      <div className="collection-banner-card mx-auto max-w-7xl">
        <div className="collection-banner-surface" aria-hidden="true">
          <Image src={galaxy} alt=""
            className="collection-banner-galaxy" unoptimized />
        </div>
        <div className="collection-banner-collage" aria-hidden="true">
          {image ? <Image src={image} alt="" fill sizes="(min-width: 768px) 45vw, 100vw" className="object-contain" unoptimized /> : <>
          <Image src={shadow} alt=""
            className="collection-banner-shadow" unoptimized />
          {layers.map(({ artwork, position, width }) => (
            <Image key={artwork.src} src={artwork} alt="" unoptimized
              style={{
                left: `${position[0] / 720 * 100}%`,
                top: `${position[1] / 560 * 100}%`,
                width: `${width / 720 * 100}%`,
              }} />
          ))}
          </>}
        </div>
        <div className="collection-banner-copy text-right">
          <Heading>{heading}{' '}<span className="xl:block">{headingSecondLine}</span></Heading>
          <p>{description}</p>
          {!standalone && (preview
            ? <span className="collection-banner-cta">{cta}</span>
            : <Link className="collection-banner-cta" href={'/collections/' + homepageCollections.marvel}>{cta}</Link>)}
        </div>
      </div>
    </section>
  );
}
