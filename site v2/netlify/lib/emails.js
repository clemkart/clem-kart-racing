'use strict';
// Modèles d'emails : HTML en tableaux avec styles en ligne (ni flexbox ni variables CSS) + version texte brut.
// Tout contenu venant du client (prénom, champs, message) est échappé dans le HTML.
//
// Site 1 (V4, 30/09/2026) : emails de la fonction de rétractation (accusé de réception au client, copie interne)
// et, depuis le 28/10/2026, ceux du webhook Stripe pour le débrief (commande interne, confirmation client,
// alerte). Les autres modèles de livraison du paquet « livraison-phase2 » (guide, débrief,
// remboursement, alertes du webhook Stripe) arrivent avec le lot 3 : ils écrivaient des prix et des délais
// en dur, ils devront les lire dans config/offres.json avant d'entrer dans ce dépôt.

const { echapperHtml, estUrlHttps, estUrlWeb, typographier } = require('./format');
const { urlSite } = require('./config');

const C = Object.freeze({
  page: '#050505',
  carte: '#0F0F0F',
  ligne: '#241f1f',
  texte: '#f2ede8',
  attenue: '#a49e97',
  discret: '#6f6a65',
  rouge: '#D9171D',
  or: '#C9A84C',
});
const POLICE = 'Arial, Helvetica, sans-serif';
const MENTION_LEGALE = 'Clem Kart Racing, EI Clément Daniel';
// Libellé réglementaire de la fonction de rétractation (article D221-5 du Code de la consommation).
const LIBELLE_RETRACTATION = 'Renoncer au contrat ici';
const LIBELLE_DESINSCRIPTION = 'Ne plus recevoir ces emails';
const PIED_INTERNE = 'Email interne envoyé par la fonction de rétractation.';

// ---------- Briques de contenu ----------

const gras = (texte) => ({ type: 'gras', texte: String(texte == null ? '' : texte) });
const p = (contenu, ton = 'texte') => ({ type: 'p', segments: [].concat(contenu), ton });
const titre = (texte) => ({ type: 'titre', texte });
const tableau = (lignes) => ({ type: 'tableau', lignes });
const lien = (texte, url) => ({ type: 'lien', texte: String(texte == null ? '' : texte), url });
const bouton = (texte, url, style) => ({ type: 'bouton', texte, url, style });

function salutation(prenom) {
  return prenom ? `Salut ${prenom},` : 'Salut,';
}

// ---------- Rendu HTML ----------

// Tons de paragraphe : texte (16 px), attenue (16 px, gris clair), mention (14 px, gris clair, mentions légales
// lisibles), discret (13 px, gris foncé).
function couleurTon(ton) {
  if (ton === 'attenue' || ton === 'mention') return C.attenue;
  if (ton === 'discret') return C.discret;
  return C.texte;
}

const TAILLES = Object.freeze({ discret: [13, 20], mention: [14, 21] });

// Références d'articles de loi (« L221-25 », « L221-28 13° ») : jamais coupées au trait d'union en fin de ligne.
const REFERENCE_ARTICLE = /\b([LRD]\d{3}-\d+(?:\s\d+°)?)/g;

// Texte affiché : typographie française, échappement, retours à la ligne conservés.
function texteHtml(valeur) {
  return echapperHtml(typographier(valeur))
    .replace(REFERENCE_ARTICLE, '<span style="white-space:nowrap;">$1</span>')
    .replace(/\r?\n/g, '<br>');
}

// Libellé d'un lien : une URL affichée telle quelle n'est jamais retouchée.
function libelleLien(segment) {
  return segment.texte === segment.url ? segment.texte : typographier(segment.texte);
}

function segmentHtml(segment) {
  if (segment == null) return '';
  if (typeof segment === 'string') return texteHtml(segment);
  if (segment.type === 'gras') return `<strong style="color:${C.texte};font-weight:bold;">${texteHtml(segment.texte)}</strong>`;
  if (segment.type === 'lien') {
    const libelle = echapperHtml(libelleLien(segment)).replace(/\r?\n/g, '<br>');
    // Un lien n'est cliquable que s'il commence par https:// (les liens saisis par le client en particulier).
    if (!estUrlHttps(segment.url)) return libelle;
    // Une URL brute peut se couper n'importe où (écran étroit) ; un libellé se coupe entre les mots.
    const coupure = segment.texte === segment.url ? 'word-break:break-all;' : '';
    return `<a href="${echapperHtml(segment.url)}" style="color:${C.or};text-decoration:underline;${coupure}">${libelle}</a>`;
  }
  return '';
}

