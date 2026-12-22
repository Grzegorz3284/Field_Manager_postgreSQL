import { useEffect, useState } from "react";

/** Opóźnienie wyszukiwania (jak 300 ms w starej aplikacji). */
export function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const h = setTimeout(() => setV(value), ms);
    return () => clearTimeout(h);
  }, [value, ms]);
  return v;
}
