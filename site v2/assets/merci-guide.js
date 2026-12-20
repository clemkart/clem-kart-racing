/* ============================================================
   Clem Kart Racing : merci-guide.js (page /merci-guide, 20/12/2026)
   Stripe renvoie l acheteur du livre ici avec ?session_id=cs_... (reglage du lien de paiement).
   Le script demande les liens du livre et du tableur a la fonction livre-acces, puis les affiche.
   Etats du bloc [data-livraison] (attribut data-etat, zones [data-si]) :
     attente (demande en cours), pret (boutons remplis), test (paiement de test), expire (plus de
     apres_achat.acces_jours jours), repli (pas de session, erreur, script bloque : texte qui renvoie
     vers l email de livraison). Sans script, le repli reste affiche : la page ne casse jamais.
   Rien n est stocke, aucune donnee ne part ailleurs que vers la fonction du site.
   ============================================================ */
(function () {
  'use strict';
  var bloc = document.querySelector('[data-livraison]');
  if (!bloc || !window.fetch || !window.URLSearchParams) return;
  var session = new URLSearchParams(window.location.search).get('session_id') || '';
  if (!/^cs_(live|test)_[A-Za-z0-9]{10,200}$/.test(session)) return;

  function etat(nom) {
    bloc.setAttribute('data-etat', nom);
    var zones = bloc.querySelectorAll('[data-si]');
    for (var i = 0; i < zones.length; i++) zones[i].hidden = zones[i].getAttribute('data-si') !== nom;
  }
  function remplir(cle, url) {
    var a = bloc.querySelector('[data-lien="' + cle + '"]');
    if (!a) return;
    if (url && /^https:\/\//.test(url)) { a.href = url; a.hidden = false; } else { a.hidden = true; }
  }

  etat('attente');
  fetch('/.netlify/functions/livre-acces?session_id=' + encodeURIComponent(session), { credentials: 'omit', cache: 'no-store' })
    .then(function (r) { return r.json().catch(function () { return { ok: false }; }); })
    .then(function (d) {
      if (d && d.ok && d.test) { etat('test'); return; }
      if (d && d.ok && d.guide) {
        remplir('guide', d.guide);
        remplir('tableur', d.tableur);
        var titre = document.querySelector('[data-merci-titre]');
        if (titre && d.prenom) titre.textContent = 'Merci ' + d.prenom + '. Ton livre est à toi.';
        etat('pret');
        return;
      }
      etat(d && d.erreur === 'expire' ? 'expire' : 'repli');
    })
    .catch(function () { etat('repli'); });
})();