function boutonHtml({ texte, url, style }) {
  if (!estUrlWeb(url)) return `<p style="margin:0 0 16px;font-family:${POLICE};font-size:16px;line-height:24px;color:${C.texte};">${texteHtml(texte)}</p>`;
  const principal = style !== 'secondaire';
  const fond = principal ? C.rouge : C.carte;
  const couleur = principal ? '#ffffff' : C.or;
  const bordure = principal ? C.rouge : C.or;
  return [
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 20px;">',
    `<tr><td bgcolor="${fond}" style="background-color:${fond};border:1px solid ${bordure};border-radius:2px;">`,
    `<a href="${echapperHtml(url)}" style="display:inline-block;padding:14px 24px;font-family:${POLICE};font-size:15px;line-height:18px;font-weight:bold;letter-spacing:1px;text-transform:uppercase;color:${couleur};text-decoration:none;">${texteHtml(texte)}</a>`,
    '</td></tr></table>',
  ].join('');
}

function tableauHtml(lignes) {
  const rangees = lignes
    .map(
      ([cle, valeur]) =>
        `<tr><td valign="top" width="38%" style="padding:9px 12px 9px 0;border-bottom:1px solid ${C.ligne};font-family:${POLICE};font-size:13px;line-height:20px;color:${C.attenue};">${texteHtml(cle)}</td>` +
        `<td valign="top" style="padding:9px 0;border-bottom:1px solid ${C.ligne};font-family:${POLICE};font-size:14px;line-height:20px;color:${C.texte};word-break:break-word;">${[].concat(valeur).map(segmentHtml).join('')}</td></tr>`
    )
    .join('');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px;border-collapse:collapse;border-top:1px solid ${C.ligne};">${rangees}</table>`;
}

function blocHtml(bloc) {
  switch (bloc.type) {
    case 'titre':
      return `<h1 style="margin:0 0 20px;font-family:${POLICE};font-size:24px;line-height:30px;font-weight:bold;letter-spacing:1px;text-transform:uppercase;color:${C.texte};">${texteHtml(bloc.texte)}</h1>`;
    case 'p': {
      const [taille, interligne] = TAILLES[bloc.ton] || [16, 24];
      return `<p style="margin:0 0 16px;font-family:${POLICE};font-size:${taille}px;line-height:${interligne}px;color:${couleurTon(bloc.ton)};">${bloc.segments.map(segmentHtml).join('')}</p>`;
    }
    case 'bouton':
      return boutonHtml(bloc);
    case 'tableau':
      return tableauHtml(bloc.lignes);
    default:
      return '';
  }
}

function gabarit({ sujet, preheader, corpsHtml, piedHtml }) {
  return [
    '<!DOCTYPE html>',
    '<html lang="fr">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="x-apple-disable-message-reformatting">',
    '<meta name="color-scheme" content="dark">',
    '<meta name="supported-color-schemes" content="dark">',
    `<title>${echapperHtml(sujet)}</title>`,
    '</head>',
    `<body style="margin:0;padding:0;background-color:${C.page};">`,
    preheader
      ? `<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:${C.page};">${texteHtml(preheader)}</div>`
      : '',
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.page}" style="background-color:${C.page};">`,
    '<tr><td align="center" style="padding:24px 12px;">',
    '<!--[if mso]><table role="presentation" width="560" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;">',
    `<tr><td bgcolor="${C.carte}" style="background-color:${C.carte};border:1px solid ${C.ligne};border-top:3px solid ${C.rouge};">`,
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">',
    `<tr><td style="padding:18px 24px;border-bottom:1px solid ${C.ligne};font-family:${POLICE};font-size:13px;line-height:16px;font-weight:bold;letter-spacing:3px;color:${C.texte};">CLEM <span style="color:${C.rouge};">KART</span> RACING</td></tr>`,
    `<tr><td style="padding:28px 24px 12px;">${corpsHtml}</td></tr>`,
    '</table>',
    '</td></tr>',
    `<tr><td align="center" style="padding:18px 20px 8px;font-family:${POLICE};font-size:12px;line-height:18px;color:${C.discret};">${piedHtml}</td></tr>`,
    '</table>',
    '<!--[if mso]></td></tr></table><![endif]-->',
    '</td></tr>',
    '</table>',
    '</body>',
    '</html>',
  ]
    .filter(Boolean)
    .join('\n');
}

