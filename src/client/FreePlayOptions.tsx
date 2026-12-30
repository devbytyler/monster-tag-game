import type { FreePlaySettings } from "../shared/freePlaySettings";

type Option = [value: number | null, label: string];

const every = (seconds: number): Option => [seconds, `Every ${seconds}s`];

const FIELDS: { key: keyof FreePlaySettings; label: string; options: Option[] }[] = [
  {
    key: "rounds",
    label: "Number of rounds",
    options: [1, 3, 5, 10].map((count) => [count, String(count)]),
  },
  {
    key: "duration",
    label: "Round duration",
    options: [
      [null, "No limit"],
      ...[15, 30, 45, 60, 120].map((seconds): Option => [seconds, `${seconds}s`]),
    ],
  },
  {
    key: "modInterval",
    label: "Mod spawn rate",
    options: [[null, "Off"], ...[8, 4, 2, 1].map(every)],
  },
  {
    key: "enemyInterval",
    label: "Enemy spawn rate",
    options: [[null, "One enemy only"], ...[20, 12, 6, 3].map(every)],
  },
  {
    key: "enemyAcceleration",
    label: "Enemy acceleration",
    options: [
      [0, "None"],
      ...[1, 2, 5, 10].map((percent): Option => [percent, `+${percent}% per second`]),
    ],
  },
  {
    key: "enemyVelocity",
    label: "Enemy velocity",
    options: [
      [10, "Very slow"],
      [30, "Slow"],
      [75, "Normal"],
      [100, "Fast"],
      [150, "Very fast"],
    ],
  },
];

export function FreePlayOptions({
  settings,
  disabled,
  onChange,
}: {
  settings: FreePlaySettings;
  disabled: boolean;
  onChange: (settings: FreePlaySettings) => void;
}) {
  return (
    <fieldset disabled={disabled} className="grid grid-cols-2 items-end gap-3">
      <legend className="sr-only">Free Play settings</legend>
      {FIELDS.map(({ key, label, options }) => (
        <label key={key} className="block space-y-1 text-sm text-zinc-300">
          <span>{label}</span>
          <select
            className="select h-11 w-full rounded-lg border border-zinc-700 bg-zinc-950 pl-3 text-zinc-100 disabled:cursor-not-allowed disabled:opacity-50"
            value={String(settings[key])}
            onChange={(event) => {
              const value = event.target.value;
              onChange({ ...settings, [key]: value === "null" ? null : Number(value) });
            }}
          >
            {options.map(([value, text]) => (
              <option key={String(value)} value={String(value)}>
                {text}
              </option>
            ))}
          </select>
        </label>
      ))}
    </fieldset>
  );
}
