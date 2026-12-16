/**
 * Updates the stamina bar from an authoritative player snapshot.
 *
 * @example
 * updateStaminaMeter(progressElement, 50, 2.5);
 */
export function updateStaminaMeter(
  element: Pick<HTMLProgressElement, "value" | "dataset">,
  stamina: number,
  exhaustion: number,
) {
  element.value = stamina;
  const exhausted = String(exhaustion > 0);
  if (element.dataset.exhausted !== exhausted) element.dataset.exhausted = exhausted;
}
