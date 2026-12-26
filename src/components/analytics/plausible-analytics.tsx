import Script from "next/script";

const domain = process.env.NEXT_PUBLIC_PLAUSIBLE_DOMAIN;
/** Keeps events sent before the script has loaded; Plausible sends them on once it has. */
const QUEUE = "window.plausible=window.plausible||function(){(window.plausible.q=window.plausible.q||[]).push(arguments)}";

/** Cookieless analytics. Off unless the site's domain is set. */
export function PlausibleAnalytics() {
  if (!domain) return null;
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: QUEUE }} />
      <Script src="https://plausible.io/js/script.js" data-domain={domain} strategy="afterInteractive" />
    </>
  );
}
