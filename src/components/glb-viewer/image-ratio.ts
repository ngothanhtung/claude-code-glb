"use client";

import { useEffect, useState } from "react";

/** width / height of an image once it has loaded (null while loading, without a url, or if it fails). */
export function useImageRatio(url: string | null | undefined): number | null {
  const [loaded, setLoaded] = useState<{ url: string; ratio: number | null } | null>(null);

  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      const ok = img.naturalWidth > 0 && img.naturalHeight > 0;
      setLoaded({ url, ratio: ok ? img.naturalWidth / img.naturalHeight : null });
    };
    img.onerror = () => !cancelled && setLoaded({ url, ratio: null });
    img.src = url;
    return () => {
      cancelled = true;
    };
  }, [url]);

  return url && loaded?.url === url ? loaded.ratio : null;
}
