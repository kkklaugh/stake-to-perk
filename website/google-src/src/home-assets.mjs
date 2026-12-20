import {readFileSync} from 'node:fs';

function change(html,before,after) {
  if(html.split(before).length!==2)throw Error('Missing or ambiguous homepage marker '+before);
  return html.replace(before,()=>after);
}

export function updateHomeAssets(assets) {
  const mark = `<span class="home-unlock-mark" aria-hidden="true"><i></i><i></i></span>`;
  const homepageLink=`<a class="primary home-google" href="/demo-google" lang="en">Google Wallet Preprod<svg class="home-preprod-arrow" aria-hidden="true" focusable="false" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14m-6-6 6 6-6 6"/></svg></a>`;
  const unlockLink=`<a class="primary home-unlock" href="/member-gate">Try Membership Unlock${mark}</a>`;
  const html = assets['/index.html'];
  let homepage=Buffer.from(html.base64,'base64').toString();
  homepage=change(homepage,'<body>','<body class="home-roll">');
  homepage=change(homepage,'<header class="nav wrap">','<div class="home-topbar"><header class="nav wrap">');
  homepage=change(homepage,'</header>\n<main','</header></div>\n<main');
  homepage=change(homepage,'</head>','<link rel="stylesheet" href="/home-scroll.css"><script type="module" src="/home-scroll.mjs"></script></head>');
  homepage=change(homepage,'<div class="actions"><a class="primary dyad-action" href="/demo"',
    '<div class="actions"><div class="home-cta-pair">'+homepageLink+unlockLink+'</div><a class="secondary dyad-action home-extension" href="/demo"');
  homepage=change(homepage,
    '<a class="secondary" href="/practice">Try without a wallet</a><a class="secondary" href="#watch">Watch the demo</a>',
    '<div class="home-quicklinks"><a href="/practice">Try without a wallet</a><a href="#watch">Watch the demo</a></div>');

  const revealTargets=[
    /<div class="sectiontitle">/g, /<video controls/g, /<p class="fine">/g,
    /<h2 id="rights-heading">/g, /<article>/g, /<div class="guide-grid">/g,
    /<div class="api-sample(?: access-entry)?">/g,
    /<li><a href="https:\/\/preprod\.cardanoscan\.io\/transaction\//g,
    /<header class="dyad-roadmap-intro">/g, /<li class="dyad-stage(?: dyad-stage-active)?">/g,
    /<div class="dyad-vision">/g,
  ];
  for(const pattern of revealTargets){
    homepage=homepage.replace(pattern,(tag)=>tag.replace(/^<([^ >]+)/,'<$1 data-scroll-reveal'));
  }
  assets['/index.html']={...assets['/index.html'],base64:Buffer.from(homepage).toString('base64')};
  const siteScript=Buffer.from(assets['/site.mjs'].base64,'base64').toString();
  const localized=change(siteScript,'const translations={','const translations={\n  "Try Membership Unlock": "訂閱解鎖體驗",');
  assets['/site.mjs']={...assets['/site.mjs'],base64:Buffer.from(localized).toString('base64')};
  for(const [name,mime] of [['home-scroll.css','text/css'],['home-scroll.mjs','text/javascript']]){
    const bytes=readFileSync(new URL(name,import.meta.url));
    assets['/'+name]={mime:mime+'; charset=utf-8',base64:bytes.toString('base64')};
  }
}