// ---------- Rendu texte brut ----------

function segmentTexte(segment) {
  if (segment == null) return '';
  if (typeof segment === 'string') return typographier(segment);
  if (segment.type === 'gras') return typographier(segment.texte);
  if (segment.type === 'lien') return segment.texte && segment.texte !== segment.url ? `${typographier(segment.texte)} (${segment.url})` : segment.url;
  return '';
}

function blocTexte(bloc) {
  switch (bloc.type) {
    case 'titre':
      return typographier(String(bloc.texte).toUpperCase());
    case 'p':
      return bloc.segments.map(segmentTexte).join('');
    case 'bouton':
      return `${typographier(bloc.texte)} : ${bloc.url}`;
    case 'tableau':
      return bloc.lignes.map(([cle, valeur]) => `${typographier(cle)} : ${[].concat(valeur).map(segmentTexte).join('')}`).join('\n');
    default:
      return '';
  }
}

// ---------- Assemblage ----------

// client = true : pied légal avec le lien de rétractation (obligatoire sur chaque email client).
// piedInterne : pied d'un email interne (par défaut celui de la fonction de rétractation).
// desinscription : URL du lien de désinscription en un clic, ajouté au pied d'un email client (emails de suite).
function composer({ sujet, preheader, blocs, client = true, tags = [], piedInterne = PIED_INTERNE, desinscription = '' }) {
  const liste = blocs.filter(Boolean);
  const urlRetractation = client ? `${urlSite()}/retractation/` : '';
  const lienStyle = `color:${C.discret};text-decoration:underline;`;
  const desinscriptionHtml = client && desinscription
    ? `<br><a href="${echapperHtml(desinscription)}" style="${lienStyle}">${echapperHtml(LIBELLE_DESINSCRIPTION)}</a>`
    : '';
  const piedHtml = client
    ? `${echapperHtml(MENTION_LEGALE)}<br><a href="${echapperHtml(urlRetractation)}" style="${lienStyle}">${echapperHtml(LIBELLE_RETRACTATION)}</a>${desinscriptionHtml}`
    : echapperHtml(piedInterne);
  const piedTexte = client
    ? `${MENTION_LEGALE}\n${LIBELLE_RETRACTATION} : ${urlRetractation}${desinscription ? `\n${LIBELLE_DESINSCRIPTION} : ${desinscription}` : ''}`
    : piedInterne;
  return {
    sujet,
    html: gabarit({ sujet, preheader, corpsHtml: liste.map(blocHtml).join('\n'), piedHtml }),
    texte: `${[...liste.map(blocTexte), '-----', piedTexte].join('\n\n')}\n`,
    tags,
  };
}

// ---------- Emails de la fonction de rétractation ----------

// Accusé de réception de rétractation, sur support durable : reprend la demande, la date et l'heure de réception.
function emailAccuseRetractation({ prenom, nom, email, reference, produitLibelle, message, recuLe }) {
  return composer({
    sujet: 'Accusé de réception : ta demande de rétractation',
    preheader: `Demande reçue le ${recuLe}.`,
    tags: ['retractation'],
    blocs: [
      titre('Demande de rétractation reçue'),
      p(salutation(prenom)),
      p(["J'ai bien reçu ta demande de rétractation le ", gras(recuLe), ' (heure de Paris).']),
      p('Voici le contenu de ta demande :'),
      tableau([
        ['Nom', nom],
        ['Email', email],
        ['Référence de commande', reference],
        ['Produit concerné', produitLibelle],
        ['Message', message || '(aucun)'],
        ['Reçue le', `${recuLe} (heure de Paris)`],
      ]),
      p('Ta demande sera traitée, et le remboursement éventuel effectué, dans les 14 jours suivant sa réception.'),
      p("Garde cet email : c'est ton accusé de réception.", 'attenue'),
      p('Clément'),
    ],
  });
}

