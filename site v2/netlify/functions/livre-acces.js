'use strict';
// GET /.netlify/functions/livre-acces?session_id=cs_live_...
// Après le paiement du livre, Stripe renvoie l'acheteur sur /merci-guide?session_id={CHECKOUT_SESSION_ID}
// (réglage « après le paiement » du lien de paiement). La page demande ici les liens du livre et du tableau :
// la session est lue chez Stripe (clé restreinte en lecture), elle doit être payée, venir du lien du livre
// (config/offres.json : guide.stripe.plink, le seul qui renvoie ici et le seul que le webhook livre par email)
// et dater de moins de apres_achat.acces_jours jours. Passé ce délai, la page renvoie vers l'email de livraison.
// Un paiement remboursé reste « paid » chez Stripe : accepté, l'acheteur a déjà les liens dans son email.
//
// Les adresses des fichiers restent dans les variables GUIDE_PDF_URL et TABLEUR_URL : le dépôt est public,
// elles n'y apparaissent jamais. La réponse ne contient jamais l'email de l'acheteur, seulement son prénom.
// Un paiement de test ne donne jamais les vrais fichiers (un lien de test partagé les donnerait).

const { reponseJson, ipClient, creerLimiteur } = require('../lib/http');
const { lire } = require('../lib/config');
const { lireSession } = require('../lib/stripe');
const { prenomDepuisNom, estUrlHttps } = require('../lib/format');
const OFFRES = require('../../../config/offres.json');

const JOURNAL = '[livre-acces]';
const FORMAT_SESSION = /^cs_(live|test)_[A-Za-z0-9]{10,200}$/;
const JOUR_MS = 24 * 60 * 60 * 1000;
const ACCES_JOURS = Number((OFFRES.apres_achat && OFFRES.apres_achat.acces_jours) || 30);
// Même lien que lib/livre-livraison.js (estSessionLivre) : la page n'annonce une copie par email que si le webhook l'envoie.
const LIENS_LIVRE = new Set([OFFRES.guide && OFFRES.guide.stripe && OFFRES.guide.stripe.plink].filter(Boolean));

// Une page rechargée plusieurs fois, oui ; quelqu'un qui essaie des identifiants au hasard, non.
const limiteur = creerLimiteur({ max: 20, fenetreMs: 10 * 60 * 1000 });

const refus = (statut, erreur) => reponseJson(statut, { ok: false, erreur });

function idLien(lien) {
  if (!lien) return '';
  return typeof lien === 'string' ? lien : String(lien.id || '');
}

function fichiersLivre() {
  const guide = lire('GUIDE_PDF_URL');
  const tableur = lire('TABLEUR_URL');
  if (!estUrlHttps(guide)) return null;
  return { guide, tableur: estUrlHttps(tableur) ? tableur : '' };
}

// Verdict sur une session lue chez Stripe : null si elle ouvre l'accès, sinon [statut, code d'erreur].
function verdictSession(session, maintenantMs = Date.now()) {
  if (!session || session.object !== 'checkout.session') return [404, 'introuvable'];
  if (!LIENS_LIVRE.has(idLien(session.payment_link))) return [404, 'introuvable'];
  if (session.payment_status !== 'paid') return [409, 'non_paye'];
  const creeMs = Number(session.created) * 1000;
  if (!Number.isFinite(creeMs) || maintenantMs - creeMs > ACCES_JOURS * JOUR_MS) return [410, 'expire'];
  return null;
}

async function handler(event) {
  if (event.httpMethod !== 'GET') return reponseJson(405, { ok: false, erreur: 'methode' }, { Allow: 'GET' });
  const { autorise, reessayerDansSec } = limiteur.autoriser(ipClient(event) || 'inconnue');
  if (!autorise) return reponseJson(429, { ok: false, erreur: 'trop_de_demandes' }, { 'Retry-After': String(reessayerDansSec) });

  const sessionId = String((event.queryStringParameters && event.queryStringParameters.session_id) || '').trim();
  if (!FORMAT_SESSION.test(sessionId)) return refus(400, 'format');

  let session;
  try {
    session = await lireSession(sessionId);
  } catch (err) {
    if (err.statut === 404) return refus(404, 'introuvable');
    console.error(`${JOURNAL} session illisible (${err.message})`);
    return refus(503, 'indisponible');
  }
  if (session === null) {
    console.error(`${JOURNAL} STRIPE_READ_KEY absente : la page ne peut pas livrer le livre`);
    return refus(503, 'indisponible');
  }

  const verdict = verdictSession(session);
  if (verdict) return refus(verdict[0], verdict[1]);

  const details = session.customer_details || {};
  const prenom = prenomDepuisNom(String(details.name || ''));
  if (session.livemode === false) return reponseJson(200, { ok: true, test: true, prenom, guide: '', tableur: '' });

  const fichiers = fichiersLivre();
  if (!fichiers) {
    console.error(`${JOURNAL} GUIDE_PDF_URL absente ou invalide : la page ne peut pas livrer le livre`);
    return refus(503, 'indisponible');
  }
  return reponseJson(200, { ok: true, prenom, guide: fichiers.guide, tableur: fichiers.tableur });
}

module.exports = { handler, verdictSession, FORMAT_SESSION, ACCES_JOURS, limiteur };
