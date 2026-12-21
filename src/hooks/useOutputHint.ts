import { useCallback, useRef, useState } from 'react';

const key = 'fractalpark.output-hint.v1';

export function useOutputHint() {
  const consumed = useRef(false);
  const [visible, setVisible] = useState(false);

  const offer = useCallback(() => {
    if (consumed.current) return;
    try {
      if (sessionStorage.getItem(key)) return;
    } catch { /* A tab with storage disabled uses component memory. */ }
    setVisible(true);
  }, []);

  const remember = useCallback(() => {
    consumed.current = true;
    try { sessionStorage.setItem(key, '1'); } catch { /* Keep the in-memory flag. */ }
  }, []);

  const dismiss = useCallback(() => {
    remember();
    setVisible(false);
  }, [remember]);

  return { visible, offer, remember, dismiss };
}
