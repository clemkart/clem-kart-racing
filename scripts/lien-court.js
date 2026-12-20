#!/usr/bin/env node
// ============================================================
// Clem Kart Racing : scripts/lien-court.js (Node, aucune dependance)
//
// Ecrit lien-court-dist/, un mini site Netlify a part (bio.court.url) qui ne contient que
// des renvois vers la page de vente (bio.cible). C est l adresse des bios : courte a lire,
// courte a taper, et une lettre par reseau (bio.court.plateformes) garde le suivi.
//
// Pourquoi un site a part : renommer le site 1 couperait son ancienne adresse, deja donnee
// dans les emails, les pages Stripe et le livre. Ici, rien d existant ne change.
//
// Usage : node scripts/lien-court.js   (le deploiement se fait ensuite avec netlify-cli)
// ============================================================
'use strict';

const fs = require('fs');
const path = require('path');

const RACINE = path.resolve(__dirname, '..');
const DIST = path.join(RACINE, 'lien-court-dist');

function cibleDeVente(cfg) {
  const cible = (cfg.bio || {}).cible;
  if (!/^\/[a-z0-9-]+$/.test(cible || '')) throw new Error('bio.cible : adresse simple attendue (/livre)');
  // Barre finale : Netlify sert /livre/ directement, sans un deuxieme renvoi.
  return `${cfg.sites[cfg.sites.actif]}${cible}/`;
}

function lignesLienCourt(cfg) {
  const cible = cibleDeVente(cfg);
  const plateformes = Object.entries(((cfg.bio || {}).court || {}).plateformes || {});
  if (!plateformes.length) throw new Error('bio.court.plateformes est vide');

  const regles = plateformes.map(([chemin, reseau]) => {
    if (!/^\/[a-z0-9]*$/.test(chemin)) throw new Error(`bio.court : adresse simple attendue (/t), reçu « ${chemin} »`);
    if (!/^[a-z]+$/.test(reseau)) throw new Error(`bio.court : réseau en minuscules attendu (tiktok), reçu « ${reseau} »`);
    return `${chemin}  ${cible}?utm_source=${reseau}&utm_medium=bio  302!`;
  });

  return [
    '# Genere par scripts/lien-court.js : ne pas modifier a la main, changer bio.court dans config/offres.json.',
    '# 302 (temporaire) : la cible pourra changer sans que les telephones gardent l ancienne en memoire.',
    ...regles,
    '# Adresse mal tapee : la page de vente quand meme, sans inventer le reseau.',
    `/*  ${cible}?utm_medium=bio  302!`,
    '',
  ];
}

// Page de secours, si une regle ne s appliquait pas : un renvoi simple et un lien.
function pageDeSecours(cfg) {
  const cible = `${cibleDeVente(cfg)}?utm_medium=bio`.replace(/&/g, '&amp;');
  return `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta http-equiv="refresh" content="0; url=${cible}">
<title>${cfg.marque.nom}</title>
</head>
<body><p><a href="${cible}">Voir le livre digital</a></p></body>
</html>
`;
}

function ecrireLienCourt(cfg, dist = DIST) {
  fs.rmSync(dist, { recursive: true, force: true });
  fs.mkdirSync(dist, { recursive: true });
  fs.writeFileSync(path.join(dist, '_redirects'), lignesLienCourt(cfg).join('\n'), 'utf8');
  fs.writeFileSync(path.join(dist, 'index.html'), pageDeSecours(cfg), 'utf8');
}

if (require.main === module) {
  const cfg = JSON.parse(fs.readFileSync(path.join(RACINE, 'config', 'offres.json'), 'utf8'));
  ecrireLienCourt(cfg);
  process.stdout.write(`Lien court ecrit dans ${path.relative(RACINE, DIST)} (${cfg.bio.court.url})\n`);
}

module.exports = { lignesLienCourt, pageDeSecours, ecrireLienCourt };
