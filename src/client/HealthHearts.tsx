import { modSprites } from "./modAppearance";

const MAX_DISPLAYED_HEARTS = 50;

export function HealthHearts({ health }: { health: number }) {
  const compact = health > MAX_DISPLAYED_HEARTS;
  const count = compact ? 1 : Math.ceil(health);

  return (
    <div role="img" aria-label={`Health: ${health}`} className="flex flex-wrap items-center gap-1">
      {Array.from({ length: count }, (_, index) => {
        const fraction = Math.min(1, health - index);
        return (
          <img
            key={index}
            src={modSprites.life}
            alt=""
            className="size-5"
            style={
              !compact && fraction < 1
                ? { clipPath: `inset(0 ${(1 - fraction) * 100}% 0 0)` }
                : undefined
            }
          />
        );
      })}
      {compact && <span aria-hidden="true">× {health}</span>}
    </div>
  );
}
