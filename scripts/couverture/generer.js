'use strict';
// Genere la couverture marketing du livre et son visuel Stripe, a partir de couverture.html et stripe.html.
// Edge (sans interface) les rend par son protocole de debogage : aucune dependance npm.
//   node scripts/couverture/generer.js            couverture du site (site v2/guide/couverture-640 et -1280, png et webp)
//   node scripts/couverture/generer.js <dossier>  idem, plus le visuel carre Stripe (livre-stripe-1200.png) dans <dossier>
// Outil local (Windows) : jamais lance par le build Netlify.

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ICI = __dirname;
const GUIDE = path.join(ICI, '..', '..', 'site v2', 'guide');
const PORT = 9351;
const ATTENTE_POLICES_MS = 1500;
const EDGE = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
].find((p) => fs.existsSync(p));

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

async function ouvrirOnglet() {
  for (let i = 0; i < 40; i += 1) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' });
      if (r.ok) return r.json();
    } catch (e) { /* Edge demarre encore */ }
    await pause(250);
  }
  throw new Error('Edge ne repond pas sur le port ' + PORT);
}

function session(url) {
  const ws = new WebSocket(url);
  let id = 0;
  const attentes = new Map();
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && attentes.has(d.id)) { attentes.get(d.id)(d); attentes.delete(d.id); }
  };
  const pret = new Promise((r) => { ws.onopen = r; });
  const envoyer = (method, params = {}) => new Promise((resolve, reject) => {
    id += 1;
    attentes.set(id, (d) => (d.error ? reject(new Error(method + ' : ' + d.error.message)) : resolve(d.result)));
    ws.send(JSON.stringify({ id, method, params }));
  });
  return { pret, envoyer, fermer: () => ws.close() };
}

// Rend une page a sa taille CSS (largeur x hauteur), avec une densite de pixels donnee, et ecrit les formats demandes.
async function rendre(page, largeur, hauteur, densite, sorties) {
  const cible = await ouvrirOnglet();
  const s = session(cible.webSocketDebuggerUrl);
  await s.pret;
  await s.envoyer('Page.enable');
  await s.envoyer('Runtime.enable');
  await s.envoyer('Emulation.setDeviceMetricsOverride', { width: largeur, height: hauteur, deviceScaleFactor: densite, mobile: false });
  await s.envoyer('Page.navigate', { url: pathToFileURL(path.join(ICI, page)).href });
  await pause(800);
  const polices = await s.envoyer('Runtime.evaluate', {
    expression: 'document.fonts.ready.then(() => [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family + " " + f.weight).join(", "))',
    awaitPromise: true, returnByValue: true,
  });
  await pause(ATTENTE_POLICES_MS);
  for (const [format, fichier, qualite] of sorties) {
    const image = await s.envoyer('Page.captureScreenshot', { format, quality: qualite, captureBeyondViewport: false });
    fs.writeFileSync(fichier, Buffer.from(image.data, 'base64'));
    console.log('  ecrit', path.relative(process.cwd(), fichier), fs.statSync(fichier).size, 'octets');
  }
  await s.envoyer('Page.close').catch(() => {});
  s.fermer();
  return polices.result && polices.result.value;
}

(async () => {
  if (!EDGE) throw new Error('Microsoft Edge introuvable');
  const dossierStripe = process.argv[2];
  const profil = fs.mkdtempSync(path.join(os.tmpdir(), 'couverture-edge-'));
  const edge = spawn(EDGE, ['--headless=new', '--hide-scrollbars', '--allow-file-access-from-files', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profil}`, 'about:blank'], { stdio: 'ignore' });
  try {
    console.log('Couverture du site');
    const polices = await rendre('couverture.html', 640, 906, 1, [
      ['png', path.join(GUIDE, 'couverture-640.png')],
      ['webp', path.join(GUIDE, 'couverture-640.webp'), 88],
    ]);
    if (!/Barlow/.test(polices || '')) throw new Error('polices Barlow non chargees (reseau ?) : couverture refusee');
    console.log('  polices :', polices);
    await rendre('couverture.html', 640, 906, 2, [
      ['png', path.join(GUIDE, 'couverture-1280.png')],
      ['webp', path.join(GUIDE, 'couverture-1280.webp'), 86],
    ]);
    if (dossierStripe) {
      console.log('Visuel Stripe');
      fs.mkdirSync(dossierStripe, { recursive: true });
      await rendre('stripe.html', 1200, 1200, 1, [['png', path.join(dossierStripe, 'livre-stripe-1200.png')]]);
    }
  } finally {
    edge.kill();
  }
  process.exit(0);
})().catch((e) => { console.error(e.message); process.exit(1); });
