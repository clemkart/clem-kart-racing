'use strict';
// Parcours du livre après le paiement (décision de Clément du 20/12/2026) :
//  - webhook Stripe : email « Ton livre est là », un seul envoi par session, inscription sur la liste des lecteurs ;
//  - livre-acces : les liens du livre sur la page /merci-guide, pour une session payée et récente seulement ;
//  - suite-lecteurs : les trois emails de suite (J+3, J+12, J+25), marquage avant envoi, fenêtres, plafond ;
//  - emails : lien de désinscription, aucun lien de paiement, aucun tiret cadratin ;
//  - pages et redirections construites : bio vers /livre, porte du prix lecteur sur les seules pages acheteurs.

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { installerEnvironnement, VALEURS } = require('./aides/environnement');
const { installerFetch } = require('./aides/fetch-simule');
const F = require('./aides/fabriques');
const OFFRES = require('../../config/offres.json');
const webhook = require('../../site v2/netlify/functions/stripe-webhook');
const acces = require('../../site v2/netlify/functions/livre-acces');
const suite = require('../../site v2/netlify/functions/suite-lecteurs');
const { emailLivreClient, emailSuiteLecteur, SUITES } = require('../../site v2/netlify/lib/emails-lecteurs');
const { jetonDesinscription } = require('../../site v2/netlify/lib/desinscription');

const RACINE = path.resolve(__dirname, '..', '..');
const SITE = path.join(RACINE, 'site v2');
const CONTACTS = 'https://api.brevo.com/v3/contacts';
const RE_ATTRIBUTS = /\/v3\/contacts\/attributes\/normal\//;
const RE_CONTACT = /\/v3\/contacts\/[^/?]+$/;
const RE_LISTE = /\/v3\/contacts\/lists\/\d+\/contacts/;
const LISTE_LECTEURS = '7';
const LIEN_LIVRE = OFFRES.guide.stripe.plink;
const URL_GUIDE = 'https://fichiers.exemple.test/livre-factice.pdf';
const URL_TABLEUR = 'https://fichiers.exemple.test/feuille-factice.xlsx';
const SECRET_TEST = 'secret_webhook_test_factice_pour_tests';
const JOUR_MS = 24 * 60 * 60 * 1000;
const TIRETS = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);
const ETAPES = OFFRES.apres_achat.etapes;

// ---------- Fabriques ----------

function sessionLivre(sup = {}) {
  return {
    id: 'cs_live_a1B2c3D4e5F6g7H8',
    object: 'checkout.session',
    livemode: true,
    payment_status: 'paid',
    status: 'complete',
    payment_link: LIEN_LIVRE,
    amount_total: Math.round(OFFRES.guide.prix * 100),
    currency: 'eur',
    created: Math.floor(Date.now() / 1000) - 120,
    customer_details: { name: 'JEAN DUPONT', email: 'pilote@exemple.test' },
    ...sup,
  };
}

function signer(corps, secret, t = Math.floor(Date.now() / 1000)) {
  const v1 = crypto.createHmac('sha256', secret).update(`${t}.${corps}`).digest('hex');
  return `t=${t},v1=${v1}`;
}

function appelerWebhook(session) {
  const evt = { id: 'evt_livre', type: 'checkout.session.completed', livemode: session.livemode, created: session.created, data: { object: session } };
  const corps = JSON.stringify(evt);
  const secret = session.livemode === false ? SECRET_TEST : VALEURS.STRIPE_WEBHOOK_SECRET;
  return webhook.handler({ httpMethod: 'POST', headers: { 'stripe-signature': signer(corps, secret) }, body: corps, isBase64Encoded: false });
}

// Brevo simulé : contacts (lecture, création, mise à jour), attributs (déjà existants), envoi d'emails.
function brevoContacts(sim, { contact = null } = {}) {
  sim.sur('POST', CONTACTS, { status: 201, json: { id: 1 } });
  sim.sur('PUT', RE_CONTACT, { status: 204 });
  sim.sur('POST', RE_ATTRIBUTS, { status: 400, json: { code: 'invalid_parameter', message: 'Attribute name already exists' } });
  sim.sur('GET', RE_CONTACT, contact ? { status: 200, json: contact } : { status: 404, json: { code: 'document_not_found', message: 'Contact does not exist' } });
}

const creations = (sim) => sim.appelsVers('POST', CONTACTS).filter((a) => a.url === CONTACTS).map((a) => JSON.parse(a.corps));
const corpsReponse = (rep) => JSON.parse(rep.body);

