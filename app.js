// Mon Suivi Budget — connexion Google + données Firestore (users/{uid}/months/{AAAA-MM})
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import { getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signInWithRedirect, signOut } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, doc, collection, getDocs, setDoc, deleteDoc, writeBatch } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

// Identifiants publics du projet (la sécurité est assurée par les règles Firestore)
const firebaseConfig = {
  apiKey: "AIzaSyAWiUsH8aujOMlV5n84SZStsAMevFZSIdA",
  authDomain: "mon-suivi-budget-4a05c.firebaseapp.com",
  projectId: "mon-suivi-budget-4a05c",
  storageBucket: "mon-suivi-budget-4a05c.firebasestorage.app",
  messagingSenderId: "1067030535951",
  appId: "1:1067030535951:web:fdd113369e03307664a87a"
};
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
let db;
try { db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) }); }
catch (e) { db = initializeFirestore(app, {}); }

// ---------- Paramètres ----------
const CATS = ['Revenus','Logement','Énergie','Télécom','Assurances','Banque','Enfants','Épargne','Courses','Carburant','Santé','Transport','Loisirs','Maison','Cadeaux','Imprévus','Autre'];
// Lignes proposées au tout premier mois (modifiables ensuite)
const TEMPLATE = [
  ['in','Salaire','Revenus'],['in','SCPI','Revenus'],['in','Contribution facture Cécile','Revenus'],
  ['fix','FREE MOBILE','Télécom'],['fix','Fibre','Télécom'],['fix','Assurance crédit','Assurances'],['fix','Facture Gaz','Énergie'],['fix','Facture élec','Énergie'],['fix','Crédit immo','Logement'],['fix','Assurance maison','Assurances'],['fix','Cotisation bancaire','Banque'],['fix','Sim Bouygues','Télécom'],['fix','Sim Red','Télécom'],['fix','Cantine Anais','Enfants'],['fix','Cantine Florian','Enfants'],['fix','Virement SCPI','Épargne'],['fix','Virement PEA','Épargne']
];
const MOIS = ['janvier','février','mars','avril','mai','juin','juillet','août','septembre','octobre','novembre','décembre'];

// ---------- Outils ----------
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const eur = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
const fmt = n => eur.format(n || 0);
const num = n => (n || 0).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const parse = s => { const v = parseFloat(String(s).replace(/\s|€/g, '').replace(',', '.')); return isFinite(v) ? Math.round(v * 100) / 100 : 0; };
const uid = () => Math.random().toString(36).slice(2, 10);
const mLabel = k => { const [y, m] = k.split('-'); return MOIS[+m - 1].replace(/^./, c => c.toUpperCase()) + ' ' + y; };
const nextKey = k => { let [y, m] = k.split('-').map(Number); m++; if (m > 12) { m = 1; y++; } return y + '-' + String(m).padStart(2, '0'); };
const prevKey = k => { let [y, m] = k.split('-').map(Number); m--; if (m < 1) { m = 12; y--; } return y + '-' + String(m).padStart(2, '0'); };
const todayKey = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); };
const todayDate = () => { const d = new Date(); return todayKey() + '-' + String(d.getDate()).padStart(2, '0'); };
const isEp = l => l.type !== 'in' && l.cat === 'Épargne';
const validKey = k => /^\d{4}-(0[1-9]|1[0-2])$/.test(k);

// ---------- État ----------
let user = null;
let S = { months: {} };
const ui = { month: null, tab: 'M', year: null };
const keys = () => Object.keys(S.months).sort();
const M = () => S.months[ui.month];
const prevOf = k => { const ks = keys().filter(x => x < k); return ks.length ? S.months[ks[ks.length - 1]] : null; };

// ---------- Enregistrement Firestore ----------
const monthRef = k => doc(db, 'users', user.uid, 'months', k);
const timers = {};
let pending = 0;
function setStatus(t) { $('#status').textContent = t; }
function persist(k) {
  clearTimeout(timers[k]);
  setStatus('Enregistrement…');
  timers[k] = setTimeout(async () => {
    timers[k] = null;
    pending++;
    try { await setDoc(monthRef(k), { lines: S.months[k].lines, updatedAt: Date.now() }); }
    catch (e) { console.error(e); setStatus('⚠ Erreur d\'enregistrement'); pending--; return; }
    pending--;
    if (!pending) setStatus('Enregistré ✓');
  }, 400);
}
// Prévient si on ferme l'onglet pendant un enregistrement
window.addEventListener('beforeunload', e => { if (pending || Object.values(timers).some(Boolean)) e.preventDefault(); });

