'use strict';
// Envoi d'emails transactionnels par l'API Brevo (POST /v3/smtp/email).
// Clé : BREVO_API_KEY (seule variable requise).
// Expéditeur et adresse de réponse : exactement ceux de send-email.js, demande.js et relance-guide.js
// ({ marque.nom, contact.email } de config/offres.json), sans aucune surcharge par variable d'environnement :
// Brevo n'accepte que cet expéditeur déjà validé, un autre ferait échouer l'accusé de réception.

const { requete } = require('./http');
const { obligatoire } = require('./config');
const OFFRES = require('../../../config/offres.json');

const API_BREVO = 'https://api.brevo.com/v3/smtp/email';

function expediteur() {
  return { name: OFFRES.marque.nom, email: OFFRES.contact.email };
}

// message : { destinataire: { email, nom }, copieCachee, sujet, html, texte, tags, repondreA, piecesJointes }
// copieCachee : adresse en copie cachée (bcc) du même envoi, ignorée si c'est déjà le destinataire.
// piecesJointes : [{ url, name }] (pièce jointe par URL publique, téléchargée par Brevo à l'envoi).
// entetes : en-têtes de l'email (ex. List-Unsubscribe pour la désinscription en un clic).
async function envoyerEmail({ destinataire, copieCachee, sujet, html, texte, tags, repondreA, piecesJointes, entetes } = {}) {
  const cle = obligatoire('BREVO_API_KEY');
  if (!destinataire || !destinataire.email) throw new Error('Brevo : destinataire manquant');
  const to = { email: String(destinataire.email).trim() };
  if (destinataire.nom) to.name = String(destinataire.nom).replace(/[\r\n]+/g, ' ').trim().slice(0, 70);

  const corps = {
    sender: expediteur(),
    to: [to],
    replyTo: { email: repondreA || OFFRES.contact.email },
    subject: String(sujet || '').replace(/[\r\n]+/g, ' ').trim(),
    htmlContent: html,
    textContent: texte,
  };
  const cachee = typeof copieCachee === 'string' ? copieCachee.trim() : '';
  if (cachee && cachee.toLowerCase() !== to.email.toLowerCase()) corps.bcc = [{ email: cachee }];
  if (Array.isArray(tags) && tags.length) corps.tags = tags;
  if (Array.isArray(piecesJointes) && piecesJointes.length) {
    corps.attachment = piecesJointes.map(({ url, name }) => ({ url, name }));
  }
  if (entetes && typeof entetes === 'object' && Object.keys(entetes).length) corps.headers = { ...entetes };

  const reponse = await requete('Brevo', API_BREVO, {
    method: 'POST',
    headers: { 'api-key': cle, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(corps),
  });
  return { messageId: (reponse && reponse.messageId) || null };
}

// ---------- Contacts ----------
// Brevo ignore SILENCIEUSEMENT un attribut inconnu du compte : chaque attribut écrit doit exister avant.
const API_CONTACTS = 'https://api.brevo.com/v3/contacts';

function entetesContacts() {
  return { 'api-key': obligatoire('BREVO_API_KEY'), 'Content-Type': 'application/json', Accept: 'application/json' };
}

// Crée les attributs texte manquants. 400 « already exist » est le cas normal après le premier appel.
// Renvoie la liste des attributs qui n'ont pas pu être vérifiés (vide quand tout va bien).
async function assurerAttributs(noms) {
  const entetes = entetesContacts();
  const resultats = await Promise.all(noms.map(async (nom) => {
    try {
      await requete('Brevo', `${API_CONTACTS}/attributes/normal/${encodeURIComponent(nom)}`, { method: 'POST', headers: entetes, body: JSON.stringify({ type: 'text' }) });
      return null;
    } catch (err) {
      // Le libellé exact de Brevo varie (« already exists », code duplicate_parameter) : on lit les deux.
      return err.statut === 400 && /exist|duplicate|unique/i.test(`${err.message} ${err.code || ''}`) ? null : nom;
    }
  }));
  return resultats.filter(Boolean);
}

// Le contact, ou null s'il n'existe pas encore.
async function lireContact(email) {
  try {
    return await requete('Brevo', `${API_CONTACTS}/${encodeURIComponent(email)}`, { headers: entetesContacts() });
  } catch (err) {
    if (err.statut === 404) return null;
    throw err;
  }
}

// Crée le contact ou met à jour ses attributs (updateEnabled), et l'ajoute aux listes données.
// Ne touche jamais à emailBlacklisted : un contact désinscrit le reste.
async function enregistrerContact({ email, attributs = {}, listes = [] }) {
  const contact = { email, updateEnabled: true, attributes: { ...attributs } };
  const ids = listes.filter((id) => Number.isInteger(id) && id > 0);
  if (ids.length) contact.listIds = ids;
  await requete('Brevo', API_CONTACTS, { method: 'POST', headers: entetesContacts(), body: JSON.stringify(contact) });
}

// Met à jour les attributs d'un contact existant (PUT). Lève une erreur si Brevo refuse.
async function mettreAJourContact(email, attributs) {
  await requete('Brevo', `${API_CONTACTS}/${encodeURIComponent(email)}`, {
    method: 'PUT', headers: entetesContacts(), body: JSON.stringify({ attributes: { ...attributs } }),
  });
}

// Tous les contacts d'une liste, dédupliqués par email (la pagination par offset peut répéter un contact).
// Garde-fou : au plus maxPages pages de 500.
async function listerContacts(listId, { maxPages = 20 } = {}) {
  const parPage = 500;
  const parEmail = new Map();
  for (let page = 0; page < maxPages; page++) {
    const url = `${API_CONTACTS}/lists/${encodeURIComponent(listId)}/contacts?limit=${parPage}&offset=${page * parPage}`;
    const donnees = await requete('Brevo', url, { headers: entetesContacts(), timeoutMs: 15000 });
    const lot = Array.isArray(donnees && donnees.contacts) ? donnees.contacts : [];
    for (const contact of lot) {
      if (contact && contact.email) parEmail.set(String(contact.email).toLowerCase(), contact);
    }
    if (lot.length < parPage) break;
  }
  return [...parEmail.values()];
}

module.exports = {
  API_BREVO, API_CONTACTS, expediteur, envoyerEmail,
  assurerAttributs, lireContact, enregistrerContact, mettreAJourContact, listerContacts,
};