// Copie interne d'une demande de rétractation.
function emailCopieRetractation({ nom, email, reference, produitLibelle, message, recuLe, limiteTraitement }) {
  const referenceCourte = String(reference || '').replace(/\s+/g, ' ').slice(0, 80);
  return composer({
    client: false,
    sujet: `Rétractation reçue : ${referenceCourte}`,
    preheader: `À traiter avant le ${limiteTraitement}.`,
    tags: ['interne', 'retractation'],
    blocs: [
      titre('Rétractation reçue'),
      p(['Reçue le ', gras(recuLe), ' (heure de Paris). Traitement et remboursement éventuel avant le ', gras(limiteTraitement), '.']),
      tableau([
        ['Nom', nom],
        ['Email', email],
        ['Référence de commande', reference],
        ['Produit concerné', produitLibelle],
        ['Message', message || '(aucun)'],
      ]),
      p("L'accusé de réception est parti au client avec ce même contenu.", 'attenue'),
    ],
  });
}

// ---------- Emails du webhook Stripe (débrief onboard) ----------

const PIED_WEBHOOK = 'Email interne envoyé par le webhook Stripe (stripe-webhook).';

// Commande de débrief pour Clément : tout ce qu'il faut pour livrer, sans ouvrir Stripe.
// lienVideo est saisi par le client : cliquable seulement s'il commence par https:// (segmentHtml s'en charge).
function emailDebriefInterne({ nom, email, lienVideo, circuitKart, usageLibelle, montant, optionGuide, optionDeduite,
  commandeLe, echeance, lienDashboard, sessionId, guideAEnvoyer }) {
  const nomAffiche = String(nom || '').replace(/\s+/g, ' ').trim().slice(0, 80) || email || 'client sans nom';
  return composer({
    client: false,
    piedInterne: PIED_WEBHOOK,
    sujet: `Nouveau débrief : ${nomAffiche}`,
    preheader: `À livrer avant le ${echeance}.`,
    tags: ['interne', 'debrief'],
    blocs: [
      titre('Nouveau débrief'),
      p(['À livrer avant le ', gras(echeance), ' (heure de Paris).']),
      bouton('Ouvrir la vidéo', lienVideo),
      tableau([
        ['Client', nom || '(non renseigné)'],
        ['Email', email || '(non renseigné)'],
        ['Vidéo', lienVideo ? lien(lienVideo, lienVideo) : '(aucun lien)'],
        ['Circuit et kart', circuitKart || '(non renseigné)'],
        ["Accord d'utilisation", usageLibelle],
        ['Montant payé', montant],
        ['Option guide', `${optionGuide ? 'Oui' : 'Non'}${optionDeduite ? ' (déduit du montant payé)' : ''}`],
        ['Commandé le', `${commandeLe} (heure de Paris)`],
        ['À livrer avant le', `${echeance} (heure de Paris)`],
        ['Paiement Stripe', lienDashboard ? lien('Ouvrir dans le Dashboard', lienDashboard) : sessionId],
      ]),
      guideAEnvoyer
        ? p([gras('Option guide à envoyer à la main : '), 'les adresses du guide et du tableur ne sont pas réglées dans Netlify (GUIDE_PDF_URL, TABLEUR_URL). Le client a lu « sous 24 h ».'])
        : null,
      p('La confirmation est partie au client.', 'attenue'),
    ],
  });
}

