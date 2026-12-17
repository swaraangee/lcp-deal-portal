/**
 * Entrance choreography, decided before first paint by an inline <head> script (no hydration flicker):
 *  - html[data-login-intro]: first visit to /login in this browser session → brand, card and fields rise in.
 *  - html[data-reveal]: first entry into the portal this session, or the load right after signing in →
 *    a ~600ms monogram + progress sweep that lifts away while the sidebar, header and cards stagger in.
 * Both are tracked in sessionStorage, so internal navigation and reloads never replay them, and both are skipped
 * entirely under prefers-reduced-motion. The attributes are removed once the animations are over.
 */
export const LOGIN_REVEAL_KEY = "lcp.reveal"; // set by the login form right before it enters the portal

export const revealScript = `(function(){try{var r=document.documentElement,s=sessionStorage;if(window.matchMedia("(prefers-reduced-motion: reduce)").matches)return;var login=location.pathname.indexOf("/login")===0;var a=null;if(login){if(!s.getItem("lcp.loginIntro")){s.setItem("lcp.loginIntro","1");a="data-login-intro";}}else if(s.getItem("${LOGIN_REVEAL_KEY}")||!s.getItem("lcp.entered")){s.removeItem("${LOGIN_REVEAL_KEY}");a="data-reveal";}if(!login)s.setItem("lcp.entered","1");if(a){r.setAttribute(a,"");setTimeout(function(){r.removeAttribute(a);},1600);}}catch(e){}})();`;

/** Full-screen curtain shown only while html[data-reveal] is set (display: none otherwise). */
export function RevealCurtain() {
  return (
    <div className="reveal-curtain" aria-hidden>
      <div className="reveal-mark">
        <svg width="34" height="36" viewBox="0 0 26 28" className="text-logo">
          <rect x="1" y="0" width="7" height="22" fill="currentColor" />
          <rect x="1" y="22" width="7" height="6" className="fill-faint" />
          <path d="M10 28 V22 H18 a7 6 0 0 1 7 6 Z" fill="currentColor" />
        </svg>
        <div className="leading-tight">
          <div className="font-serif text-[21px] font-medium tracking-tight text-ink">Legacy</div>
          <div className="text-[10px] font-medium uppercase tracking-[0.16em] text-muted">Capital Partners</div>
        </div>
      </div>
      <div className="reveal-track">
        <div className="reveal-bar" />
      </div>
    </div>
  );
}
