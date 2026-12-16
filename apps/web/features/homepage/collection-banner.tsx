import Image from 'next/image';
import Link from 'next/link';
import './collection-banner.css';

const assetRoot = '/collections/marvel';

// Coordinates use a 720 × 560 artwork canvas. Array order sets the overlap.
const layers = [
  { name: 'scarlet-witch', size: [466,600], position: [54, -55], width: 549 },
  { name: 'deadpool', size: [179,318], position: [393, 37], width: 220 },
  { name: 'doctor-strange', size: [207,263], position: [134, 90], width: 258 },
  { name: 'catwoman', size: [198,318], position: [20, 125], width: 248 },
  { name: 'batman', size: [179,318], position: [-46, 121], width: 229 },
  { name: 'hulk', size: [191,318], position: [288, 108], width: 238 },
  { name: 'spider-man', size: [232,319], position: [187, 116], width: 290 },
  { name: 'the-flash', size: [166,318], position: [142, 154], width: 197 },
  { name: 'wonder-woman', size: [254,318], position: [484, 137], width: 310 },
  { name: 'superman', size: [192,342], position: [345, 174], width: 249 },
  { name: 'captain-america', size: [182,351], position: [440, 121], width: 229 },
  { name: 'black-widow', size: [159,308], position: [68, 195], width: 193 },
  { name: 'vision', size: [199,288], position: [-71, 234], width: 248 },
  { name: 'guardians', size: [178,327], position: [158, 192], width: 222 },
  { name: 'marvel-studios', size: [330,123], position: [139, 197], width: 411 },
  { name: 'iron-man', size: [179,318], position: [-5, 202], width: 242 },
  { name: 'hawkeye', size: [182,318], position: [466, 201], width: 238 },
  { name: 'thor', size: [198,254], position: [224, 256], width: 253 },
  { name: 'black-panther', size: [203,284], position: [497, 284], width: 249 },
] as const;

const heading = 'دنیای مارول؛ جایی که قهرمانان';
const headingSecondLine = 'زاده می‌شوند';
const description = 'قهرمانان محبوبتان را در بزرگ‌ترین ماجراجویی‌های سینمایی دنبال کنید.';

export function CollectionBanner({ standalone = false }: { standalone?: boolean }) {
  const Heading = standalone ? 'h1' : 'h2';
  return (
    <section className="collection-banner" aria-label={`${heading} ${headingSecondLine}`} lang="fa" dir="rtl">
      <div className="collection-banner-card mx-auto max-w-7xl">
        <div className="collection-banner-surface" aria-hidden="true">
          <Image src={`${assetRoot}/galaxy.jpg`} alt="" width={640} height={1280}
            className="collection-banner-galaxy" unoptimized />
        </div>
        <div className="collection-banner-collage" aria-hidden="true">
          <Image src={`${assetRoot}/shadow.png`} alt="" width={665} height={528}
            className="collection-banner-shadow" unoptimized />
          {layers.map(({ name, size, position, width }) => (
            <Image key={name} src={`${assetRoot}/${name}.png`} alt=""
              width={size[0]} height={size[1]} unoptimized
              style={{
                left: `${position[0] / 720 * 100}%`,
                top: `${position[1] / 560 * 100}%`,
                width: `${width / 720 * 100}%`,
              }} />
          ))}
        </div>
        <div className="collection-banner-copy text-right">
          <Heading>{heading}{' '}<span className="xl:block">{headingSecondLine}</span></Heading>
          <p>{description}</p>
          {!standalone && <Link className="collection-banner-cta" href="/collections/marvel">مشاهده کالکشن مارول</Link>}
        </div>
      </div>
    </section>
  );
}