async function loadAll() {
  const snap = await getDocs(collection(db, 'users', user.uid, 'months'));
  S = { months: {} };
  snap.forEach(d => { if (validKey(d.id)) S.months[d.id] = { lines: d.data().lines || [] }; });
  setDoc(doc(db, 'users', user.uid), { name: user.displayName || '', email: user.email || '', lastLogin: Date.now() }, { merge: true }).catch(() => {});
}

// ---------- Mois ----------
function createNext(startKey) {
  const ks = keys();
  let key, lines;
  if (!ks.length) {
    key = startKey || todayKey();
    lines = TEMPLATE.map(([type, label, cat]) => ({ id: uid(), type, label, cat, amt: 0, ok: false }));
  } else {
    const last = ks[ks.length - 1];
    key = nextKey(last);
    // Reprise : mêmes lignes et montants, pointages remis à zéro, dépenses CB vidées
    lines = S.months[last].lines.filter(l => l.type !== 'cb').map(l => ({ ...l, id: uid(), ok: false }));
  }
  S.months[key] = { lines };
  ui.month = key;
  persist(key);
  render();
}

function sums(m) {
  const r = { in: 0, inOk: 0, fix: 0, cb: 0, outOk: 0, ep: 0, dep: 0, cats: {} };
  if (!m) return r;
  for (const l of m.lines) {
    const a = l.amt || 0;
    if (l.type === 'in') { r.in += a; if (l.ok) r.inOk += a; continue; }
    r[l.type] += a; if (l.ok) r.outOk += a;
    if (isEp(l)) r.ep += a; else { r.dep += a; r.cats[l.cat] = (r.cats[l.cat] || 0) + a; }
  }
  return r;
}

