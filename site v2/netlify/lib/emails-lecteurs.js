'use strict';
// Emails des lecteurs du livre (décision de Clément du 20/12/2026 : livrer d'abord, proposer ensuite, sans pression).
//  - emailLivreClient : la livraison, envoyée par le webhook Stripe juste après le paiement (les deux liens de
//    téléchargement, par où commencer, la garantie, et l'annonce des trois emails qui suivent).
//  - emailSuiteLecteur : les trois emails de suite, envoyés par la fonction planifiée suite-lecteurs
//    (J+3 le diagnostic gratuit, J+12 l'analyse d'onboard au prix lecteur, J+25 la question sur le livre).
//  - emailAlerteLivre : alerte interne quand le livre n'a pas pu partir par email.
// Chaque email client porte le lien de désinscription en un clic (prospection de clients, article L34-5 du CPCE).
// Aucun lien direct vers le paiement : les boutons mènent aux pages du site (/diagnostic, /lecteurs).
// Prix, délais et garantie viennent de config/offres.json, jamais écrits ici.

const { composer, briques } = require('./emails');
const { urlSite } = require('./config');
const OFFRES = require('../../../config/offres.json');

const { gras, p, titre, lien, bouton, salutation } = briques;
const PIED_WEBHOOK = 'Email interne envoyé par le webhook Stripe (stripe-webhook).';
const JOURS_GARANTIE = OFFRES.guide.garantie_jours;
const PRIX_LECTEUR = OFFRES.equitable.debrief_lecteur.prix_affiche;
const PRIX_ANALYSE = OFFRES.debrief.prix_affiche;
const DELAI_ANALYSE_H = OFFRES.delais.debrief_h;
const DELAI_RENVOI_H = OFFRES.delais.renvoi_lien_h;

// Un UTM par email : le tableau de bord lit « email / lecteurs / j3 » sur les visites des pages.
function suivi(campagne) {
  return `utm_source=email&utm_medium=lecteurs&utm_campaign=${encodeURIComponent(campagne)}`;
}
function urlDiagnostic(campagne) {
  return `${urlSite()}${OFFRES.routes.diagnostic}/?${suivi(campagne)}`;
}
function urlLecteurs(campagne, ancre = '') {
  return `${urlSite()}${OFFRES.routes.lecteurs}?${suivi(campagne)}${ancre ? `#${ancre}` : ''}`;
}

// La livraison. fichiers : { guide, tableur } (URL https) ou null (variables absentes, paiement de test) :
// sans fichiers, l'email renvoie vers la page qui suit le paiement et propose de répondre.
// annonceSuite = false : l'acheteur a refusé les emails au paiement, l'email n'annonce pas les trois suivants.
function emailLivreClient({ prenom, fichiers, desinscription, annonceSuite = true }) {
  return composer({
    sujet: 'Ton livre est là',
    preheader: 'Tes liens de téléchargement, à garder.',
    tags: ['livre', 'livraison'],
    desinscription,
    blocs: [
      titre('Ton livre est là'),
      p(salutation(prenom)),
      p('Merci pour ta confiance. Voici ton livre digital, avec le tableur de réglages qui va avec.'),
      fichiers ? bouton('Télécharger le livre', fichiers.guide) : null,
      fichiers && fichiers.tableur ? bouton('Télécharger le tableur', fichiers.tableur, 'secondaire') : null,
      fichiers ? p('Garde cet email : ces liens te servent à les retélécharger, sur ton téléphone comme sur ton ordinateur.', 'attenue') : null,
      fichiers
        ? null
        : p(['Tes liens de téléchargement sont sur la page qui s’est affichée après ton paiement. Tu l’as fermée ? ', gras('Réponds à cet email'), `, je te les renvoie sous ${DELAI_RENVOI_H} h.`]),
      p(gras('Par où commencer')),
      p([
        'Fais le diagnostic gratuit : 25 questions sur ta façon de piloter. Il te donne tes 3 premiers points à travailler, avec les chapitres du livre qui vont avec. ',
        lien('Faire mon diagnostic', urlDiagnostic('livraison')),
      ]),
      p(`Ton livre est garanti ${JOURS_GARANTIE} jours : s’il ne t’apporte rien, réponds à cet email et je te rembourse.`),
      annonceSuite
        ? p('Dans les semaines qui viennent, je t’enverrai trois courts emails pour t’aider à t’en servir. Si tu n’en veux pas, un clic sur le lien tout en bas suffit.', 'attenue')
        : null,
      p('Bonne lecture,'),
      p('Clément'),
    ],
  });
}

