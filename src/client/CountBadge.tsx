export function CountBadge({ count }: { count: number }) {
  return (
    <span
      aria-hidden="true"
      className="absolute -right-2 -top-1 rounded bg-zinc-700 px-0.5 text-[10px] font-bold leading-none text-white"
    >
      {count}×
    </span>
  );
}
