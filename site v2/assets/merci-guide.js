/* ============================================================
   Clem Kart Racing : merci-guide.js (page /merci-guide)
   Stripe renvoie l acheteur du livre ici avec ?session_id=cs_... (reglage du lien de paiement).

   1. Livraison (20/12/2026). Le script demande les liens du livre et du tableur a la fonction
      livre-acces, puis les affiche. Etats du bloc [data-livraison] (attribut data-etat, zones [data-si]) :
        attente (demande en cours), pret (boutons remplis), test (paiement de test), expire (plus de
        apres_achat.acces_jours jours), repli (pas de session, erreur : texte qui renvoie vers l email
        de livraison). Sans script, le repli reste affiche : la page ne casse jamais.

   2. Fenetres (decision de Clement du 21/12/2026 : « des fenetres qui arrivent les unes apres les
      autres », pas une page a faire defiler). Les blocs [data-fenetre] deviennent des ecrans plein ecran,
      un seul visible a la fois, dans l ordre de la page. On avance par [data-suivant] (« Continuer »,
      « Plus tard ») ; un clic sur « Telecharger mon livre » ouvre le livre dans un nouvel onglet et passe
      a la fenetre suivante, pour qu elle attende le pilote a son retour. L adresse porte le nom de la
      fenetre (#analyse) : le bouton retour du telephone revient a la fenetre d avant, un rechargement
      reprend au meme endroit. Le suivi (site.js) recoit merci_fenetre : fenetre vue, ou passee.

   Rien n est stocke, aucune donnee ne part ailleurs que vers les fonctions du site.
   ============================================================ */
(function () {
  'use strict';
  var doc = document;
  var FORMAT_SESSION = /^cs_(live|test)_[A-Za-z0-9]{10,200}$/;
  var DELAI_APRES_TELECHARGEMENT_MS = 600;

  function suivre(meta) {
    if (typeof window.ckrTrack === 'function') window.ckrTrack('merci_fenetre', meta);
  }

  /* ---------- 1. Livraison ---------- */
  function livrer() {
    var bloc = doc.querySelector('[data-livraison]');
    if (!bloc || !window.fetch || !window.URLSearchParams) return;
    var session = new URLSearchParams(window.location.search).get('session_id') || '';
    if (!FORMAT_SESSION.test(session)) return;

    function etat(nom) {
      bloc.setAttribute('data-etat', nom);
      var zones = bloc.querySelectorAll('[data-si]');
      for (var i = 0; i < zones.length; i++) zones[i].hidden = zones[i].getAttribute('data-si') !== nom;
    }
    function remplir(cle, url) {
      var liens = doc.querySelectorAll('[data-lien="' + cle + '"]');
      var valide = Boolean(url) && /^https:\/\//.test(url);
      for (var i = 0; i < liens.length; i++) {
        if (valide) liens[i].href = url;
        liens[i].hidden = !valide;
      }
    }

    etat('attente');
    fetch('/.netlify/functions/livre-acces?session_id=' + encodeURIComponent(session), { credentials: 'omit', cache: 'no-store' })
      .then(function (r) { return r.json().catch(function () { return { ok: false }; }); })
      .then(function (d) {
        if (d && d.ok && d.test) { etat('test'); return; }
        if (d && d.ok && d.guide) {
          remplir('guide', d.guide);
          remplir('tableur', d.tableur);
          var titre = doc.querySelector('[data-merci-titre]');
          if (titre && d.prenom) titre.textContent = 'Merci ' + d.prenom + '. Ton livre est à toi.';
          etat('pret');
          return;
        }
        etat(d && d.erreur === 'expire' ? 'expire' : 'repli');
      })
      .catch(function () { etat('repli'); });
  }

  /* ---------- 2. Fenetres ---------- */
  function enchainer() {
    var racine = doc.querySelector('[data-fenetres]');
    if (!racine) return;
    var fenetres = Array.prototype.slice.call(racine.querySelectorAll('[data-fenetre]'));
    if (fenetres.length < 2) return;
    var noms = fenetres.map(function (f) { return f.getAttribute('data-fenetre'); });
    var progression = racine.querySelector('[data-progression]');
    var marques = progression ? progression.querySelectorAll('li') : [];
    var actuelle = -1;

    function indexDepuisAdresse() {
      var i = noms.indexOf(window.location.hash.replace('#', ''));
      return i < 0 ? 0 : i;
    }

    function montrer(i, options) {
      var o = options || {};
      var cible = Math.max(0, Math.min(fenetres.length - 1, i));
      if (cible === actuelle) return;
      actuelle = cible;
      fenetres.forEach(function (f, k) {
        f.hidden = k !== cible;
        f.classList.toggle('est-active', k === cible);
      });
      for (var m = 0; m < marques.length; m++) marques[m].classList.toggle('est-faite', m <= cible);
      doc.documentElement.setAttribute('data-fenetre-active', noms[cible]);

      var adresse = window.location.pathname + window.location.search + '#' + noms[cible];
      if (window.history && window.history.replaceState) {
        if (o.ajouterHistorique) window.history.pushState({ fenetre: noms[cible] }, '', adresse);
        else window.history.replaceState({ fenetre: noms[cible] }, '', adresse);
      }
      window.scrollTo(0, 0);
      if (o.focus) {
        var titre = fenetres[cible].querySelector('h1, h2');
        if (titre && titre.focus) titre.focus({ preventScroll: true });
      }
      suivre({ fenetre: noms[cible], ordre: cible + 1 });
    }

    function suivante(depuis) {
      if (depuis !== actuelle) return;
      montrer(actuelle + 1, { ajouterHistorique: true, focus: true });
    }

    doc.documentElement.classList.add('en-fenetres');
    var boutons = racine.querySelectorAll('[data-suivant]');
    for (var b = 0; b < boutons.length; b++) boutons[b].hidden = false;
    if (progression) progression.hidden = false;

    racine.addEventListener('click', function (e) {
      var el = e.target && e.target.closest ? e.target : null;
      if (!el) return;
      if (el.closest('[data-suivant]')) {
        suivre({ fenetre: noms[actuelle], action: 'plus_tard' });
        suivante(actuelle);
        return;
      }
      // Le livre seulement : le tableur reste a portee, et il se retrouve dans la derniere fenetre
      var lien = el.closest('[data-lien="guide"]');
      if (lien && actuelle === 0) {
        var depuis = actuelle;
        window.setTimeout(function () { suivante(depuis); }, DELAI_APRES_TELECHARGEMENT_MS);
      }
    });
    window.addEventListener('popstate', function () { montrer(indexDepuisAdresse(), { focus: true }); });

    montrer(indexDepuisAdresse(), {});
  }

  enchainer();
  livrer();
})();