// Confirmation au client : vidéo reçue, date limite du débrief, et les fichiers du guide s'il l'a pris.
// fichiers : { guide, tableur } (URL https) ou null ; sans fichiers, l'option guide garde la promesse de Stripe.
function emailDebriefClient({ prenom, lienVideo, echeance, optionGuide, fichiers, delaiGuideH }) {
  return composer({
    sujet: 'Ta vidéo est bien reçue',
    preheader: `Ton débrief arrive avant le ${echeance}.`,
    tags: ['debrief', 'confirmation'],
    blocs: [
      titre('Vidéo bien reçue'),
      p(salutation(prenom)),
      p("Merci pour ta commande. J'ai bien reçu le lien de ta vidéo onboard :"),
      lienVideo ? p(lien(lienVideo, lienVideo)) : null,
      p(['Ton débrief arrive par email avant le ', gras(echeance), ' (heure de Paris) : ta vidéo commentée sur tes images, tes trois priorités et ton objectif à travailler.']),
      p("Si ce lien ne s'ouvre pas sans compte (vidéo privée, mauvais lien), réponds à cet email avec le bon : sans accès à la vidéo, je ne peux rien analyser."),
      optionGuide && fichiers ? p([gras('Ton livre'), " : tu l'as ajouté à ta commande, le voici avec ton tableur de réglages."]) : null,
      optionGuide && fichiers ? bouton('Télécharger le livre', fichiers.guide) : null,
      optionGuide && fichiers ? bouton('Télécharger le tableur', fichiers.tableur, 'secondaire') : null,
      optionGuide && fichiers ? p('Garde cet email : ces deux liens te servent à les retélécharger.', 'attenue') : null,
      optionGuide && !fichiers ? p(`Ton livre et ton tableur de réglages arrivent par email sous ${delaiGuideH} h.`) : null,
      p('Clément'),
    ],
  });
}

// Alerte interne : la confirmation client n'est pas partie (la commande, elle, est arrivée).
function emailAlerteDebrief({ nom, email, raison }) {
  return composer({
    client: false,
    piedInterne: PIED_WEBHOOK,
    sujet: `Confirmation non envoyée : ${String(nom || email || 'débrief').replace(/\s+/g, ' ').slice(0, 80)}`,
    tags: ['interne', 'debrief', 'alerte'],
    blocs: [
      titre('Confirmation non envoyée'),
      p(["L'email « Nouveau débrief » est arrivé, mais la confirmation au client a échoué : ", gras(raison || 'erreur inconnue'), '.']),
      p(['Écris-lui à la main : ', gras(email || '(email inconnu)'), '.']),
    ],
  });
}

// ---------- Emails du diagnostic de pilotage (fonction diagnostic) ----------

const PIED_DIAGNOSTIC = 'Email interne envoyé par la fonction du diagnostic (diagnostic).';

// Copie pour Clément : tout ce qu'il faut pour écrire le plan d'action à la main, sans rien ouvrir d'autre.
// L'adresse du pilote est en « répondre à » (posée par la fonction). Les réponses écrites par le pilote sont
// du texte libre : elles passent par tableau(), qui échappe tout.
function emailDiagnosticInterne({ prenom, email, consent, indice, marge, priorites, autres, forts, lignes, libre, source, recuLe }) {
  const nomAffiche = String(prenom || '').replace(/\s+/g, ' ').trim().slice(0, 40) || 'pilote';
  return composer({
    client: false,
    piedInterne: PIED_DIAGNOSTIC,
    sujet: `Nouveau diagnostic : ${nomAffiche}`,
    preheader: `Priorité 1 : ${priorites[0] ? priorites[0].nom : ''}.`,
    tags: ['interne', 'diagnostic'],
    blocs: [
      titre('Nouveau diagnostic'),
      p(['Pour lui écrire, réponds à cet email : son adresse est en « répondre à ». ', "S'il commande son plan d'action, la commande arrive dans un second email, à la même adresse."]),
      tableau([
        ['Pilote', nomAffiche],
        ['Email', email],
        ['Conseils par email', consent ? 'Oui, il a coché la case' : 'Non'],
        ['Indice de maîtrise', `${indice}/100`],
        ['Marge estimée', `${marge} au tour`],
        ['Ses 3 priorités', priorites.map((pt, k) => `${k + 1}. ${pt.nom} (${pt.score})`).join(' · ')],
        ['Les autres points', autres.map((pt) => `${pt.nom} (${pt.score})`).join(' · ')],
        ['Ses points forts', forts.map((pt) => pt.nom).join(' · ')],
        ['Venu de', source],
        ['Reçu le', `${recuLe} (heure de Paris)`],
      ]),
      libre ? p([gras('Avec ses mots : '), libre]) : null,
      p(gras('Ses réponses, dans l’ordre du diagnostic')),
      tableau(lignes),
    ],
  });
}

