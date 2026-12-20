'use strict';

// Lien court des bios (bio.court) : un mini site Netlify a part, qui ne contient que des renvois vers
// la page de vente. Une adresse par reseau, pour que le tableau de bord sache d ou vient chaque visite.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const RACINE = path.resolve(__dirname, '..', '..');
const OFFRES = require(path.join(RACINE, 'config', 'offres.json'));
const { lignesLienCourt } = require(path.join(RACINE, 'scripts', 'lien-court'));

const avecCourt = (court) => ({ ...OFFRES, bio: { ...OFFRES.bio, court: { ...OFFRES.bio.court, ...court } } });
const regles = (cfg) => lignesLienCourt(cfg)
  .filter((l) => l && !l.startsWith('#'))
  .map((l) => l.split(/\s+/));

describe('lien court des bios', () => {
  it('chaque adresse mène à la page de vente, avec son réseau et utm_medium=bio', () => {
    const lues = regles(OFFRES);
    for (const [chemin, reseau] of Object.entries(OFFRES.bio.court.plateformes)) {
      const regle = lues.find(([de]) => de === chemin);
      assert.ok(regle, `${chemin} a une règle`);
      const url = new URL(regle[1]);
      assert.equal(url.origin, OFFRES.sites[OFFRES.sites.actif]);
      assert.equal(url.pathname, `${OFFRES.bio.cible}/`, 'barre finale : pas de deuxième renvoi');
      assert.equal(url.searchParams.get('utm_source'), reseau);
      assert.equal(url.searchParams.get('utm_medium'), 'bio');
      assert.equal(regle[2], '302!');
    }
  });

  it('l’adresse nue, la plus courte, est celle de la bio Instagram', () => {
    assert.equal(OFFRES.bio.court.plateformes['/'], 'instagram');
  });

  it('une adresse mal tapée arrive quand même sur la page de vente, en dernière règle', () => {
    const derniere = regles(OFFRES).at(-1);
    assert.equal(derniere[0], '/*');
    const url = new URL(derniere[1]);
    assert.equal(url.pathname, `${OFFRES.bio.cible}/`);
    assert.equal(url.searchParams.get('utm_source'), null, 'réseau inconnu : jamais inventé');
  });

  it('le lien court ne mène jamais droit à Stripe', () => {
    assert.ok(!lignesLienCourt(OFFRES).join('\n').includes('stripe.com'));
  });

  it('une config fausse est refusée', () => {
    assert.throws(() => lignesLienCourt(avecCourt({ plateformes: {} })), /plateformes/);
    assert.throws(() => lignesLienCourt(avecCourt({ plateformes: { '/t x': 'tiktok' } })), /adresse/);
    assert.throws(() => lignesLienCourt(avecCourt({ plateformes: { '/t': 'Tik Tok' } })), /réseau/);
    assert.throws(() => lignesLienCourt({ ...OFFRES, bio: { ...OFFRES.bio, cible: '' } }), /bio\.cible/);
  });
});
