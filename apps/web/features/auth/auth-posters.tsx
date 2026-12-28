import { loadHomepage } from '../homepage/api';
import { Artwork } from '../homepage/artwork';

export async function AuthPosters() {
  const homepage = await loadHomepage();
  const posters = (homepage?.recommendations ?? []).filter(item => item.imageKey);
  const cards = posters.filter((item, index) => posters.findIndex(other => other.id === item.id) === index).slice(0, 5);
  if (!cards.length) return null;

  return (
    <div className="auth-posters" aria-label="فیلم‌های سین‌پلاس">
      {cards.map(item => (
        <div key={item.id} tabIndex={0} aria-label={item.title}>
          <Artwork src={'/assets/items/' + item.id} sizes="175px" />
        </div>
      ))}
    </div>
  );
}