// ---------- Affichage : pointage ----------
function rowHTML(l, prev) {
  const p = prev && l.type !== 'cb' ? prev.lines.find(x => x.type === l.type && x.label === l.label) : null;
  const chg = p && p.amt !== l.amt ? `<span class="chg">avant : ${num(p.amt)}</span>` : '';
  const opts = CATS.map(c => `<option${c === l.cat ? ' selected' : ''}>${esc(c)}</option>`).join('');
  return `<tr data-id="${esc(l.id)}" class="${l.ok ? 'ok' : ''}">
  <td class="c"><input type="checkbox" class="f-ok" aria-label="Pointé"${l.ok ? ' checked' : ''}></td>
  ${l.type === 'cb' ? `<td class="dt"><input type="date" class="f-dt" value="${esc(l.date || '')}" aria-label="Date"></td>` : ''}
  <td class="lb"><input type="text" class="f-lab" value="${esc(l.label)}" aria-label="Libellé" placeholder="Libellé"></td>
  <td class="cat"><select class="f-cat" aria-label="Catégorie">${opts}</select></td>
  <td class="am"><input type="text" inputmode="decimal" class="amt f-amt" value="${num(l.amt)}" aria-label="Montant en euros">${chg}</td>
  <td class="x"><button class="del" aria-label="Supprimer la ligne">×</button></td></tr>`;
}
function section(type, title, addLbl) {
  const m = M(), prev = prevOf(ui.month), ls = m.lines.filter(l => l.type === type);
  const t = ls.reduce((a, l) => a + (l.amt || 0), 0), ok = ls.filter(l => l.ok).reduce((a, l) => a + (l.amt || 0), 0);
  return `<div class="card"><h2>${title}<small class="num">${fmt(ok)} pointé / ${fmt(t)}</small></h2>
  <table class="rows${type === 'cb' ? ' cb' : ''}"><thead><tr><th>Pointé</th>${type === 'cb' ? '<th>Date</th>' : ''}<th>Libellé</th><th>Catégorie</th><th class="num">Montant (€)</th><th></th></tr></thead>
  <tbody>${ls.map(l => rowHTML(l, prev)).join('') || `<tr><td class="none" colspan="6" style="color:var(--mute);padding:14px 4px">Aucune ligne pour l'instant.</td></tr>`}</tbody></table>
  <button class="btn add" data-add="${type}">+ ${addLbl}</button></div>`;
}

function renderMonth() {
  const ks = keys();
  $('#month').innerHTML = ks.slice().reverse().map(k => `<option value="${k}"${k === ui.month ? ' selected' : ''}>${mLabel(k)}</option>`).join('');
  $('#month').hidden = $('#delM').hidden = $('#newM').hidden = !ks.length;
  if (ks.length) $('#newM').textContent = '+ Créer ' + mLabel(nextKey(ks[ks.length - 1])).toLowerCase() + ' (reprend les montants)';
  if (!ks.length) {
    let k = todayKey(); const o = [nextKey(k)]; for (let i = 0; i < 12; i++) { o.push(k); k = prevKey(k); }
    const def = prevKey(todayKey());
    $('#monthBody').innerHTML = `<div class="empty"><h2 style="font-size:24px;margin-bottom:8px">Aucun mois pour l'instant</h2>
      <p>Le premier mois est créé avec les lignes habituelles, montants à zéro. Ensuite, chaque nouveau mois reprend le précédent.</p>
      <div class="row"><label for="startM">Commencer en</label>
      <select id="startM">${o.map(x => `<option value="${x}"${x === def ? ' selected' : ''}>${mLabel(x)}</option>`).join('')}</select>
      <button class="btn pri" data-first>Créer ce mois</button></div></div>`;
    return;
  }
  const s = sums(M());
  $('#monthBody').innerHTML = `<div class="kpis">
   <div class="kpi"><div class="l">Entrées prévues</div><div class="v" style="color:var(--in)">${fmt(s.in)}</div><div class="s">Dont ${fmt(s.inOk)} encaissés</div></div>
   <div class="kpi"><div class="l">Sorties prévues (fixes + CB)</div><div class="v" style="color:var(--out)">${fmt(s.fix + s.cb)}</div><div class="s">Dont ${fmt(s.outOk)} débités · ${fmt(s.ep)} d'épargne</div></div>
   <div class="kpi"><div class="l">Solde réel pointé</div><div class="v">${fmt(s.inOk - s.outOk)}</div><div class="s">Entrées cochées − sorties cochées</div></div>
   <div class="kpi main"><div class="l">Reste à vivre fin de mois</div><div class="v">${fmt(s.in - s.fix - s.cb)}</div><div class="s">Une fois tout passé, épargne déduite</div></div></div>
   <div class="grid2 one">${section('in', 'Entrées d\'argent', 'Ajouter une entrée')}${section('fix', 'Sorties fixes (hors CB)', 'Ajouter une sortie')}</div>
   ${section('cb', 'Dépenses carte bancaire & variables', 'Ajouter une dépense CB')}`;
}

// ---------- Affichage : statistiques ----------
function renderStats() {
  const ys = [...new Set(keys().map(k => k.slice(0, 4)))].sort().reverse();
  if (!ys.length) { $('#year').hidden = true; $('#statBody').innerHTML = `<div class="empty"><p style="margin:0">Crée au moins un mois pour voir des statistiques.</p></div>`; return; }
  if (!ys.includes(ui.year)) ui.year = ys[0];
  $('#year').hidden = false;
  $('#year').innerHTML = ys.map(y => `<option${y === ui.year ? ' selected' : ''}>${y}</option>`).join('');
  const ms = keys().filter(k => k.startsWith(ui.year));
  const T = { in: 0, dep: 0, ep: 0, cats: {} };
  const rows = ms.map(k => { const s = sums(S.months[k]); T.in += s.in; T.dep += s.dep; T.ep += s.ep; for (const c in s.cats) T.cats[c] = (T.cats[c] || 0) + s.cats[c]; return [k, s]; });
  const max = Math.max(1, ...rows.map(([, s]) => Math.max(s.in, s.dep, s.ep)));
  const cats = Object.entries(T.cats).filter(([, v]) => v).sort((a, b) => b[1] - a[1]);
  const cmax = Math.max(1, ...cats.map(c => c[1]));
  const n = ms.length, taux = T.in ? Math.round(T.ep / T.in * 100) : 0;
  $('#statBody').innerHTML = `<div class="kpis">
   <div class="kpi"><div class="l">Entrées ${ui.year}</div><div class="v" style="color:var(--in)">${fmt(T.in)}</div><div class="s">${n} mois saisis · ${fmt(T.in / n)} / mois</div></div>
   <div class="kpi"><div class="l">Dépenses ${ui.year}</div><div class="v" style="color:var(--out)">${fmt(T.dep)}</div><div class="s">${fmt(T.dep / n)} / mois en moyenne</div></div>
   <div class="kpi"><div class="l">Épargne ${ui.year}</div><div class="v" style="color:var(--ep)">${fmt(T.ep)}</div><div class="s">${taux} % des entrées</div></div>
   <div class="kpi main"><div class="l">Reste après dépenses et épargne</div><div class="v">${fmt(T.in - T.dep - T.ep)}</div><div class="s">Cumul sur l'année</div></div></div>
  <div class="grid2">
   <div class="card"><h2>Où part l'argent</h2>${cats.map(([c, v]) => `<div class="srow"><span>${esc(c)}</span><div class="track"><div class="fill out" style="width:${v / cmax * 100}%"></div></div><span class="num">${fmt(v)}</span></div>`).join('') || '<p class="note">Aucune dépense saisie.</p>'}<p class="note">Hors épargne (virements SCPI, PEA…).</p></div>
   <div class="card"><h2>Mois par mois</h2><div class="legend"><span><i style="background:var(--in)"></i>Entrées</span><span><i style="background:var(--out)"></i>Dépenses</span><span><i style="background:var(--ep)"></i>Épargne</span></div>
   ${rows.map(([k, s]) => `<div class="mrow"><span>${MOIS[+k.slice(5) - 1].slice(0, 4)}.</span><div class="b"><div class="track"><div class="fill in" style="width:${s.in / max * 100}%"></div></div><div class="track"><div class="fill out" style="width:${s.dep / max * 100}%"></div></div><div class="track"><div class="fill ep" style="width:${s.ep / max * 100}%"></div></div></div></div>`).join('')}</div></div>
  <div class="card scroll"><h2>Détail</h2><table class="mt"><thead><tr><th>Mois</th><th class="num">Entrées</th><th class="num">Dépenses</th><th class="num">Épargne</th><th class="num">Solde</th></tr></thead><tbody>
  ${rows.map(([k, s]) => { const so = s.in - s.dep - s.ep; return `<tr><td>${mLabel(k)}</td><td class="num">${fmt(s.in)}</td><td class="num">${fmt(s.dep)}</td><td class="num">${fmt(s.ep)}</td><td class="num ${so < 0 ? 'neg' : 'pos'}">${fmt(so)}</td></tr>`; }).join('')}
  <tr style="font-weight:600"><td>Total</td><td class="num">${fmt(T.in)}</td><td class="num">${fmt(T.dep)}</td><td class="num">${fmt(T.ep)}</td><td class="num">${fmt(T.in - T.dep - T.ep)}</td></tr></tbody></table></div>`;
}

function render() {
  const ks = keys();
  if (!ks.includes(ui.month)) ui.month = ks[ks.length - 1] || null;
  $('#viewM').hidden = ui.tab !== 'M';
  $('#viewS').hidden = ui.tab !== 'S';
  $('#tabM').setAttribute('aria-selected', ui.tab === 'M');
  $('#tabS').setAttribute('aria-selected', ui.tab === 'S');
  ui.tab === 'M' ? renderMonth() : renderStats();
}
function rerenderKeepFocus() {
  const a = document.activeElement, tr = a && a.closest && a.closest('tr[data-id]'), cls = a && [...a.classList].find(c => c.startsWith('f-'));
  render();
  if (tr && cls) { const el = document.querySelector(`tr[data-id="${CSS.escape(tr.dataset.id)}"] .${cls}`); if (el) { el.focus(); if (cls === 'f-amt') el.select(); } }
}

// ---------- Fenêtres ----------
function modal(html, bind) { $('#mbox').innerHTML = html; $('#modal').hidden = false; bind && bind(); const f = $('#mbox').querySelector('input,textarea,button'); f && f.focus(); }
const close = () => { $('#modal').hidden = true; };
$('#modal').addEventListener('click', e => { if (e.target.id === 'modal' || e.target.dataset.close !== undefined) close(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });

// ---------- Saisie ----------
document.addEventListener('change', e => {
  const t = e.target, tr = t.closest('tr[data-id]');
  if (!tr || !M()) return;
  const l = M().lines.find(x => x.id === tr.dataset.id);
  if (!l) return;
  if (t.classList.contains('f-ok')) l.ok = t.checked;
  else if (t.classList.contains('f-lab')) l.label = t.value.trim();
  else if (t.classList.contains('f-cat')) l.cat = t.value;
  else if (t.classList.contains('f-amt')) l.amt = parse(t.value);
  else if (t.classList.contains('f-dt')) l.date = t.value;
  persist(ui.month);
  rerenderKeepFocus();
});
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('td input[type=text]')) e.target.blur(); });
document.addEventListener('click', e => {
  const t = e.target;
  if (t.closest('.del')) {
    const id = t.closest('tr').dataset.id;
    M().lines = M().lines.filter(l => l.id !== id);
    persist(ui.month); render(); return;
  }
  if (t.dataset.add) {
    const type = t.dataset.add;
    const l = { id: uid(), type, label: '', cat: type === 'in' ? 'Revenus' : type === 'cb' ? 'Courses' : 'Autre', amt: 0, ok: false };
    if (type === 'cb') l.date = todayDate();
    M().lines.push(l);
    persist(ui.month); render();
    const el = document.querySelector(`tr[data-id="${l.id}"] .f-lab`); el && el.focus();
    return;
  }
  if (t.dataset.first !== undefined) createNext($('#startM').value);
});
$('#newM').onclick = () => createNext();
$('#month').onchange = e => { ui.month = e.target.value; render(); };
$('#year').onchange = e => { ui.year = e.target.value; render(); };
$('#tabM').onclick = () => { ui.tab = 'M'; render(); };
$('#tabS').onclick = () => { ui.tab = 'S'; render(); };

$('#delM').onclick = () => modal(`<h3>Supprimer ${mLabel(ui.month).toLowerCase()} ?</h3><p>Toutes les lignes de ce mois seront effacées définitivement. Pense à sauvegarder avant si tu as un doute.</p><div class="act"><button class="btn" data-close>Annuler</button><button class="btn pri" id="okDel">Supprimer</button></div>`, () => {
  $('#okDel').onclick = async () => {
    const k = ui.month; clearTimeout(timers[k]); delete S.months[k]; ui.month = null; close(); render();
    try { await deleteDoc(monthRef(k)); setStatus('Enregistré ✓'); } catch (e) { setStatus('⚠ Erreur de suppression'); }
  };
});

// ---------- Sauvegarde / chargement JSON ----------
$('#exp').onclick = () => {
  const data = JSON.stringify({ app: 'mon-suivi-budget', v: 2, exportedAt: new Date().toISOString(), months: S.months }, null, 1);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
  a.download = 'budget-' + new Date().toLocaleDateString('fr-CA') + '.json';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};
$('#imp').onclick = () => $('#impFile').click();
$('#impFile').onchange = async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  let months;
  try {
    const d = JSON.parse(await f.text());
    if (d.months) months = d.months;
    else if (d.profiles) months = (d.profiles[d.current] || Object.values(d.profiles)[0]).months; // ancien prototype
    if (!months || typeof months !== 'object') throw 0;
    months = Object.fromEntries(Object.entries(months).filter(([k, v]) => validKey(k) && v && Array.isArray(v.lines)));
  } catch (err) {
    modal(`<h3>Fichier non reconnu</h3><p>Ce fichier n'est pas une sauvegarde de Mon Suivi Budget.</p><div class="act"><button class="btn pri" data-close>OK</button></div>`);
    return;
  }
  const n = Object.keys(months).length;
  modal(`<h3>Charger cette sauvegarde ?</h3><p>${n} mois seront chargés. Ils remplaceront les mois du même nom ; les autres mois de ton budget sont conservés.</p><div class="act"><button class="btn" data-close>Annuler</button><button class="btn pri" id="okI">Charger</button></div>`, () => {
    $('#okI').onclick = async () => {
      close(); setStatus('Enregistrement…');
      try {
        const b = writeBatch(db);
        for (const [k, v] of Object.entries(months)) { S.months[k] = { lines: v.lines }; b.set(monthRef(k), { lines: v.lines, updatedAt: Date.now() }); }
        await b.commit(); setStatus('Enregistré ✓');
      } catch (err) { console.error(err); setStatus('⚠ Erreur d\'enregistrement'); }
      ui.month = null; render();
    };
  });
};