function blocsDiagnostic() {
  return [
    titre('Par où commencer'),
    p('Il y a quelques jours, tu as pris mon livre. Merci encore.'),
    p('Un livre de pilotage, on a vite fait de le lire d’une traite, puis de ne rien changer en piste. Ce qui marche, c’est de travailler une seule chose à la fois.'),
    p([
      'Pour savoir laquelle, j’ai fait un ', gras('diagnostic gratuit'),
      ' : 25 questions sur ta façon de piloter, ton kart et tes objectifs. Il te donne tes 3 premiers points à travailler, avec les chapitres du livre qui vont avec.',
    ]),
    bouton('Faire mon diagnostic gratuit', urlDiagnostic('j3')),
    p('Tu l’as déjà fait ? Alors tu sais par quoi commencer. Bonne session.', 'attenue'),
  ];
}

function blocsAnalyse() {
  return [
    titre('Tu as pu rouler ?'),
    p('Si tu as roulé depuis que tu as le livre, tu as sûrement essayé une ou deux choses. Parfois ça marche tout de suite. Parfois le chrono ne bouge pas, et on ne sait pas pourquoi.'),
    p('C’est normal : de l’intérieur du kart, on ne voit pas ce qu’on fait. Moi, je le vois sur tes images.'),
    p([
      'Si tu as une vidéo onboard (caméra sur le radiateur, ou sur le casque), envoie-la moi. Je la regarde tour par tour et je te réponds en vidéo, avec ',
      gras('trois choses à travailler, dans l’ordre'), `, sous ${DELAI_ANALYSE_H} h.`,
    ]),
    p([
      'Comme tu as le livre, tu as le prix lecteur : ', gras(PRIX_LECTEUR), ` au lieu de ${PRIX_ANALYSE}. `,
      'Il n’a pas de date limite : envoie ta vidéo quand tu en as une.',
    ]),
    bouton('Voir l’analyse au prix lecteur', urlLecteurs('j12', 'analyse')),
    p('Pas encore roulé ? Garde cet email pour plus tard, rien ne presse.', 'attenue'),
  ];
}

function blocsBilan(rappelGarantie) {
  return [
    titre('Une question'),
    p('Ça fait bientôt un mois que tu as le livre. J’aimerais savoir ce qu’il t’a apporté.'),
    p('Une chose que tu as comprise, une chose que tu as changée en piste, ou ce qui t’a manqué : réponds simplement à cet email, deux lignes suffisent. Je lis tout moi-même.'),
    rappelGarantie
      ? p(`Et s’il ne t’a rien apporté, dis-le moi aussi : il est garanti ${JOURS_GARANTIE} jours après ton achat, je te rembourse.`)
      : null,
    p('Si tu es d’accord pour que je reprenne ta réponse sur le site, avec ton prénom et l’initiale de ton nom, dis-le moi dans ta réponse.', 'attenue'),
    p(['Et pour la suite, quand tu voudras : ', lien('ce que je propose aux lecteurs du livre', urlLecteurs('j25'))]),
  ];
}

const SUITES = Object.freeze({
  diagnostic: { sujet: 'Par quel chapitre commencer ?', preheader: 'Une seule chose à la fois, et la bonne.', blocs: blocsDiagnostic },
  analyse: { sujet: 'Tu as pu rouler ?', preheader: 'De l’intérieur du kart, on ne voit pas ce qu’on fait.', blocs: blocsAnalyse },
  bilan: { sujet: 'Une question sur le livre', preheader: 'Deux lignes suffisent.', blocs: blocsBilan },
});

// sujet : 'diagnostic' | 'analyse' | 'bilan' (config/offres.json, apres_achat.etapes).
function emailSuiteLecteur({ sujet, prenom, desinscription, rappelGarantie = true }) {
  const suite = SUITES[sujet];
  if (!suite) throw new Error(`email de suite inconnu : ${sujet}`);
  const [entete, ...corps] = suite.blocs(rappelGarantie);
  return composer({
    sujet: suite.sujet,
    preheader: suite.preheader,
    tags: ['lecteurs', sujet],
    desinscription,
    blocs: [entete, p(salutation(prenom)), ...corps, p('Clément')],
  });
}

// Alerte interne : l'acheteur a payé, mais le livre n'est pas parti par email (il l'a quand même sur la page).
function emailAlerteLivre({ nom, email, raison }) {
  return composer({
    client: false,
    piedInterne: PIED_WEBHOOK,
    sujet: `Livre non envoyé par email : ${String(nom || email || 'acheteur').replace(/\s+/g, ' ').slice(0, 80)}`,
    tags: ['interne', 'livre', 'alerte'],
    blocs: [
      titre('Livre non envoyé par email'),
      p(['Un lecteur a payé le livre, mais l’email de livraison n’est pas parti : ', gras(raison || 'erreur inconnue'), '.']),
      p('Il a ses liens sur la page qui suit le paiement. Pour être sûr, envoie-lui le livre à la main :'),
      p(gras(email || '(email inconnu)')),
    ],
  });
}

module.exports = { emailLivreClient, emailSuiteLecteur, emailAlerteLivre, SUITES };