// Le diagnostic envoyé au pilote : ce qu'il fait bien, ses 3 premiers points, puis le plan d'action.
// Aucun lien direct vers le paiement dans un email : le bouton ramène à la page du diagnostic.
function emailDiagnosticClient({ prenom, indice, marge, priorites, forts, delaiPlan, planOuvert, lienDiagnostic }) {
  return composer({
    sujet: 'Ton diagnostic de pilotage',
    preheader: 'Tes 3 premiers points à travailler.',
    tags: ['diagnostic'],
    blocs: [
      titre('Ton diagnostic'),
      p(salutation(prenom)),
      p('Merci d’avoir pris le temps de répondre. Voici ce que tes réponses montrent.'),
      p([gras(`Indice de maîtrise : ${indice}/100. `), `Marge de progression estimée : ${marge} au tour.`]),
      p('C’est une estimation à partir de tes réponses, pas une promesse de gain.', 'attenue'),
      p(gras('Ce que tu fais déjà bien')),
      ...forts.map((pt) => p([gras(`${pt.nom}. `), pt.fort])),
      p(gras('Tes 3 premiers points à travailler')),
      ...priorites.map((pt, k) => p([gras(`${k + 1}. ${pt.nom} (livre, chapitre ${pt.ch}). `), pt.texte])),
      planOuvert
        ? p(['Pour aller plus loin, je peux t’écrire ton plan d’action personnalisé. Ce n’est pas une IA : je lis tes réponses une par une et je l’écris moi-même. Tu le reçois par email sous ', gras(delaiPlan), '.'])
        : null,
      planOuvert ? bouton('Revoir mon diagnostic', lienDiagnostic) : null,
      p('Clément'),
    ],
  });
}

// ---------- Emails du plan d'action (commande passée depuis le diagnostic, webhook Stripe) ----------

// Commande de plan d'action pour Clément : ce qu'il doit livrer et pour quand. Les réponses du pilote sont dans
// l'email « Nouveau diagnostic », reçu à la même adresse (même email client).
function emailPlanInterne({ nom, email, reference, variante, options, lienVideo, usageLibelle, montant, commandeLe,
  echeancePlan, delaiLivreH, delaiAnalyseH, lienDashboard, sessionId, livreAEnvoyer }) {
  const nomAffiche = String(nom || '').replace(/\s+/g, ' ').trim().slice(0, 80) || email || 'client sans nom';
  const commande = ["Plan d'action"].concat(options.livre ? ['livre digital'] : [], options.analyse ? ["analyse d'onboard"] : []);
  return composer({
    client: false,
    piedInterne: PIED_WEBHOOK,
    sujet: `Nouveau plan d'action : ${nomAffiche}`,
    preheader: `Plan à envoyer avant le ${echeancePlan}.`,
    tags: ['interne', 'plan'],
    blocs: [
      titre("Nouveau plan d'action"),
      p(['Plan à envoyer avant le ', gras(echeancePlan), ' (heure de Paris). Ses réponses sont dans l’email « Nouveau diagnostic », reçu à la même adresse.']),
      tableau([
        ['Client', nom || '(non renseigné)'],
        ['Email', email || '(non renseigné)'],
        ['Commande', `${commande.join(' + ')}${options.deduites ? ' (déduit du montant payé)' : ''}`],
        ['Montant payé', montant],
        ['Identifiant du diagnostic', reference || '(aucun)'],
        ['Variante du lien', variante || '(non renseignée)'],
        options.analyse ? ['Vidéo onboard', lienVideo ? lien(lienVideo, lienVideo) : 'Pas de lien : je le lui ai demandé dans la confirmation'] : null,
        options.analyse ? ["Accord d'utilisation", usageLibelle] : null,
        ["Échéance du plan d'action", `${echeancePlan} (heure de Paris)`],
        options.livre ? ['Échéance du livre digital', livreAEnvoyer ? `Sous ${delaiLivreH} h, à envoyer à la main` : 'Envoyé dans la confirmation'] : null,
        options.analyse ? ["Échéance de l'analyse", `Sous ${delaiAnalyseH} h après réception de la vidéo`] : null,
        ['Commandé le', `${commandeLe} (heure de Paris)`],
        ['Paiement Stripe', lienDashboard ? lien('Ouvrir dans le Dashboard', lienDashboard) : sessionId],
      ].filter(Boolean)),
      livreAEnvoyer
        ? p([gras('Livre digital à envoyer à la main : '), 'les adresses du livre et du tableur ne sont pas réglées dans Netlify (GUIDE_PDF_URL, TABLEUR_URL).'])
        : null,
      p('La confirmation est partie au client.', 'attenue'),
    ],
  });
}

