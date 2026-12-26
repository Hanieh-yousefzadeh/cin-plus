import { loadHomepage } from '../homepage/api';
import { Artwork } from '../homepage/artwork';

export async function AuthPosters() {
  const homepage = await loadHomepage();
  const cards = [...(homepage?.slider ?? []), ...(homepage?.recommendations ?? [])]
    .filter((item, index, list) => item.imageKey && list.findIndex(other => other.id === item.id) === index).slice(0, 5);
  return <div className="auth-posters" aria-label="فیلم‌های سین‌پلاس">{cards.map(item => <div key={item.id} tabIndex={0} aria-label={item.title}>
    <Artwork src={'/assets/items/' + item.id} sizes="160px" />
  </div>)}</div>;
}
