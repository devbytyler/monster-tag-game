import { modSprites } from "./modAppearance";
import { CountBadge } from "./CountBadge";

export function HealthHearts({ health }: { health: number }) {
  return (
    <div role="img" aria-label={`Health: ${health}`} className="relative m-1 size-5 shrink-0">
      {health > 0 && (
        <>
          <img
            src={modSprites.life}
            alt=""
            className="size-5"
            style={health < 1 ? { clipPath: `inset(0 ${(1 - health) * 100}% 0 0)` } : undefined}
          />
          {health !== 1 && <CountBadge count={health} />}
        </>
      )}
    </div>
  );
}
