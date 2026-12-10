export function browserLoginPolicy(userAgent = navigator.userAgent, framed = window.self !== window.top) {
  const mobile = /Android|iPhone|iPad|iPod/i.test(userAgent) || (/Macintosh/.test(userAgent) && navigator.maxTouchPoints > 1);
  const embedded = /Instagram|FBAN|FBAV|FB_IAB|TikTok|Bytedance|musical_ly|\bLine\/|WhatsApp|; wv\)|\bwv\b|WebView/i.test(userAgent) ||
    (/iPhone|iPad|iPod/i.test(userAgent) && /AppleWebKit/i.test(userAgent) && !/Safari|CriOS|FxiOS|EdgiOS|OPiOS/i.test(userAgent));
  return { blocked: framed || embedded, mobile };
}
export function publicAppUrl() { return `${window.location.origin}/login`; }
