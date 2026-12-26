import Script from "next/script";

/** Set in production only, so previews and local work are not counted. */
const enabled = Boolean(process.env.NEXT_PUBLIC_PLAUSIBLE_DOMAIN);
/** This site's own script, from Plausible > Site settings > Site installation. It is public. */
const SCRIPT = "https://plausible.io/js/pa-HmThQrMRHf-JqnV1SYiN0.js";
/**
 * Page addresses can hold sign-in codes or a searched email, so only campaign tags are kept.
 * Admin pages are not counted. Written as plain browser code because it runs before React.
 */
const CLEAN_ADDRESS = `function(event){
  var page=new URL(event.u);
  if(/^\\/admin(\\/|$)/.test(page.pathname))return null;
  Array.from(page.searchParams.keys()).forEach(function(key){if(!/^(utm_[a-z]+|ref|source)$/.test(key))page.searchParams.delete(key)});
  page.hash="";
  event.u=page.href;
  return event;
}`;
/** Plausible's own starter code. It also keeps events sent before the script has loaded. */
const START = `window.plausible=window.plausible||function(){(plausible.q=plausible.q||[]).push(arguments)},plausible.init=plausible.init||function(i){plausible.o=i||{}};plausible.init({transformRequest:${CLEAN_ADDRESS}})`;

/** Cookieless analytics. */
export function PlausibleAnalytics() {
  if (!enabled) return null;
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: START }} />
      <Script src={SCRIPT} strategy="afterInteractive" />
    </>
  );
}
