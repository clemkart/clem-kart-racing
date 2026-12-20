'use strict';
// Lien de désinscription en un clic des emails de suite (lecteurs du livre).
// Même jeton que send-email.js et relance-guide.js : HMAC sha256 de l'email en minuscules, signé avec
// UNSUB_SECRET (repli sur la clé Brevo tant que la variable n'existe pas), 32 premiers caractères.
// functions/desinscription.js accepte les deux signatures : la page affiche une confirmation (GET),
// le clic sur le bouton ou l'en-tête List-Unsubscribe-Post (POST) place le contact en liste noire Brevo.

const crypto = require('crypto');
const { urlSite } = require('./config');

function jetonDesinscription(email) {
  return crypto
    .createHmac('sha256', process.env.UNSUB_SECRET || process.env.BREVO_API_KEY || '')
    .update(String(email).toLowerCase())
    .digest('hex')
    .slice(0, 32);
}

function lienDesinscription(email) {
  return `${urlSite()}/.netlify/functions/desinscription?e=${encodeURIComponent(email)}&t=${jetonDesinscription(email)}`;
}

// En-têtes reconnus par Gmail et Apple Mail : le bouton « Se désabonner » de la boîte mail.
function entetesDesinscription(email) {
  return {
    'List-Unsubscribe': `<${lienDesinscription(email)}>`,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  };
}

module.exports = { jetonDesinscription, lienDesinscription, entetesDesinscription };