// Confirmation au client : le plan arrive, écrit à la main ; le livre et le tableur s'il les a pris ;
// la demande du lien vidéo s'il a pris l'analyse sans le donner.
function emailPlanClient({ prenom, delaiPlan, options, fichiers, lienVideo, delaiLivreH, delaiAnalyseH }) {
  return composer({
    sujet: "Ta commande est bien reçue : ton plan d'action arrive",
    preheader: `Ton plan d'action arrive sous ${delaiPlan}.`,
    tags: ['plan', 'confirmation'],
    blocs: [
      titre('Commande bien reçue'),
      p(salutation(prenom)),
      p(['Merci pour ta confiance. Je lis tes réponses une par une et j’écris ton plan d’action moi-même, sans IA. Tu le reçois par email sous ', gras(delaiPlan), '.']),
      options.livre && fichiers ? p([gras('Ton livre digital'), ' : le voici, avec ton tableur de réglages.']) : null,
      options.livre && fichiers ? bouton('Télécharger le livre', fichiers.guide) : null,
      options.livre && fichiers ? bouton('Télécharger le tableur', fichiers.tableur, 'secondaire') : null,
      options.livre && fichiers ? p('Garde cet email : ces deux liens te servent à les retélécharger.', 'attenue') : null,
      options.livre && !fichiers ? p(`Ton livre digital et ton tableur de réglages arrivent par email sous ${delaiLivreH} h.`) : null,
      options.analyse && lienVideo ? p(['Ton analyse d’onboard : j’ai bien reçu le lien de ta vidéo. Elle arrive par email sous ', gras(`${delaiAnalyseH} h`), '.']) : null,
      options.analyse && !lienVideo
        ? p(['Pour ton analyse d’onboard, il me manque ta vidéo. ', gras('Réponds à cet email avec son lien'), ` (YouTube non répertorié, Drive, WeTransfer). L’analyse arrive sous ${delaiAnalyseH} h après réception.`])
        : null,
      p('Clément'),
    ],
  });
}

// Alerte interne : la confirmation du plan n'est pas partie (la commande, elle, est arrivée).
function emailAlertePlan({ nom, email, raison }) {
  return composer({
    client: false,
    piedInterne: PIED_WEBHOOK,
    sujet: `Confirmation non envoyée : ${String(nom || email || "plan d'action").replace(/\s+/g, ' ').slice(0, 80)}`,
    tags: ['interne', 'plan', 'alerte'],
    blocs: [
      titre('Confirmation non envoyée'),
      p(["L'email « Nouveau plan d'action » est arrivé, mais la confirmation au client a échoué : ", gras(raison || 'erreur inconnue'), '.']),
      p(['Écris-lui à la main : ', gras(email || '(email inconnu)'), '.']),
    ],
  });
}

module.exports = {
  MENTION_LEGALE,
  LIBELLE_RETRACTATION,
  LIBELLE_DESINSCRIPTION,
  // Briques et assemblage, pour les modèles rangés dans d'autres fichiers (emails-lecteurs.js).
  composer,
  briques: Object.freeze({ gras, p, titre, tableau, lien, bouton, salutation }),
  emailAccuseRetractation,
  emailCopieRetractation,
  emailDebriefInterne,
  emailDebriefClient,
  emailAlerteDebrief,
  emailDiagnosticInterne,
  emailDiagnosticClient,
  emailPlanInterne,
  emailPlanClient,
  emailAlertePlan,
};
