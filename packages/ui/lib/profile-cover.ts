// The mobile account cover is shared by the web background and native SvgXml.
export const profileCover = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 200" preserveAspectRatio="xMidYMid slice">
  <defs>
    <linearGradient id="sky" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop stop-color="#514273"/><stop offset=".34" stop-color="#dc7169"/><stop offset=".64" stop-color="#ffb961"/><stop offset="1" stop-color="#ffdb91"/>
    </linearGradient>
    <radialGradient id="glow"><stop stop-color="#ffed9a"/><stop offset=".5" stop-color="#ffae53" stop-opacity=".65"/><stop offset="1" stop-color="#ff8945" stop-opacity="0"/></radialGradient>
  </defs>
  <path fill="url(#sky)" d="M0 0h400v200H0z"/>
  <circle fill="url(#glow)" cx="99" cy="97" r="132"/>
  <circle fill="#fff2b3" cx="99" cy="97" r="26"/>
  <path fill="#ffdda0" opacity=".48" d="M0 71l37-4 24 4 77 3H0zM126 93l43-4 23-6 47 7 61 4zM236 57l48-5 21-5 24 6 71 4zM37 103l55-4 38 3 26 2z"/>
  <path fill="#fff1d2" opacity=".8" d="M54 38h2v2h-2zM172 17h2v2h-2zM266 30h2v2h-2zM323 12h2v2h-2zM127 45h1v1h-1zM214 37h1v1h-1z"/>
  <path fill="none" stroke="#673c52" stroke-linecap="round" stroke-width="1.8" d="M184 62q6-1 10 4 3-6 11-7m7-9q4-1 7 3 3-4 7-4m-59 24q4-1 7 2 2-4 6-4"/>
  <path fill="#d57357" d="M0 102l27-9 44 19 28 6 49-12 35-9 31 10 31-3 44-21 14 4 37-17 60 17v113H0z"/>
  <path fill="#a94f50" d="M0 83l30 10 19 17 51 17 52-7 17 6 46-12 39 4 43-22 26 2 77-26v128H0z"/>
  <path fill="#743d51" d="M0 107l22-1 61 31 55 10 58-13 57 4 68-26 29-2 50-23v113H0z"/>
  <path fill="#442e49" d="M0 117l38 11 45 25 92 12 83-7 83-35 17 1 42-20v96H0z"/>
  <path fill="#282139" d="M0 139l53 17 50 27 104 6 65-11 74-30 54-22v74H0z"/>
</svg>`;