// ---------- Connexion ----------
const provider = new GoogleAuthProvider();
provider.setCustomParameters({ prompt: 'select_account' });
$('#loginBtn').onclick = async () => {
  $('#loginErr').hidden = true;
  try { await signInWithPopup(auth, provider); }
  catch (e) {
    if (e.code === 'auth/popup-blocked' || e.code === 'auth/operation-not-supported-in-this-environment') { signInWithRedirect(auth, provider); return; }
    if (e.code === 'auth/popup-closed-by-user' || e.code === 'auth/cancelled-popup-request') return;
    $('#loginErr').textContent = 'Connexion impossible (' + (e.code || e.message) + ').';
    $('#loginErr').hidden = false;
  }
};
$('#logout').onclick = () => signOut(auth);

function show(state) {
  $('#loading').hidden = state !== 'loading';
  $('#login').hidden = state !== 'login';
  $('#tools').hidden = $('#tabs').hidden = state !== 'app';
  if (state !== 'app') { $('#viewM').hidden = $('#viewS').hidden = true; }
}
onAuthStateChanged(auth, async u => {
  user = u;
  if (!u) { S = { months: {} }; $('#who').textContent = ''; show('login'); return; }
  show('loading');
  $('#who').textContent = 'Budget de ' + (u.displayName || u.email);
  try { await loadAll(); setStatus('Enregistré ✓'); }
  catch (e) { console.error(e); setStatus('⚠ Lecture impossible'); }
  ui.month = null; show('app'); render();
});
