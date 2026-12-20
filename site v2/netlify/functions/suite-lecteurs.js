'use strict';
// Fonction planifiée (netlify.toml, chaque matin) : les trois emails de suite des lecteurs du livre.
// Décision de Clément du 20/12/2026 : après l'achat, proposer la suite sans pression, une chose à la fois.
//   J+3  : le diagnostic gratuit (par où commencer) ;
//   J+12 : l'analyse d'onboard au prix lecteur (quand il a roulé) ;
//   J+25 : ce que le livre lui a apporté, et la garantie (avant la fin des 30 jours).
// Jours, attributs et sujets : config/offres.json, apres_achat.etapes.
//
// Qui reçoit : les contacts de la liste BREVO_LECTEURS_LIST_ID datés par le webhook Stripe (LIVRE_ACHETE,
// jour du paiement). Garde-fous, repris de relance-guide.js :
//   1. fenêtre de apres_achat.fenetre_jours jours par étape : un contact ajouté à la main avec une vieille date,
//      ou une fonction en panne plusieurs jours, ne déclenche pas une rafale de rattrapage ;
//   2. une étape n'est jamais envoyée si elle, ou une étape suivante, est déjà datée ;
//   3. l'attribut de l'étape est posé AVANT l'envoi (au plus un envoi : on rate un email plutôt que d'en doubler un) ;
//   4. les attributs sont vérifiés avant le premier envoi : sans marquage stockable, le run s'arrête ;
//   5. contacts désinscrits ignorés, au plus MAX_ENVOIS par run, un email par contact et par jour.
// Chaque email porte le lien de désinscription en un clic et les en-têtes List-Unsubscribe.

const { listerContacts, mettreAJourContact, envoyerEmail, assurerAttributs } = require('../lib/brevo');
const { emailSuiteLecteur } = require('../lib/emails-lecteurs');
const { lienDesinscription, entetesDesinscription } = require('../lib/desinscription');
const { lire } = require('../lib/config');
const OFFRES = require('../../../config/offres.json');

const JOURNAL = '[suite-lecteurs]';
const APRES = OFFRES.apres_achat;
const JOUR_MS = 24 * 60 * 60 * 1000;
const MAX_ENVOIS = 40;
const CONCURRENCE = 5; // les fonctions planifiées Netlify sont coupées à 30 s
const ETAPES = Object.freeze([...APRES.etapes].sort((a, b) => a.jour - b.jour));

function dateAchat(contact) {
  return Date.parse(((contact && contact.attributes) || {})[APRES.attribut_achat] || '');
}

// L'étape à envoyer aujourd'hui à ce contact, ou null.
function etapeDue(contact, maintenant) {
  if (!contact || !contact.email || contact.emailBlacklisted) return null;
  const attributs = contact.attributes || {};
  const achat = dateAchat(contact);
  if (Number.isNaN(achat)) return null;
  const age = (maintenant - achat) / JOUR_MS;
  for (let i = ETAPES.length - 1; i >= 0; i--) {
    const etape = ETAPES[i];
    if (attributs[etape.attribut]) return null; // cette étape ou une suivante est déjà partie
    if (age >= etape.jour && age < etape.jour + APRES.fenetre_jours) return etape;
  }
  return null;
}

// Marquage PUIS envoi.
async function servir({ contact, etape }, dateISO) {
  const email = contact.email;
  try {
    await mettreAJourContact(email, { [etape.attribut]: dateISO });
  } catch (err) {
    console.error(`${JOURNAL} marquage impossible, envoi annulé (${err.message})`);
    return false;
  }
  try {
    const message = emailSuiteLecteur({
      sujet: etape.sujet,
      prenom: String((contact.attributes || {}).PRENOM || '').slice(0, 40),
      desinscription: lienDesinscription(email),
      rappelGarantie: APRES.rappel_garantie !== false,
    });
    await envoyerEmail({ destinataire: { email }, ...message, entetes: entetesDesinscription(email) });
    return true;
  } catch (err) {
    console.error(`${JOURNAL} envoi échoué après marquage (${err.message})`);
    return false;
  }
}

async function handler() {
  if (!lire('BREVO_API_KEY')) {
    console.error(`${JOURNAL} BREVO_API_KEY manquante`);
    return { statusCode: 500, body: '' };
  }
  const liste = parseInt(lire('BREVO_LECTEURS_LIST_ID') || '', 10);
  if (!Number.isInteger(liste) || liste <= 0) {
    console.log(`${JOURNAL} BREVO_LECTEURS_LIST_ID absente : aucun email de suite.`);
    return { statusCode: 200, body: '' };
  }

  try {
    const manquants = await assurerAttributs(ETAPES.map((e) => e.attribut));
    if (manquants.length) throw new Error(`attributs indisponibles (${manquants.join(', ')})`);

    const maintenant = Date.now();
    const contacts = await listerContacts(liste);
    const aServir = contacts
      .map((contact) => ({ contact, etape: etapeDue(contact, maintenant) }))
      .filter((x) => x.etape)
      .sort((a, b) => dateAchat(a.contact) - dateAchat(b.contact)); // les plus anciens sortent de leur fenêtre en premier
    if (aServir.length > MAX_ENVOIS) console.log(`${JOURNAL} ${aServir.length} à servir, plafonné à ${MAX_ENVOIS}.`);

    const lot = aServir.slice(0, MAX_ENVOIS);
    const dateISO = new Date(maintenant).toISOString().slice(0, 10);
    let envoyes = 0;
    for (let i = 0; i < lot.length; i += CONCURRENCE) {
      const resultats = await Promise.all(lot.slice(i, i + CONCURRENCE).map((x) => servir(x, dateISO)));
      envoyes += resultats.filter(Boolean).length;
    }
    console.log(`${JOURNAL} ${envoyes}/${lot.length} emails envoyés (liste ${liste}, ${contacts.length} contacts).`);
    return { statusCode: 200, body: '' };
  } catch (err) {
    console.error(`${JOURNAL} échec : ${err.message}`);
    return { statusCode: 500, body: '' };
  }
}

module.exports = { handler, etapeDue, ETAPES, MAX_ENVOIS };
