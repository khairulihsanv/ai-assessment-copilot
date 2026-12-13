"use client";

import { useEffect, useState } from "react";

/**
 * The page's query string, read after the first render (null until then).
 *
 * `useSearchParams` in a statically rendered page makes Next skip the component on the server:
 * the HTML then held an empty card and the login/register form only appeared once JavaScript ran
 * (Lighthouse mobile: LCP 3.0 s, layout shift 0.29). Reading the URL after mount keeps the form in
 * the static HTML; only the notices that depend on the URL appear a moment later.
 */
export function useQueryParams(): URLSearchParams | null {
  const [params, setParams] = useState<URLSearchParams | null>(null);
  useEffect(() => {
    setParams(new URLSearchParams(window.location.search));
  }, []);
  return params;
}
