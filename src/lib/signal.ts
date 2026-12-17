/** The value signals shared clients need. Hosts decide how a write triggers rendering. */
export type SignalFactory = <T>(initial: T) => [() => T, (next: T | ((current: T) => T)) => void];

export function createHostSignalFactory(onChange: () => void): SignalFactory {
  return <T>(value: T) => [
    () => value,
    (next: T | ((current: T) => T)) => {
      const updated = typeof next === "function" ? (next as (current: T) => T)(value) : next;
      if (updated === value) return;
      value = updated;
      onChange();
    },
  ];
}