function verifierDesinscription(email, destinataire = 'pilote@exemple.test') {
  const jeton = jetonDesinscription(destinataire);
  const attendu = `${VALEURS.SITE_URL}/.netlify/functions/desinscription?e=${encodeURIComponent(destinataire)}&t=${jeton}`;
  assert.ok(email.textContent.includes(attendu), 'lien de désinscription absent du texte');
  assert.ok(email.htmlContent.includes(attendu.replace(/&/g, '&amp;')), 'lien de désinscription absent du HTML');
  assert.equal(email.headers['List-Unsubscribe'], `<${attendu}>`);
  assert.equal(email.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
}

function verifierSansPaiementNiTiret(email) {
  for (const champ of ['subject', 'htmlContent', 'textContent']) {
    assert.ok(!/buy\.stripe\.com|\/aller\//.test(email[champ]), `lien de paiement dans ${champ}`);
    assert.ok(!TIRETS.test(email[champ]), `tiret cadratin dans ${champ}`);
  }
}

// ---------- Webhook Stripe : livraison du livre ----------

describe('webhook Stripe, livraison du livre', () => {
  let sim;
  beforeEach(() => {
    installerEnvironnement();
    process.env.STRIPE_WEBHOOK_SECRET_TEST = SECRET_TEST;
    process.env.GUIDE_PDF_URL = URL_GUIDE;
    process.env.TABLEUR_URL = URL_TABLEUR;
    process.env.BREVO_LECTEURS_LIST_ID = LISTE_LECTEURS;
    sim = installerFetch();
    F.routesParDefaut(sim);
    brevoContacts(sim);
  });
  afterEach(() => {
    sim.restaurer();
    for (const nom of ['STRIPE_WEBHOOK_SECRET_TEST', 'GUIDE_PDF_URL', 'TABLEUR_URL', 'BREVO_LECTEURS_LIST_ID']) delete process.env[nom];
  });

  it('paiement réel : email « Ton livre est là » avec les deux liens, puis inscription datée sur la liste des lecteurs', async () => {
    const session = sessionLivre();
    const rep = await appelerWebhook(session);
    assert.equal(rep.statusCode, 200);
    assert.deepEqual(corpsReponse(rep), { ok: true, livre: true, inscrit: true });

    const emails = F.emailsEnvoyes(sim);
    assert.equal(emails.length, 1);
    const [email] = emails;
    assert.equal(email.to[0].email, 'pilote@exemple.test');
    assert.equal(email.subject, 'Ton livre est là');
    assert.ok(email.htmlContent.includes(URL_GUIDE) && email.textContent.includes(URL_GUIDE));
    assert.ok(email.htmlContent.includes(URL_TABLEUR));
    assert.ok(email.textContent.includes('Jean'), 'prénom remis en forme');
    assert.ok(!email.textContent.includes('JEAN'));
    assert.ok(email.textContent.includes(`garanti ${OFFRES.guide.garantie_jours} jours`));
    assert.ok(email.textContent.includes('trois courts emails'), 'annonce des emails de suite');
    assert.ok(email.textContent.includes(`${OFFRES.routes.diagnostic}/?utm_source=email&utm_medium=lecteurs&utm_campaign=livraison`));
    verifierDesinscription(email);
    verifierSansPaiementNiTiret(email);

    const [contact, ...autres] = creations(sim);
    assert.equal(autres.length, 0);
    assert.equal(contact.email, 'pilote@exemple.test');
    assert.equal(contact.updateEnabled, true);
    assert.deepEqual(contact.listIds, [Number(LISTE_LECTEURS)]);
    assert.equal(contact.attributes.LIVRE_SESSION, session.id);
    assert.equal(contact.attributes.PRENOM, 'Jean');
    assert.equal(contact.attributes[OFFRES.apres_achat.attribut_achat], new Date(session.created * 1000).toISOString().slice(0, 10));
    assert.ok(!('emailBlacklisted' in contact), 'un désinscrit le reste');

    // Attributs vérifiés avant l'inscription (Brevo ignore en silence un attribut inconnu)
    const verifies = sim.appelsVers('POST', RE_ATTRIBUTS).map((a) => decodeURIComponent(a.url.split('/').pop())).sort();
    const attendus = [OFFRES.apres_achat.attribut_achat, 'LIVRE_SESSION', 'PRENOM', ...ETAPES.map((e) => e.attribut)].sort();
    assert.deepEqual(verifies, attendus);
  });

  it('rejeu de Stripe : la session déjà livrée ne renvoie rien', async () => {
    const session = sessionLivre();
    brevoContacts(sim, { contact: { email: 'pilote@exemple.test', attributes: { LIVRE_SESSION: session.id } } });
    const rep = await appelerWebhook(session);
    assert.equal(rep.statusCode, 200);
    assert.equal(corpsReponse(rep).deja_traite, true);
    assert.equal(F.emailsEnvoyes(sim).length, 0);
    assert.equal(creations(sim).length, 0);
  });

  it('un deuxième achat du même lecteur (autre session) est livré', async () => {
    brevoContacts(sim, { contact: { email: 'pilote@exemple.test', attributes: { LIVRE_SESSION: 'cs_live_Z9y8X7w6V5u4T3s2' } } });
    const rep = await appelerWebhook(sessionLivre());
    assert.equal(rep.statusCode, 200);
    assert.equal(F.emailsEnvoyes(sim).length, 1);
  });

  it('acheteur qui refuse les emails au paiement : le livre part, sans annonce ni liste ni date d’achat', async () => {
    const rep = await appelerWebhook(sessionLivre({ consent: { promotions: 'opt_out' } }));
    assert.equal(rep.statusCode, 200);
    assert.deepEqual(corpsReponse(rep), { ok: true, livre: true, inscrit: false });
    const [email] = F.emailsEnvoyes(sim);
    assert.ok(email.htmlContent.includes(URL_GUIDE));
    assert.ok(!email.textContent.includes('trois courts emails'));
    const [contact] = creations(sim);
    assert.equal(contact.attributes.LIVRE_SESSION, sessionLivre().id, 'la session est gardée pour ne pas livrer deux fois');
    assert.ok(!(OFFRES.apres_achat.attribut_achat in contact.attributes));
    assert.ok(!('listIds' in contact));
    // Déjà lecteur d'un achat précédent : toutes les étapes marquées, la suite ne repart pas
    for (const etape of ETAPES) assert.equal(contact.attributes[etape.attribut], 'refus');
    assert.equal(suite.etapeDue({ email: 'pilote@exemple.test', attributes: { ...contact.attributes, [OFFRES.apres_achat.attribut_achat]: new Date(Date.now() - ETAPES[0].jour * JOUR_MS).toISOString().slice(0, 10) } }, Date.now()), null);
  });

  it('paiement de test : jamais les vrais fichiers, jamais d’inscription', async () => {
    const session = sessionLivre({ id: 'cs_test_a1B2c3D4e5F6g7H8', livemode: false, payment_link: 'plink_test_livre', metadata: { produit: 'livre' } });
    const rep = await appelerWebhook(session);
    assert.equal(rep.statusCode, 200);
    assert.deepEqual(corpsReponse(rep), { ok: true, livre: true, inscrit: false });
    const [email] = F.emailsEnvoyes(sim);
    assert.ok(!email.htmlContent.includes(URL_GUIDE) && !email.textContent.includes(URL_TABLEUR));
    assert.ok(email.textContent.includes('Réponds à cet email'));
    assert.equal(creations(sim).length, 0);
  });

  it('GUIDE_PDF_URL absente : l’acheteur reçoit l’email de repli, Clément reçoit une alerte', async () => {
    delete process.env.GUIDE_PDF_URL;
    const rep = await appelerWebhook(sessionLivre());
    assert.equal(rep.statusCode, 200);
    const emails = F.emailsEnvoyes(sim);
    assert.equal(emails.length, 2);
    assert.equal(emails[0].to[0].email, 'pilote@exemple.test');
    assert.ok(emails[0].textContent.includes('Réponds à cet email'));
    assert.equal(emails[1].to[0].email, VALEURS.EMAIL_INTERNE);
    assert.match(emails[1].subject, /^Livre non envoyé par email/);
  });

  it('Brevo refuse l’envoi : 500 (Stripe réessaie) et aucune inscription', async () => {
    sim.sur('POST', F.BREVO, { status: 500, json: { message: 'panne' } });
    const rep = await appelerWebhook(sessionLivre());
    assert.equal(rep.statusCode, 500);
    assert.equal(creations(sim).length, 0);
  });

  it('Brevo illisible avant l’envoi : 500 et aucun email', async () => {
    sim.sur('GET', RE_CONTACT, { status: 503, json: { message: 'indisponible' } });
    const rep = await appelerWebhook(sessionLivre());
    assert.equal(rep.statusCode, 500);
    assert.equal(F.emailsEnvoyes(sim).length, 0);
  });

  it('inscription refusée par Brevo : le livre est parti, 200 (pas de second envoi par Stripe)', async () => {
    sim.sur('POST', CONTACTS, { status: 500, json: { message: 'panne' } });
    sim.sur('POST', RE_ATTRIBUTS, { status: 400, json: { message: 'Attribute name already exists' } });
    const rep = await appelerWebhook(sessionLivre());
    assert.equal(rep.statusCode, 200);
    assert.deepEqual(corpsReponse(rep), { ok: true, livre: true, inscrit: false });
    const emails = F.emailsEnvoyes(sim);
    assert.equal(emails.length, 2, 'le livre, puis une alerte à Clément');
    assert.equal(emails[0].to[0].email, 'pilote@exemple.test');
    assert.equal(emails[1].to[0].email, VALEURS.EMAIL_INTERNE);
    assert.ok(emails[1].textContent.includes('pilote@exemple.test'));
  });

  it('liste des lecteurs non réglée : le livre part, aucune liste', async () => {
    delete process.env.BREVO_LECTEURS_LIST_ID;
    const rep = await appelerWebhook(sessionLivre());
    assert.equal(corpsReponse(rep).inscrit, false);
    const [contact] = creations(sim);
    assert.ok(!('listIds' in contact));
  });
});

// ---------- livre-acces : les liens sur la page /merci-guide ----------

describe('fonction livre-acces', () => {
  let sim;
  let compteur = 0;
  const appeler = (sessionId, { methode = 'GET', adresse } = {}) => acces.handler({
    httpMethod: methode,
    headers: { 'x-nf-client-connection-ip': adresse || `198.51.100.${(compteur += 1) % 250}` },
    queryStringParameters: sessionId === undefined ? {} : { session_id: sessionId },
  });
  const ID = 'cs_live_a1B2c3D4e5F6g7H8';
  const stripeRenvoie = (session, status = 200) => sim.sur('GET', `${F.STRIPE}/checkout/sessions/`, { status, json: session });

  beforeEach(() => {
    installerEnvironnement();
    process.env.STRIPE_READ_KEY = 'cle_lecture_factice_pour_tests';
    process.env.GUIDE_PDF_URL = URL_GUIDE;
    process.env.TABLEUR_URL = URL_TABLEUR;
    sim = installerFetch();
  });
  afterEach(() => {
    sim.restaurer();
    for (const nom of ['STRIPE_READ_KEY', 'GUIDE_PDF_URL', 'TABLEUR_URL']) delete process.env[nom];
  });

  it('session payée et récente : les deux liens et le prénom, jamais l’email', async () => {
    stripeRenvoie(sessionLivre({ id: ID }));
    const rep = await appeler(ID);
    assert.equal(rep.statusCode, 200);
    assert.deepEqual(corpsReponse(rep), { ok: true, prenom: 'Jean', guide: URL_GUIDE, tableur: URL_TABLEUR });
    assert.ok(!rep.body.includes('pilote@exemple.test'));
    const [appel] = sim.appelsVers('GET', `${F.STRIPE}/checkout/sessions/`);
    assert.equal(appel.url, `${F.STRIPE}/checkout/sessions/${ID}`);
    assert.equal(appel.entetes.authorization, 'Bearer cle_lecture_factice_pour_tests');
  });

  it('le livre au prix lecteur (livré par la page Stripe, pas par le webhook) n’ouvre pas l’accès', async () => {
    stripeRenvoie(sessionLivre({ id: ID, payment_link: OFFRES.equitable.guide_lecteur.stripe.plink }));
    assert.equal((await appeler(ID)).statusCode, 404);
  });

  it('identifiant mal formé ou absent : 400, Stripe n’est pas appelé', async () => {
    for (const id of [undefined, '', 'cs_live_court', 'pi_3Abc1234567890', 'cs_live_../../v1/customers', `cs_live_${'a'.repeat(250)}`]) {
      const rep = await appeler(id);
      assert.equal(rep.statusCode, 400, String(id));
    }
    assert.equal(sim.appels.length, 0);
  });

  it('refus : autre produit 404, inconnue chez Stripe 404, non payée 409, trop ancienne 410', async () => {
    stripeRenvoie(sessionLivre({ id: ID, payment_link: OFFRES.debrief.stripe.plink }));
    const autre = await appeler(ID);
    assert.deepEqual([autre.statusCode, corpsReponse(autre).erreur], [404, 'introuvable']);
    stripeRenvoie({ error: { message: 'No such checkout.session' } }, 404);
    assert.equal((await appeler(ID)).statusCode, 404);
    stripeRenvoie(sessionLivre({ id: ID, payment_status: 'unpaid' }));
    assert.equal((await appeler(ID)).statusCode, 409);
    const vieille = Math.floor((Date.now() - (acces.ACCES_JOURS + 1) * JOUR_MS) / 1000);
    stripeRenvoie(sessionLivre({ id: ID, created: vieille }));
    const rep = await appeler(ID);
    assert.equal(rep.statusCode, 410);
    assert.equal(corpsReponse(rep).erreur, 'expire');
  });

  it('paiement de test : réponse « test », jamais les vrais liens', async () => {
    stripeRenvoie(sessionLivre({ id: 'cs_test_a1B2c3D4e5F6g7H8', livemode: false }));
    const rep = await appeler('cs_test_a1B2c3D4e5F6g7H8');
    assert.equal(rep.statusCode, 200);
    assert.deepEqual(corpsReponse(rep), { ok: true, test: true, prenom: 'Jean', guide: '', tableur: '' });
  });

  it('clé de lecture ou adresse du livre absente, Stripe en panne : 503', async () => {
    delete process.env.STRIPE_READ_KEY;
    assert.equal((await appeler(ID)).statusCode, 503);
    process.env.STRIPE_READ_KEY = 'cle_lecture_factice_pour_tests';
    stripeRenvoie({ error: { message: 'panne' } }, 500);
    assert.equal((await appeler(ID)).statusCode, 503);
    stripeRenvoie(sessionLivre({ id: ID }));
    delete process.env.GUIDE_PDF_URL;
    assert.equal((await appeler(ID)).statusCode, 503);
  });

  it('méthode autre que GET : 405 ; plus de 20 demandes en 10 min depuis une adresse : 429', async () => {
    assert.equal((await appeler(ID, { methode: 'POST' })).statusCode, 405);
    stripeRenvoie(sessionLivre({ id: ID }));
    const statuts = [];
    for (let i = 0; i < 21; i++) statuts.push((await appeler(ID, { adresse: '192.0.2.99' })).statusCode);
    assert.equal(statuts.filter((s) => s === 200).length, 20);
    assert.equal(statuts[20], 429);
  });
});

// ---------- suite-lecteurs : les trois emails de suite ----------

describe('suite-lecteurs, choix de l’étape', () => {
  const maintenant = Date.parse('2026-12-20T09:15:00Z');
  const contact = (joursDepuisAchat, attributs = {}, sup = {}) => ({
    email: 'pilote@exemple.test',
    emailBlacklisted: false,
    attributes: { [OFFRES.apres_achat.attribut_achat]: new Date(maintenant - joursDepuisAchat * JOUR_MS).toISOString().slice(0, 10), ...attributs },
    ...sup,
  });
  const nom = (c) => (suite.etapeDue(c, maintenant) || {}).sujet || null;

  it('une étape par fenêtre, rien entre les fenêtres', () => {
    const fenetre = OFFRES.apres_achat.fenetre_jours;
    assert.equal(nom(contact(0)), null);
    assert.equal(nom(contact(ETAPES[0].jour - 1)), null);
    for (const etape of ETAPES) {
      assert.equal(nom(contact(etape.jour)), etape.sujet);
      assert.equal(nom(contact(etape.jour + fenetre - 1)), etape.sujet);
    }
    assert.equal(nom(contact(ETAPES[0].jour + fenetre)), null);
    assert.equal(nom(contact(ETAPES[ETAPES.length - 1].jour + fenetre)), null);
    assert.equal(nom(contact(200)), null);
  });

  it('jamais deux fois la même étape, jamais une étape après une suivante', () => {
    const [j3, j12, j25] = ETAPES;
    assert.equal(nom(contact(j3.jour + 1, { [j3.attribut]: '2026-12-01' })), null);
    assert.equal(nom(contact(j12.jour, { [j3.attribut]: '2026-12-01' })), j12.sujet);
    assert.equal(nom(contact(j12.jour, { [j25.attribut]: '2026-12-01' })), null);
    assert.equal(nom(contact(j25.jour, { [j12.attribut]: '2026-12-01' })), j25.sujet);
  });

  it('désinscrit, sans date d’achat ou date illisible : rien', () => {
    assert.equal(nom(contact(ETAPES[0].jour, {}, { emailBlacklisted: true })), null);
    assert.equal(nom({ email: 'a@exemple.test', attributes: {} }), null);
    assert.equal(nom({ email: 'a@exemple.test', attributes: { [OFFRES.apres_achat.attribut_achat]: 'hier' } }), null);
  });
});

describe('suite-lecteurs, envoi', () => {
  let sim;
  const date = (jours) => new Date(Date.now() - jours * JOUR_MS).toISOString().slice(0, 10);
  const lecteur = (email, jours, sup = {}) => ({ email, emailBlacklisted: false, attributes: { [OFFRES.apres_achat.attribut_achat]: date(jours), PRENOM: 'Léa' }, ...sup });
  const listeRenvoie = (contacts) => sim.sur('GET', RE_LISTE, { status: 200, json: { contacts, count: contacts.length } });

  beforeEach(() => {
    installerEnvironnement();
    process.env.BREVO_LECTEURS_LIST_ID = LISTE_LECTEURS;
    sim = installerFetch();
    F.routesParDefaut(sim);
    brevoContacts(sim);
  });
  afterEach(() => {
    sim.restaurer();
    delete process.env.BREVO_LECTEURS_LIST_ID;
  });

  it('marque l’étape AVANT d’envoyer, un email par lecteur dû, désinscrits ignorés', async () => {
    listeRenvoie([
      lecteur('j3@exemple.test', ETAPES[0].jour),
      lecteur('j12@exemple.test', ETAPES[1].jour + 1),
      lecteur('trop-tot@exemple.test', 1),
      lecteur('desinscrit@exemple.test', ETAPES[0].jour, { emailBlacklisted: true }),
    ]);
    const rep = await suite.handler();
    assert.equal(rep.statusCode, 200);

    const emails = F.emailsEnvoyes(sim);
    assert.deepEqual(emails.map((e) => e.to[0].email).sort(), ['j12@exemple.test', 'j3@exemple.test']);
    const j3 = emails.find((e) => e.to[0].email === 'j3@exemple.test');
    const j12 = emails.find((e) => e.to[0].email === 'j12@exemple.test');
    assert.equal(j3.subject, SUITES.diagnostic.sujet);
    assert.ok(j3.textContent.includes('Léa'));
    assert.ok(j3.textContent.includes(`${OFFRES.routes.diagnostic}/?utm_source=email&utm_medium=lecteurs&utm_campaign=j3`));
    assert.equal(j12.subject, SUITES.analyse.sujet);
    assert.ok(j12.textContent.includes(`${OFFRES.routes.lecteurs}?utm_source=email&utm_medium=lecteurs&utm_campaign=j12#analyse`));
    assert.ok(j12.textContent.includes(F.normaliser(OFFRES.equitable.debrief_lecteur.prix_affiche)), 'prix lecteur');
    verifierDesinscription(j3, 'j3@exemple.test');
    for (const email of emails) verifierSansPaiementNiTiret(email);

    // Pour chaque lecteur : le PUT de son étape vient avant son email
    for (const [adresse, etape] of [['j3@exemple.test', ETAPES[0]], ['j12@exemple.test', ETAPES[1]]]) {
      const iPut = sim.appels.findIndex((a) => a.methode === 'PUT' && a.url.endsWith(encodeURIComponent(adresse)));
      const iEmail = sim.appels.findIndex((a) => a.url === F.BREVO && JSON.parse(a.corps).to[0].email === adresse);
      assert.ok(iPut >= 0 && iPut < iEmail, `${adresse} : marquage avant envoi`);
      const marque = JSON.parse(sim.appels[iPut].corps).attributes;
      assert.deepEqual(Object.keys(marque), [etape.attribut]);
      assert.match(marque[etape.attribut], /^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it('marquage refusé par Brevo : aucun email (on rate un email plutôt que d’en doubler un)', async () => {
    listeRenvoie([lecteur('j3@exemple.test', ETAPES[0].jour)]);
    sim.sur('PUT', RE_CONTACT, { status: 500, json: { message: 'panne' } });
    assert.equal((await suite.handler()).statusCode, 200);
    assert.equal(F.emailsEnvoyes(sim).length, 0);
  });

  it('attributs non vérifiables : le run s’arrête avant de lire la liste', async () => {
    sim.sur('POST', RE_ATTRIBUTS, { status: 500, json: { message: 'panne' } });
    listeRenvoie([lecteur('j3@exemple.test', ETAPES[0].jour)]);
    assert.equal((await suite.handler()).statusCode, 500);
    assert.equal(sim.appelsVers('GET', RE_LISTE).length, 0);
    assert.equal(F.emailsEnvoyes(sim).length, 0);
  });

  it(`au plus ${suite.MAX_ENVOIS} emails par run`, async () => {
    listeRenvoie(Array.from({ length: suite.MAX_ENVOIS + 5 }, (_, i) => lecteur(`l${i}@exemple.test`, ETAPES[0].jour)));
    await suite.handler();
    assert.equal(F.emailsEnvoyes(sim).length, suite.MAX_ENVOIS);
  });

  it('liste non réglée : rien ne part ; clé Brevo absente : 500', async () => {
    delete process.env.BREVO_LECTEURS_LIST_ID;
    assert.equal((await suite.handler()).statusCode, 200);
    assert.equal(sim.appels.length, 0);
    process.env.BREVO_LECTEURS_LIST_ID = LISTE_LECTEURS;
    delete process.env.BREVO_API_KEY;
    assert.equal((await suite.handler()).statusCode, 500);
    assert.equal(sim.appels.length, 0);
  });
});

// ---------- Emails des lecteurs : contenu ----------

describe('emails des lecteurs', () => {
  beforeEach(() => installerEnvironnement());
  const lien = 'https://boutique.exemple.test/.netlify/functions/desinscription?e=a%40b.test&t=0123';
  const verifier = (message) => {
    assert.ok(message.html.includes(lien.replace(/&/g, '&amp;')) && message.texte.includes(lien), 'désinscription');
    for (const champ of ['sujet', 'html', 'texte']) {
      assert.ok(!TIRETS.test(message[champ]), `tiret dans ${champ}`);
      assert.ok(!/buy\.stripe\.com|\/aller\//.test(message[champ]), `paiement dans ${champ}`);
    }
  };

  it('livraison et trois emails de suite : désinscription, aucun lien de paiement, aucun tiret', () => {
    verifier(emailLivreClient({ prenom: 'Léa', fichiers: { guide: URL_GUIDE, tableur: URL_TABLEUR }, desinscription: lien }));
    verifier(emailLivreClient({ prenom: '', fichiers: null, desinscription: lien, annonceSuite: false }));
    for (const etape of ETAPES) verifier(emailSuiteLecteur({ sujet: etape.sujet, prenom: 'Léa', desinscription: lien }));
  });

  it('le bilan rappelle la garantie seulement si demandé ; un sujet inconnu est refusé', () => {
    const avec = emailSuiteLecteur({ sujet: 'bilan', prenom: 'Léa', desinscription: lien, rappelGarantie: true });
    const sans = emailSuiteLecteur({ sujet: 'bilan', prenom: 'Léa', desinscription: lien, rappelGarantie: false });
    assert.ok(avec.texte.includes(`garanti ${OFFRES.guide.garantie_jours} jours`));
    assert.ok(!sans.texte.includes('rembourse'));
    assert.throws(() => emailSuiteLecteur({ sujet: 'promo', prenom: 'Léa', desinscription: lien }));
  });

  it('chaque étape de la config a son email, et le J+25 tombe avant la fin de la garantie', () => {
    for (const etape of ETAPES) assert.ok(SUITES[etape.sujet], etape.sujet);
    const bilan = ETAPES.find((e) => e.sujet === 'bilan');
    assert.ok(bilan.jour + OFFRES.apres_achat.fenetre_jours <= OFFRES.guide.garantie_jours, 'le rappel arrive avant la fin des 30 jours');
  });
});

// ---------- Sources : pages, redirections, tirets ----------

describe('pages et redirections du parcours', () => {
  const lire = (...morceaux) => fs.readFileSync(path.join(...morceaux), 'utf8');
  const NOUVEAUX = [
    path.join(SITE, 'merci-guide', 'index.html'),
    path.join(SITE, 'lecteurs', 'index.html'),
    path.join(SITE, '_partials', 'offres-lecteur.html'),
    path.join(SITE, 'assets', 'merci-guide.js'),
    path.join(SITE, 'assets', 'page-merci.css'),
    path.join(SITE, 'netlify', 'functions', 'livre-acces.js'),
    path.join(SITE, 'netlify', 'functions', 'suite-lecteurs.js'),
    path.join(RACINE, 'scripts', 'build.js'),
  ];

  it('aucun tiret cadratin dans les fichiers du parcours', () => {
    const fautifs = NOUVEAUX.filter((f) => TIRETS.test(lire(f))).map((f) => path.relative(RACINE, f));
    assert.deepEqual(fautifs, []);
  });

  it('les deux pages acheteurs sont hors index et le bouton de l’analyse passe par la porte du site', () => {
    for (const page of ['merci-guide', 'lecteurs']) {
      const html = lire(SITE, page, 'index.html');
      assert.match(html, /<meta name="robots" content="noindex, nofollow">/, page);
      assert.ok(!/buy\.stripe\.com/.test(html), page);
    }
    assert.ok(lire(SITE, 'lecteurs', 'index.html').includes('{{partial:offres-lecteur}}'));
    assert.ok(lire(SITE, 'merci-guide', 'index.html').includes('href="{{equitable.debrief_lecteur.aller}}"'));
    const partiel = lire(SITE, '_partials', 'offres-lecteur.html');
    assert.ok(partiel.includes('href="{{equitable.debrief_lecteur.aller}}"'));
    const toml = lire(RACINE, 'netlify.toml');
    assert.match(toml, /for = "\/lecteurs\*"\s+\[headers\.values\]\s+X-Robots-Tag = "noindex, nofollow"/);
    assert.match(toml, /\[functions\."suite-lecteurs"\]\s+schedule = "[^"]+"/);
  });

  it('merci-guide : quatre fenêtres dans l’ordre, le livre d’abord, une sortie sur chaque offre', () => {
    const html = lire(SITE, 'merci-guide', 'index.html');
    const fenetres = [...html.matchAll(/<section class="fenetre"[^>]*data-fenetre="([a-z]+)"[\s\S]*?<\/section>/g)];
    assert.deepEqual(fenetres.map((m) => m[1]), ['livre', 'analyse', 'journee', 'diagnostic']);
    const [livre, analyse, journee, diagnostic] = fenetres.map((m) => m[0]);
    assert.ok(livre.includes('data-lien="guide"') && livre.includes('data-livraison'), 'le téléchargement est dans la première fenêtre');
    for (const [nom, bloc] of [['livre', livre], ['analyse', analyse], ['journee', journee]]) {
      assert.match(bloc, /<button type="button" class="fenetre-suite" data-suivant hidden>[^<]+<\/button>/, nom + ' : une sortie, cachée sans script');
    }
    assert.ok(!diagnostic.includes('data-suivant'), 'la dernière fenêtre ne mène nulle part');
    assert.ok(diagnostic.includes('data-lien="guide"'), 'le livre se retrouve à la fin');
    assert.ok(analyse.includes('{{equitable.debrief_lecteur.aller}}') && journee.includes('{{routes.journee}}') && diagnostic.includes('{{routes.diagnostic}}/'));
    assert.ok(!/date limite[^<]*(?:aujourd|ce soir|minuit)|expire|plus que \d/i.test(analyse), 'aucune fausse urgence sur le prix lecteur');
    assert.ok(/Sans date limite/.test(analyse));
  });

  it('merci-guide.js : un seul événement de suivi, accepté par track-site', () => {
    const js = lire(SITE, 'assets', 'merci-guide.js');
    const types = [...js.matchAll(/ckrTrack\('([a-z_]+)'/g)].map((m) => m[1]);
    assert.deepEqual([...new Set(types)], ['merci_fenetre']);
    assert.match(lire(SITE, 'netlify', 'functions', 'track-site.js'), /'merci_fenetre',/);
  });

  it('merci-guide.js : appelle livre-acces avec la session de l’adresse, rien d’autre', () => {
    const js = lire(SITE, 'assets', 'merci-guide.js');
    assert.ok(js.includes("'/.netlify/functions/livre-acces?session_id=' + encodeURIComponent(session)"));
    assert.ok(js.includes(acces.FORMAT_SESSION.source), 'même format de session que la fonction');
    assert.ok(!/localStorage|sessionStorage|document\.cookie|innerHTML/.test(js));
  });

  it('dist/_redirects (après le build) : bio vers la page de vente en 302 forcé, porte du prix lecteur écrite', { skip: !fs.existsSync(path.join(RACINE, 'dist', '_redirects')) }, () => {
    const lignes = lire(RACINE, 'dist', '_redirects').split(/\r?\n/).map((l) => l.trim().split(/\s+/).join(' '));
    const cible = OFFRES.bio.cible;
    assert.ok(lignes.includes(`${OFFRES.routes.liens} ${cible} 302!`), 'liens sans barre');
    assert.ok(lignes.includes(`${OFFRES.routes.liens}/ ${cible} 302!`), 'liens avec barre');
    const lecteur = OFFRES.equitable.debrief_lecteur;
    assert.ok(lignes.includes(`${lecteur.aller} ${lecteur.stripe.url} 302`));
    const porteGuide = OFFRES.equitable.guide_lecteur.aller || '/aller/guide-lecteur';
    assert.ok(!lignes.some((l) => l.startsWith(`${porteGuide} `)), 'le guide au prix lecteur n a pas de porte');
  });
});
