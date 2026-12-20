'use strict';
// Livraison du livre par le webhook Stripe (décision de Clément du 20/12/2026).
// Pour chaque session payée du lien du livre (config/offres.json : guide.stripe.plink ; en mode test, un lien
// dont les métadonnées portent produit = livre) :
//   1. email « Ton livre est là » à l'acheteur : les liens du livre et du tableur (GUIDE_PDF_URL, TABLEUR_URL),
//      par où commencer, la garantie, l'annonce des trois emails de suite et le lien pour les refuser ;
//   2. le contact Brevo est daté (LIVRE_ACHETE, jour du paiement) et ajouté à la liste des lecteurs
//      (BREVO_LECTEURS_LIST_ID) : la fonction planifiée suite-lecteurs lui envoie ensuite les trois emails.
// Un seul envoi par session : LIVRE_SESSION garde l'identifiant de la dernière session livrée. Rejeu de Stripe
// après l'envoi : rien ne repart. Échec de l'envoi : la fonction répond 500, Stripe réessaie.
// Un acheteur qui a refusé les emails dans Stripe (consent.promotions = opt_out) reçoit son livre, sans la suite.
// Paiement de test : jamais les vrais fichiers, jamais d'inscription.
// Aucun nom ni email dans les logs : seulement l'identifiant de session.

const { envoyerEmail, assurerAttributs, lireContact, enregistrerContact } = require('./brevo');
const { emailLivreClient, emailAlerteLivre } = require('./emails-lecteurs');
const { lienDesinscription, entetesDesinscription } = require('./desinscription');
const { prenomDepuisNom, estEmailValide, estUrlHttps } = require('./format');
const { lire, avecDefaut } = require('./config');
const OFFRES = require('../../../config/offres.json');

const JOURNAL = '[stripe-webhook livre]';
const APRES = OFFRES.apres_achat;
const ATTRIBUT_ACHAT = APRES.attribut_achat;
const ATTRIBUT_SESSION = 'LIVRE_SESSION';
const ATTRIBUT_PRENOM = 'PRENOM';
const ATTRIBUTS = [ATTRIBUT_ACHAT, ATTRIBUT_SESSION, ATTRIBUT_PRENOM, ...APRES.etapes.map((e) => e.attribut)];
const LIEN_LIVRE = OFFRES.guide.stripe.plink;

function idLien(lien) {
  if (typeof lien === 'string') return lien;
  return (lien && lien.id) || '';
}

function estSessionLivre(session) {
  if (idLien(session.payment_link) === LIEN_LIVRE) return true;
  return session.livemode === false && Boolean(session.metadata && session.metadata.produit === 'livre');
}

function fichiersLivre() {
  const guide = lire('GUIDE_PDF_URL');
  const tableur = lire('TABLEUR_URL');
  if (!estUrlHttps(guide)) return null;
  return { guide, tableur: estUrlHttps(tableur) ? tableur : '' };
}

function listeLecteurs() {
  const id = parseInt(lire('BREVO_LECTEURS_LIST_ID') || '', 10);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function refuseLesEmails(session) {
  return Boolean(session.consent && session.consent.promotions === 'opt_out');
}

async function alerter(sessionId, details) {
  try {
    await envoyerEmail({ destinataire: { email: avecDefaut('EMAIL_INTERNE') }, ...emailAlerteLivre(details) });
  } catch (err) {
    console.error(`${JOURNAL} ${sessionId} : alerte non envoyée (${err.message})`);
  }
}

// Inscription sur la liste des lecteurs. Jamais bloquante : le livre est déjà parti, un rejeu le renverrait.
// En échec, Clément reçoit une alerte : le lecteur n'aurait sinon jamais les emails de suite, sans que personne le sache.
// Refus des emails (suite = false) : toutes les étapes sont marquées « refus », pour qu'un lecteur déjà dans la liste
// (achat précédent) ne reçoive pas non plus la suite.
async function inscrire(session, client, prenom, suite) {
  const { email } = client;
  try {
    const manquants = await assurerAttributs(ATTRIBUTS);
    if (manquants.length) console.error(`${JOURNAL} ${session.id} : attributs Brevo non vérifiés (${manquants.join(', ')})`);
    const attributs = { [ATTRIBUT_SESSION]: session.id };
    if (prenom) attributs[ATTRIBUT_PRENOM] = prenom;
    const liste = listeLecteurs();
    if (suite) {
      attributs[ATTRIBUT_ACHAT] = new Date(Number(session.created) * 1000 || Date.now()).toISOString().slice(0, 10);
      if (!liste) console.error(`${JOURNAL} ${session.id} : BREVO_LECTEURS_LIST_ID absente, les emails de suite ne partiront pas`);
    } else {
      for (const etape of APRES.etapes) attributs[etape.attribut] = 'refus';
    }
    await enregistrerContact({ email, attributs, listes: suite && liste ? [liste] : [] });
    return suite && Boolean(liste);
  } catch (err) {
    console.error(`${JOURNAL} ${session.id} : inscription Brevo non faite (${err.message})`);
    await alerter(session.id, { ...client, raison: 'livre envoyé, mais contact non inscrit dans Brevo : ajoute-le à la liste des lecteurs à la main' });
    return false;
  }
}

// client : { nom, email } lus par le webhook dans la session.
async function traiterLivre(session, client) {
  const { nom, email } = client;
  if (!estEmailValide(email)) {
    console.warn(`${JOURNAL} ${session.id} : adresse email invalide, livre visible seulement sur la page`);
    return { livre: false };
  }
  // Déjà livrée : un rejeu de Stripe ne renvoie rien. Brevo injoignable : 500, Stripe réessaie.
  const contact = await lireContact(email);
  if (contact && contact.attributes && contact.attributes[ATTRIBUT_SESSION] === session.id) return { deja_traite: true };

  const reel = session.livemode !== false;
  const suite = reel && !refuseLesEmails(session);
  const prenom = prenomDepuisNom(nom);
  const fichiers = reel ? fichiersLivre() : null;
  const message = emailLivreClient({ prenom, fichiers, annonceSuite: suite, desinscription: lienDesinscription(email) });
  await envoyerEmail({ destinataire: { email, nom }, ...message, entetes: entetesDesinscription(email) });
  if (reel && !fichiers) await alerter(session.id, { nom, email, raison: 'GUIDE_PDF_URL absente : l’email est parti sans les liens' });

  if (!reel) return { livre: true, inscrit: false };
  return { livre: true, inscrit: await inscrire(session, { nom, email }, prenom, suite) };
}

module.exports = { traiterLivre, estSessionLivre, ATTRIBUTS, ATTRIBUT_SESSION, ATTRIBUT_PRENOM };
