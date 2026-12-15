import { PLAYER_SKINS, type PlayerSkin } from "../shared/playerSkins";
import { playerPortraits } from "./playerSkins";

function characterName(skin: PlayerSkin) {
  return skin
    .split("-")
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(" ");
}

function CharacterArtwork({ skin }: { skin: PlayerSkin }) {
  return (
    <img
      alt=""
      className="block h-full w-full object-contain"
      src={playerPortraits[skin]}
      width={256}
      height={256}
    />
  );
}

export function PlayerPortrait({ skin = PLAYER_SKINS[0] }: { skin?: PlayerSkin }) {
  const name = characterName(skin);
  return (
    <span
      role="img"
      aria-label={name}
      title={name}
      className="block h-11 w-11 shrink-0 rounded-lg border border-zinc-700 bg-zinc-900 p-0.5"
    >
      <CharacterArtwork skin={skin} />
    </span>
  );
}

export function CharacterPicker({
  selected = PLAYER_SKINS[0],
  disabled,
  onSelect,
}: {
  selected?: PlayerSkin;
  disabled: boolean;
  onSelect: (skin: PlayerSkin) => void;
}) {
  return (
    <fieldset disabled={disabled} className="min-w-0">
      <legend className="mb-2 text-xs font-medium text-zinc-400">Your character</legend>
      <div className="grid grid-cols-5 gap-2">
        {PLAYER_SKINS.map((skin) => {
          const name = characterName(skin);
          return (
            <button
              key={skin}
              type="button"
              aria-pressed={skin === selected}
              title={name}
              onClick={() => {
                if (skin !== selected) onSelect(skin);
              }}
              className={`aspect-square cursor-pointer rounded-lg border p-1 transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-400 disabled:cursor-not-allowed disabled:opacity-50 ${
                skin === selected
                  ? "border-red-500 bg-red-500/15 ring-2 ring-red-500/50"
                  : "border-zinc-700 bg-zinc-900 hover:border-zinc-500 hover:bg-zinc-800"
              }`}
            >
              <CharacterArtwork skin={skin} />
              <span className="sr-only">{name}</span>
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
