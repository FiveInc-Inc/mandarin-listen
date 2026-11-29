/**
 * MandarinListen — In-App Browser (LINE / FB / IG / WeChat) Detection & External Redirect Helper
 */

export function detectInAppBrowser(ua = "") {
  const s = String(ua || "");
  const isAndroid = /Android/i.test(s);
  const isIOS = /iPhone|iPad|iPod/i.test(s);

  let app = null;
  if (/Line\//i.test(s)) app = "line";
  else if (/FBAN|FBAV|FB_IAB/i.test(s)) app = "facebook";
  else if (/Instagram/i.test(s)) app = "instagram";
  else if (/MicroMessenger/i.test(s)) app = "wechat";

  return {
    isInApp: app !== null,
    app,
    isAndroid,
    isIOS,
  };
}

export function buildLineShareUrl(rawUrl) {
  const url = new URL(rawUrl);
  url.searchParams.set("openExternalBrowser", "1");
  return url.toString();
}

export function buildAndroidIntentUrl(rawUrl) {
  const url = new URL(rawUrl);
  url.searchParams.delete("openExternalBrowser");
  const cleanUrl = url.toString();
  const hostPath = `${url.host}${url.pathname}${url.search}${url.hash}`;
  const fallback = encodeURIComponent(cleanUrl);
  return `intent://${hostPath}#Intent;scheme=https;action=android.intent.action.VIEW;category=android.intent.category.BROWSABLE;S.browser_fallback_url=${fallback};end`;
}
