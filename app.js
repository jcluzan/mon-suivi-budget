// Mon Suivi Budget — connexion Google + données Firestore
//   users/{uid}                    → { name, email, lastLogin, casden: { start, from } }
//   users/{uid}/months/{AAAA-MM}   → { lines: [...] }
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import { getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signInWithRedirect, signOut } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, doc, collection, getDoc, getDocs, setDoc, deleteDoc, writeBatch } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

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
const EP_CASDEN = 'Épargne Casden', EP_AV = 'Épargne assurance vie', EP_PEA = 'Épargne PEA', EP_REV = 'Épargne Revolut', RET_CASDEN = 'Retrait Casden';
const CATS = ['Revenus', RET_CASDEN, 'Logement','Énergie','Télécom','Assurances','Banque','Enfants', EP_CASDEN, EP_AV, EP_PEA, EP_REV, 'Courses','Carburant','Santé','Transport','Restaurant','Loisirs',"Jeux d'argent",'Maison','Cadeaux','Imprévus','Autre'].sort((a, b) => a.localeCompare(b, 'fr', { sensitivity: 'base' })); // ordre alphabétique
// Lignes proposées au tout premier mois (modifiables ensuite)
const TEMPLATE = [
  ['in','Salaire','Revenus'],['in','SCPI','Revenus'],['in','Contribution facture Cécile','Revenus'],
  ['fix','FREE MOBILE','Télécom'],['fix','Fibre','Télécom'],['fix','Assurance crédit','Assurances'],['fix','Facture Gaz','Énergie'],['fix','Facture élec','Énergie'],['fix','Crédit immo','Logement'],['fix','Assurance maison','Assurances'],['fix','Cotisation bancaire','Banque'],['fix','Sim Bouygues','Télécom'],['fix','Sim Red','Télécom'],['fix','Cantine Anais','Enfants'],['fix','Cantine Florian','Enfants'],['fix','Virement SCPI',EP_CASDEN],['fix','Virement PEA',EP_PEA]
];
// Règle 50/30/20 : catégories de dépenses rangées en « envies » (le reste = besoins)
const ENVIES = ['Restaurant', 'Loisirs', "Jeux d'argent", 'Cadeaux', 'Autre'];
// Destinations des sorties directes du Casden (opération blanche via le compte courant, hors budget)
const DESTS = ['PEA', 'Crédit Mutuel (Livret A)', 'Autre'];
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
// Même jour dans le mois cible (31 → dernier jour du mois si besoin)
const shiftDate = (date, key) => { const day = +(String(date || '').slice(8, 10)) || 1; const [y, m] = key.split('-').map(Number); const last = new Date(y, m, 0).getDate(); return key + '-' + String(Math.min(day, last)).padStart(2, '0'); };
const isEp = l => l.type !== 'in' && String(l.cat).startsWith('Épargne');
const isRet = l => l.type === 'in' && l.cat === RET_CASDEN;
const validKey = k => /^\d{4}-(0[1-9]|1[0-2])$/.test(k);
const rangeKeys = () => { let k = todayKey(); const o = [nextKey(k)]; for (let i = 0; i < 12; i++) { o.push(k); k = prevKey(k); } return o; };

// Ancienne catégorie « Épargne » → Casden, sauf assurance vie
function migrateLines(lines) {
  let changed = false;
  for (const l of lines) {
    if (l.cat === 'Épargne') { l.cat = /assurance\s*vie|vie\s*plus/i.test(l.label || '') ? EP_AV : EP_CASDEN; changed = true; }
  }
  return changed;
}

// ---------- État ----------
let user = null;
let S = { months: {}, casden: null, courant: null };
const ui = { month: null, tab: 'M', year: null, period: 'all' };
const keys = () => Object.keys(S.months).sort();
const M = () => S.months[ui.month];
const prevOf = k => { const ks = keys().filter(x => x < k); return ks.length ? S.months[ks[ks.length - 1]] : null; };

// ---------- Enregistrement Firestore ----------
const userRef = () => doc(db, 'users', user.uid);
const monthRef = k => doc(db, 'users', user.uid, 'months', k);
const timers = {};
let pending = 0;
function setStatus(t) { $('#status').textContent = t; }
async function track(p) {
  pending++; setStatus('Enregistrement…');
  try { await p; } catch (e) { console.error(e); setStatus('⚠ Erreur d\'enregistrement'); pending--; return; }
  pending--; if (!pending && !Object.values(timers).some(Boolean)) setStatus('Enregistré ✓');
}
function persist(k) {
  clearTimeout(timers[k]);
  setStatus('Enregistrement…');
  timers[k] = setTimeout(() => { timers[k] = null; track(setDoc(monthRef(k), { lines: S.months[k].lines, updatedAt: Date.now() })); }, 400);
}
function persistCourant() {
  clearTimeout(timers.__courant);
  setStatus('Enregistrement…');
  timers.__courant = setTimeout(() => { timers.__courant = null; track(setDoc(userRef(), { courant: S.courant }, { merge: true })); }, 400);
}
function persistCasden() {
  clearTimeout(timers.__casden);
  setStatus('Enregistrement…');
  timers.__casden = setTimeout(() => { timers.__casden = null; track(setDoc(userRef(), { casden: S.casden }, { merge: true })); }, 400);
}
// Prévient si on ferme l'onglet pendant un enregistrement
window.addEventListener('beforeunload', e => { if (pending || Object.values(timers).some(Boolean)) e.preventDefault(); });

async function loadAll() {
  const [snap, u] = await Promise.all([getDocs(collection(db, 'users', user.uid, 'months')), getDoc(userRef())]);
  const ud = u.exists() ? u.data() : {};
  S = { months: {}, casden: ud.casden || null, courant: ud.courant || null };
  const toSave = [];
  snap.forEach(d => {
    if (!validKey(d.id)) return;
    const lines = d.data().lines || [];
    if (migrateLines(lines)) toSave.push(d.id);
    S.months[d.id] = { lines };
  });
  toSave.forEach(persist);
  setDoc(userRef(), { name: user.displayName || '', email: user.email || '', lastLogin: Date.now() }, { merge: true }).catch(() => {});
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
    // Reprise : entrées et sorties fixes + abonnements CB (↻), pointages remis à zéro
    // Un retrait Casden est ponctuel : il n'est pas repris
    lines = S.months[last].lines.filter(l => (l.type !== 'cb' || l.rec) && !isRet(l)).map(l => {
      const n = { ...l, id: uid(), ok: false };
      if (l.type === 'cb') n.date = shiftDate(l.date, key);
      return n;
    });
  }
  S.months[key] = { lines };
  ui.month = key;
  persist(key);
  render();
}

// Totaux d'un mois
//   in   : toutes les entrées (argent arrivé sur le compte courant)
//   rev  : revenus = entrées hors retraits Casden ; ret : retraits Casden
//   ep   : épargne (toutes destinations) ; dep : dépenses hors épargne
function sums(m) {
  const r = { in: 0, inOk: 0, rev: 0, ret: 0, fix: 0, cb: 0, outOk: 0, ep: 0, dep: 0, cats: {}, epCats: {} };
  if (!m) return r;
  for (const l of m.lines) {
    const a = l.amt || 0;
    if (l.type === 'in') { r.in += a; if (l.ok) r.inOk += a; if (isRet(l)) r.ret += a; else r.rev += a; continue; }
    r[l.type] += a; if (l.ok) r.outOk += a;
    if (isEp(l)) { r.ep += a; r.epCats[l.cat] = (r.epCats[l.cat] || 0) + a; } else { r.dep += a; r.cats[l.cat] = (r.cats[l.cat] || 0) + a; }
  }
  return r;
}

// Report d'un mois sur l'autre (compte courant)
//   report = solde au début du mois ; end = solde prévu en fin de mois (toutes les lignes passées)
//   Le premier mois part du solde saisi par l'utilisateur.
const sfmt = v => (v > 0.004 ? '+' : '') + fmt(v);
function balances() {
  const B = {}; let prev = null;
  for (const k of keys()) {
    const s = sums(S.months[k]);
    const report = prev === null ? ((S.courant && S.courant.start) || 0) : prev;
    const res = s.in - s.fix - s.cb;
    B[k] = { report, res, end: report + res };
    prev = B[k].end;
  }
  return B;
}

// ---------- Affichage : pointage ----------
function rowHTML(l, prev) {
  const p = prev ? prev.lines.find(x => x.type === l.type && x.label === l.label && (l.type !== 'cb' || (l.rec && x.rec))) : null;
  const chg = p && (l.type !== 'cb' || l.rec) && p.amt !== l.amt ? `<span class="chg">avant : ${num(p.amt)}</span>` : '';
  const opts = CATS.map(c => `<option${c === l.cat ? ' selected' : ''}>${esc(c)}</option>`).join('');
  const cb = l.type === 'cb';
  return `<tr data-id="${esc(l.id)}" class="${l.ok ? 'ok' : ''}">
  <td class="c"><input type="checkbox" class="f-ok" aria-label="Pointé"${l.ok ? ' checked' : ''}></td>
  ${cb ? `<td class="rc"><label class="rec" title="Abonnement : repris chaque mois"><input type="checkbox" class="f-rec"${l.rec ? ' checked' : ''}><span>↻</span></label></td>` : ''}
  ${cb ? `<td class="dt"><input type="date" class="f-dt" value="${esc(l.date || '')}" aria-label="Date"></td>` : ''}
  <td class="lb"><input type="text" class="f-lab" value="${esc(l.label)}" aria-label="Libellé" placeholder="Libellé"></td>
  <td class="cat"><select class="f-cat" aria-label="Catégorie">${opts}</select></td>
  <td class="am"><input type="text" inputmode="decimal" class="amt f-amt" value="${num(l.amt)}" aria-label="Montant en euros">${chg}</td>
  <td class="x"><button class="del" aria-label="Supprimer la ligne">×</button></td></tr>`;
}
function section(type, title, addLbl) {
  const m = M(), prev = prevOf(ui.month), ls = m.lines.filter(l => l.type === type);
  const t = ls.reduce((a, l) => a + (l.amt || 0), 0), ok = ls.filter(l => l.ok).reduce((a, l) => a + (l.amt || 0), 0);
  const cb = type === 'cb';
  return `<div class="card"><h2>${title}<small class="num">${fmt(ok)} pointé / ${fmt(t)}</small></h2>
  ${cb ? '<p class="note" style="margin:0 0 8px">Coche ↻ sur un abonnement (Netflix, Tesla…) : il sera repris automatiquement le mois suivant.</p>' : ''}
  <table class="rows${cb ? ' cb' : ''}"><thead><tr><th>Pointé</th>${cb ? '<th title="Abonnement">↻</th><th>Date</th>' : ''}<th>Libellé</th><th>Catégorie</th><th class="num">Montant (€)</th><th></th></tr></thead>
  <tbody>${ls.map(l => rowHTML(l, prev)).join('') || `<tr><td class="none" colspan="7" style="color:var(--mute);padding:14px 4px">Aucune ligne pour l'instant.</td></tr>`}</tbody></table>
  <button class="btn add" data-add="${type}">+ ${addLbl}</button></div>`;
}

function renderMonth() {
  const ks = keys();
  $('#month').innerHTML = ks.slice().reverse().map(k => `<option value="${k}"${k === ui.month ? ' selected' : ''}>${mLabel(k)}</option>`).join('');
  $('#month').hidden = $('#delM').hidden = $('#newM').hidden = !ks.length;
  if (ks.length) $('#newM').textContent = '+ Créer ' + mLabel(nextKey(ks[ks.length - 1])).toLowerCase() + ' (reprend les montants)';
  if (!ks.length) {
    const def = prevKey(todayKey());
    $('#monthBody').innerHTML = `<div class="empty"><h2 style="font-size:24px;margin-bottom:8px">Aucun mois pour l'instant</h2>
      <p>Le premier mois est créé avec les lignes habituelles, montants à zéro. Ensuite, chaque nouveau mois reprend le précédent.</p>
      <div class="row"><label for="startM">Commencer en</label>
      <select id="startM">${rangeKeys().map(x => `<option value="${x}"${x === def ? ' selected' : ''}>${mLabel(x)}</option>`).join('')}</select>
      <button class="btn pri" data-first>Créer ce mois</button></div></div>`;
    return;
  }
  const s = sums(M()), b = balances()[ui.month], first = ui.month === ks[0];
  const prevName = first ? '' : mLabel(ks[ks.indexOf(ui.month) - 1]).split(' ')[0].toLowerCase();
  const reportHTML = first
    ? `<div class="report"><label for="cStart0">Solde du compte courant au début de ${mLabel(ui.month).toLowerCase()}</label><input type="text" inputmode="decimal" id="cStart0" value="${num(b.report)}"><span class="note">À saisir une seule fois : les mois suivants reprennent automatiquement le solde de fin du mois précédent.</span></div>`
    : `<div class="report"><span>Report de ${prevName}</span><b class="${b.report < 0 ? 'neg' : 'pos'}">${sfmt(b.report)}</b><span class="note">Solde de fin de ${prevName}, calculé automatiquement</span></div>`;
  $('#monthBody').innerHTML = reportHTML + `<div class="kpis">
   <div class="kpi"><div class="l">Entrées prévues</div><div class="v" style="color:var(--in)">${fmt(s.in)}</div><div class="s">Dont ${fmt(s.inOk)} encaissés${s.ret ? ` · ${fmt(s.ret)} repris du Casden` : ''}</div></div>
   <div class="kpi"><div class="l">Sorties prévues (fixes + CB)</div><div class="v" style="color:var(--out)">${fmt(s.fix + s.cb)}</div><div class="s">Dont ${fmt(s.outOk)} débités · ${fmt(s.ep)} d'épargne</div></div>
   <div class="kpi"><div class="l">Solde réel pointé</div><div class="v${b.report + s.inOk - s.outOk < 0 ? ' neg' : ''}">${fmt(b.report + s.inOk - s.outOk)}</div><div class="s">Report + lignes cochées · à comparer avec ta banque</div></div>
   <div class="kpi main"><div class="l">Reste à vivre fin de mois</div><div class="v">${fmt(b.end)}</div><div class="s">Résultat du mois seul : ${sfmt(b.res)}</div></div></div>
   <div class="grid2 one">${section('in', 'Entrées d\'argent', 'Ajouter une entrée')}${section('fix', 'Sorties fixes (hors CB)', 'Ajouter une sortie')}</div>
   ${section('cb', 'Dépenses carte bancaire & variables', 'Ajouter une dépense CB')}`;
}

// ---------- Affichage : statistiques ----------
const pctOf = (v, r) => r ? Math.round(v / r * 100) : 0;
// Règle 50/30/20, calculée sur les revenus (retraits Casden exclus)
function ruleHTML(title, s) {
  const env = ENVIES.reduce((a, c) => a + (s.cats[c] || 0), 0), bes = s.dep - env, r = s.rev;
  const rows = [
    ['Besoins', bes, 50, true, 'Logement, énergie, assurances, courses, carburant, santé, enfants…'],
    ['Envies', env, 30, true, ENVIES.join(', ')],
    ['Épargne', s.ep, 20, false, 'Casden, assurance vie, PEA, Revolut']
  ];
  const rest = r - bes - env - s.ep;
  return `<div class="card"><h2>${title}</h2>
  ${r ? rows.map(([n, v, t, isMax, hint]) => { const p = pctOf(v, r), goal = r * t / 100, gap = goal - v, ok = isMax ? gap >= -0.004 : gap <= 0.004;
    // Écart à la cible en euros : marge restante / dépassement (besoins, envies) ; manque / au-dessus (épargne)
    const gapTxt = Math.abs(gap) < 0.005 ? (isMax ? 'Limite atteinte' : 'Objectif atteint') : isMax ? (ok ? `Encore ${fmt(gap)} possible` : `Dépassé de ${fmt(-gap)}`) : (ok ? `${fmt(-gap)} au-dessus de l'objectif` : `Manque ${fmt(gap)}`);
    return `
    <div class="rrow"><div><b>${n}</b> <span class="mute">· cible ${isMax ? '≤' : '≥'} ${t} %</span><div class="hint">${esc(hint)}</div></div>
    <div class="track rt"><div class="fill ${ok ? 'good' : 'bad'}" style="width:${Math.min(p, 100)}%"></div><i class="tick" style="left:${t}%"></i></div>
    <div class="num"><b class="${ok ? 'pos' : 'neg'}">${p} %</b><div class="hint">${fmt(v)} sur ${fmt(goal)}</div><div class="gap ${ok ? 'pos' : 'neg'}">${gapTxt}</div></div></div>`; }).join('')
  : '<p class="note">Aucun revenu saisi sur cette période.</p>'}
  ${r ? `<p class="note">${rest >= 0 ? `Reste non affecté : ${pctOf(rest, r)} % des revenus (${fmt(rest)}).` : `<span class="neg">⚠ Dépenses + épargne dépassent tes revenus de ${pctOf(-rest, r)} % (${fmt(-rest)}).</span>${s.ret ? ` Tu as repris ${fmt(s.ret)} sur le Casden sur la période.` : ''}`} Le trait noir marque la cible.</p>` : ''}</div>`;
}

// Épargne ventilée par destination (Casden, assurance vie, PEA, Revolut…)
function epargneHTML(title, epCats, total, n) {
  const rows = Object.entries(epCats).filter(([, v]) => v).sort((a, b) => b[1] - a[1]);
  return `<div class="card scroll"><h2>${title}</h2><table class="mt"><thead><tr><th>Destination</th><th class="num">Montant</th>${n > 1 ? '<th class="num">Par mois</th>' : ''}<th class="num">% de l'épargne</th></tr></thead><tbody>
  ${rows.map(([c, v]) => `<tr><td>${esc(c.replace(/^Épargne /, '').replace(/^./, x => x.toUpperCase()))}</td><td class="num">${fmt(v)}</td>${n > 1 ? `<td class="num mute">${fmt(v / n)}</td>` : ''}<td class="num">${total ? Math.round(v / total * 100) : 0} %</td></tr>`).join('') || `<tr><td colspan="4" class="mute">Aucune épargne saisie.</td></tr>`}
  <tr class="tot"><td>Total épargné</td><td class="num">${fmt(total)}</td>${n > 1 ? `<td class="num">${fmt(total / n)}</td>` : ''}<td class="num">100 %</td></tr></tbody></table></div>`;
}

function kpisHTML(label, T, n, from, to) {
  const taux = T.rev ? Math.round(T.ep / T.rev * 100) : 0;
  const perMonth = n > 1 ? ` · ${fmt(T.rev / n)} / mois` : '';
  return `<div class="kpis">
   <div class="kpi"><div class="l">Revenus ${label}</div><div class="v" style="color:var(--in)">${fmt(T.rev)}</div><div class="s">${n > 1 ? n + ' mois saisis' + perMonth : 'Hors retraits Casden'}</div></div>
   <div class="kpi"><div class="l">Dépenses ${label}</div><div class="v" style="color:var(--out)">${fmt(T.dep)}</div><div class="s">${n > 1 ? fmt(T.dep / n) + ' / mois en moyenne' : 'Hors épargne'}</div></div>
   <div class="kpi"><div class="l">Épargne ${label}</div><div class="v" style="color:var(--ep)">${fmt(T.ep)}</div><div class="s">${taux} % des revenus${T.ret ? ` · ${fmt(T.ret)} repris sur l'épargne` : ''}</div></div>
   <div class="kpi main"><div class="l">Résultat ${n > 1 ? 'de l\'année' : 'du mois'}</div><div class="v">${sfmt(T.rev + T.ret - T.dep - T.ep)}</div><div class="s">Compte : ${fmt(from)} → ${fmt(to)}</div></div></div>`;
}
function renderStats() {
  const ys = [...new Set(keys().map(k => k.slice(0, 4)))].sort().reverse();
  if (!ys.length) { $('#year').hidden = $('#period').hidden = true; $('#statBody').innerHTML = `<div class="empty"><p style="margin:0">Crée au moins un mois pour voir des statistiques.</p></div>`; return; }
  if (!ys.includes(ui.year)) ui.year = ys[0];
  const ms = keys().filter(k => k.startsWith(ui.year));
  if (ui.period !== 'all' && !ms.includes(ui.period)) ui.period = 'all';
  $('#year').hidden = $('#period').hidden = false;
  $('#year').innerHTML = ys.map(y => `<option${y === ui.year ? ' selected' : ''}>${y}</option>`).join('');
  $('#period').innerHTML = `<option value="all">Toute l'année</option>` + ms.map(k => `<option value="${k}"${k === ui.period ? ' selected' : ''}>${mLabel(k).split(' ')[0]}</option>`).join('');

  const T = { rev: 0, ret: 0, dep: 0, ep: 0, cats: {}, epCats: {} };
  const rows = ms.map(k => { const s = sums(S.months[k]); T.rev += s.rev; T.ret += s.ret; T.dep += s.dep; T.ep += s.ep; for (const c in s.cats) T.cats[c] = (T.cats[c] || 0) + s.cats[c]; for (const c in s.epCats) T.epCats[c] = (T.epCats[c] || 0) + s.epCats[c]; return [k, s]; });
  const n = ms.length, B = balances();

  // --- Vue d'un mois ---
  if (ui.period !== 'all') {
    const s = sums(S.months[ui.period]);
    const name = mLabel(ui.period).split(' ')[0].toLowerCase();
    const cats = [...new Set([...Object.keys(s.cats), ...Object.keys(T.cats)])]
      .map(c => [c, s.cats[c] || 0, (T.cats[c] || 0) / n]).filter(([, v, a]) => v || a).sort((a, b) => b[1] - a[1] || b[2] - a[2]);
    const avgTot = T.dep / n;
    const ecart = (v, a) => { const d = v - a; return Math.abs(d) < 0.5 ? '<span class="mute">=</span>' : `<span class="${d > 0 ? 'neg' : 'pos'}">${d > 0 ? '+' : '−'}${fmt(Math.abs(d))}</span>`; };
    $('#statBody').innerHTML = kpisHTML(name, s, 1, B[ui.period].report, B[ui.period].end) + ruleHTML(`Règle 50/30/20 en ${name}`, s) + `
    <div class="card scroll"><h2>Où part l'argent en ${name}</h2>
    <table class="mt"><thead><tr><th>Catégorie</th><th class="num">${mLabel(ui.period).split(' ')[0]}</th><th class="num">% des dépenses</th><th class="num">Moyenne ${ui.year}</th><th class="num">Écart</th></tr></thead><tbody>
    ${cats.map(([c, v, a]) => `<tr><td>${esc(c)}</td><td class="num">${fmt(v)}</td><td class="num">${s.dep ? Math.round(v / s.dep * 100) : 0} %</td><td class="num mute">${fmt(a)}</td><td class="num">${ecart(v, a)}</td></tr>`).join('') || '<tr><td colspan="5" class="mute">Aucune dépense ce mois-ci.</td></tr>'}
    <tr class="tot"><td>Total dépenses</td><td class="num">${fmt(s.dep)}</td><td class="num">100 %</td><td class="num">${fmt(avgTot)}</td><td class="num">${ecart(s.dep, avgTot)}</td></tr></tbody></table>
    <p class="note">Écart : en rouge, tu as dépensé plus que ta moyenne ${ui.year} dans cette catégorie ; en vert, moins. Épargne non comprise.</p></div>` + epargneHTML(`Où va l'épargne en ${name}`, s.epCats, s.ep, 1);
    return;
  }

  // --- Vue de l'année ---
  const max = Math.max(1, ...rows.map(([, s]) => Math.max(s.rev, s.dep, s.ep)));
  const cats = Object.entries(T.cats).filter(([, v]) => v).sort((a, b) => b[1] - a[1]);
  const cmax = Math.max(1, ...cats.map(c => c[1]));
  $('#statBody').innerHTML = kpisHTML(ui.year, T, n, B[ms[0]].report, B[ms[ms.length - 1]].end) + ruleHTML(`Règle 50/30/20 en ${ui.year}`, T) + `
  <div class="grid2">
   <div class="card"><h2>Où part l'argent</h2>${cats.map(([c, v]) => `<div class="srow"><span>${esc(c)}</span><div class="track"><div class="fill out" style="width:${v / cmax * 100}%"></div></div><span class="num">${fmt(v)}</span></div>`).join('') || '<p class="note">Aucune dépense saisie.</p>'}<p class="note">Hors épargne (Casden, assurance vie, PEA, Revolut).</p></div>
   <div class="card"><h2>Mois par mois</h2><div class="legend"><span><i style="background:var(--in)"></i>Revenus</span><span><i style="background:var(--out)"></i>Dépenses</span><span><i style="background:var(--ep)"></i>Épargne</span></div>
   ${rows.map(([k, s]) => {
     const bar = (cls, v, pct) => `<div class="brow"><div class="track"><div class="fill ${cls}" style="width:${v / max * 100}%"></div></div><span class="num bl">${fmt(v)}${pct ? ` · <b>${pctOf(v, s.rev)} %</b>` : ''}</span></div>`;
     const used = s.dep + s.ep, over = used - s.rev;
     return `<div class="mrow"><span>${MOIS[+k.slice(5) - 1].slice(0, 4)}.</span><div class="b">${bar('in', s.rev, false)}${bar('out', s.dep, true)}${bar('ep', s.ep, true)}
     ${s.rev ? (over > 0.004 ? `<p class="warn">⚠ Dépenses + épargne = ${pctOf(used, s.rev)} % des revenus (${fmt(-over)})${s.ret ? `<span class="okline"> · comblé avec ${fmt(s.ret)} repris du Casden</span>` : ''}</p>` : `<p class="okline">Dépenses + épargne = ${pctOf(used, s.rev)} % des revenus</p>`) : ''}</div></div>`;
   }).join('')}
   <p class="note">Les % sont calculés sur les revenus du mois (retraits Casden exclus).</p></div></div>
  ${epargneHTML(`Où va l'épargne en ${ui.year}`, T.epCats, T.ep, n)}
  <div class="card scroll"><h2>Détail</h2><table class="mt"><thead><tr><th>Mois</th><th class="num">Revenus</th><th class="num">Dépenses</th><th class="num">Épargne</th><th class="num">Retraits Casden</th><th class="num">Résultat</th><th class="num">Fin de mois</th></tr></thead><tbody>
  ${rows.map(([k, s]) => { const so = s.rev + s.ret - s.dep - s.ep; return `<tr><td>${mLabel(k)}</td><td class="num">${fmt(s.rev)}</td><td class="num">${fmt(s.dep)}</td><td class="num">${fmt(s.ep)}</td><td class="num">${s.ret ? fmt(s.ret) : '<span class="mute">—</span>'}</td><td class="num ${so < 0 ? 'neg' : 'pos'}">${sfmt(so)}</td><td class="num">${fmt(B[k].end)}</td></tr>`; }).join('')}
  <tr class="tot"><td>Total</td><td class="num">${fmt(T.rev)}</td><td class="num">${fmt(T.dep)}</td><td class="num">${fmt(T.ep)}</td><td class="num">${fmt(T.ret)}</td><td class="num">${sfmt(T.rev + T.ret - T.dep - T.ep)}</td><td class="num">${fmt(B[ms[ms.length - 1]].end)}</td></tr></tbody></table>
  <p class="note">Résultat = revenus + retraits Casden − dépenses − épargne du mois. Fin de mois = solde du compte courant une fois tout passé, report compris.</p></div>`;
}

// ---------- Affichage : épargne Casden ----------
function renderCasden() {
  const C = S.casden || { start: 0, from: keys()[0] || prevKey(todayKey()) };
  const outs = (C.outs || []).slice().sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const opts = [...new Set([...rangeKeys(), ...keys(), C.from])].sort().reverse();
  const ms = keys().filter(k => k >= C.from);
  let total = C.start || 0, wait = 0;
  // Sorties directes par mois (comptées à partir du mois de départ)
  const outBy = {};
  for (const o of outs) { const k = String(o.date).slice(0, 7); if (k >= C.from) outBy[k] = (outBy[k] || 0) + (o.amt || 0); }
  const allK = [...new Set([...ms, ...Object.keys(outBy)])].filter(validKey).sort();
  const rows = allK.map(k => {
    let vers = 0, ret = 0, pv = 0, pr = 0;
    const dir = outBy[k] || 0;
    for (const l of (S.months[k] ? S.months[k].lines : [])) {
      const casIn = l.type !== 'in' && l.cat === EP_CASDEN, casOut = isRet(l), a = l.amt || 0;
      if (!casIn && !casOut) continue;
      if (casIn) l.ok ? vers += a : pv += a; else l.ok ? ret += a : pr += a;
    }
    total += vers - ret - dir; wait += pv - pr;
    const pend = [pv ? `+ ${fmt(pv)}` : '', pr ? `− ${fmt(pr)}` : ''].filter(Boolean).join(' / ');
    return { k, vers, ret, dir, pend, total };
  });
  // Bilan par année et par destination : sorties directes + retraits vers le compte courant
  const byYear = {};
  for (const o of outs) { const y = String(o.date).slice(0, 4), d = DESTS.includes(o.dest) ? o.dest : 'Autre'; if (String(o.date).slice(0, 7) < C.from) continue; (byYear[y] = byYear[y] || {})[d] = (byYear[y][d] || 0) + (o.amt || 0); }
  for (const r of rows) if (r.ret) { const y = r.k.slice(0, 4); (byYear[y] = byYear[y] || {})['Compte courant'] = (byYear[y]['Compte courant'] || 0) + r.ret; }
  const destCols = [...DESTS.slice(0, 2), 'Compte courant', 'Autre'];
  const totOut = rows.reduce((a, r) => a + r.ret + r.dir, 0);
  $('#casdenBody').innerHTML = `
  <div class="kpis">
    <div class="kpi main"><div class="l">Solde actuel du Casden</div><div class="v">${fmt(total)}</div><div class="s">Versements et retraits pointés</div></div>
    <div class="kpi"><div class="l">Versé depuis le départ</div><div class="v" style="color:var(--ep)">${fmt(rows.reduce((a, r) => a + r.vers, 0))}</div><div class="s">Lignes « ${EP_CASDEN} » pointées</div></div>
    <div class="kpi"><div class="l">Sorti depuis le départ</div><div class="v" style="color:var(--out)">${fmt(totOut)}</div><div class="s">PEA, Crédit Mutuel, compte courant…</div></div>
    <div class="kpi"><div class="l">Solde prévu</div><div class="v">${fmt(total + wait)}</div><div class="s">Une fois tout pointé</div></div>
  </div>
  <div class="card"><h2>Solde de départ</h2>
    <div class="cform">
      <label>Montant sur le compte<input type="text" inputmode="decimal" id="cStart" value="${num(C.start)}"></label>
      <label>Au début de<select id="cFrom">${opts.map(k => `<option value="${k}"${k === C.from ? ' selected' : ''}>${mLabel(k)}</option>`).join('')}</select></label>
    </div>
    <p class="note">Indique ce qu'il y avait sur le Casden au début du mois choisi. Les versements et retraits sont comptés à partir de ce mois-là.</p>
  </div>
  <div class="card scroll"><h2>Mouvements</h2>
    <table class="mt"><thead><tr><th>Mois</th><th class="num">Versements</th><th class="num">Retraits vers le compte courant</th><th class="num">Sorties directes</th><th class="num">Total sur le compte</th></tr></thead><tbody>
    <tr><td>Départ (début ${mLabel(C.from).toLowerCase()})</td><td></td><td></td><td></td><td class="num">${fmt(C.start)}</td></tr>
    ${rows.map(r => `<tr><td>${mLabel(r.k)}${r.pend ? `<span class="pend">${r.pend} pas encore pointé</span>` : ''}</td><td class="num">${r.vers ? '+ ' + fmt(r.vers) : '<span class="mute">—</span>'}</td><td class="num">${r.ret ? '− ' + fmt(r.ret) : '<span class="mute">—</span>'}</td><td class="num">${r.dir ? '− ' + fmt(r.dir) : '<span class="mute">—</span>'}</td><td class="num"><b>${fmt(r.total)}</b></td></tr>`).join('')}
    </tbody></table>
    <p class="note">Versement : une sortie en catégorie « ${EP_CASDEN} ». Retrait vers le compte courant : une entrée en catégorie « ${RET_CASDEN} ». Sorties directes : saisies ci-dessous.</p>
  </div>
  <div class="card"><h2>Sorties du Casden <small>vers le PEA, le Crédit Mutuel…</small></h2>
    <p class="note" style="margin:0 0 10px">L'argent transite par le compte courant puis repart : c'est une opération blanche, elle ne compte pas dans ton budget mensuel. Elle est seulement déduite du solde Casden.</p>
    <div class="cform oform">
      <label>Date<input type="date" id="oDate" value="${todayDate()}"></label>
      <label>Destination<select id="oDest">${DESTS.map(d => `<option>${esc(d)}</option>`).join('')}</select></label>
      <label>Montant<input type="text" inputmode="decimal" id="oAmt" placeholder="0,00"></label>
      <button class="btn pri" id="oAdd">+ Ajouter la sortie</button>
    </div>
    <div class="scroll"><table class="mt"><thead><tr><th>Date</th><th>Destination</th><th class="num">Montant</th><th></th></tr></thead><tbody>
    ${outs.slice().reverse().map(o => `<tr><td>${esc(String(o.date).split('-').reverse().join('/'))}</td><td>${esc(o.dest)}</td><td class="num">− ${fmt(o.amt)}</td><td class="x"><button class="del odel" data-oid="${esc(o.id)}" aria-label="Supprimer la sortie">×</button></td></tr>`).join('') || '<tr><td colspan="4" class="mute">Aucune sortie saisie.</td></tr>'}
    </tbody></table></div>
  </div>
  <div class="card scroll"><h2>Où part l'argent du Casden</h2>
    <table class="mt"><thead><tr><th>Année</th>${destCols.map(d => `<th class="num">${esc(d)}</th>`).join('')}<th class="num">Total sorti</th></tr></thead><tbody>
    ${Object.keys(byYear).sort().reverse().map(y => `<tr><td>${y}</td>${destCols.map(d => `<td class="num">${byYear[y][d] ? fmt(byYear[y][d]) : '<span class="mute">—</span>'}</td>`).join('')}<td class="num"><b>${fmt(Object.values(byYear[y]).reduce((a, v) => a + v, 0))}</b></td></tr>`).join('') || `<tr><td colspan="${destCols.length + 2}" class="mute">Aucune sortie pour l'instant.</td></tr>`}
    </tbody></table>
    <p class="note">Compte courant : retraits pointés en catégorie « ${RET_CASDEN} » (pour renflouer le compte).</p>
  </div>`;
}
document.addEventListener('change', e => {
  if (e.target.id === 'cStart0') { S.courant = { start: parse(e.target.value) }; persistCourant(); render(); return; }
  if (e.target.id === 'cStart' || e.target.id === 'cFrom') {
    S.casden = { ...(S.casden || {}), start: parse($('#cStart').value), from: $('#cFrom').value };
    persistCasden(); render();
  }
});

document.addEventListener('click', e => {
  const t = e.target;
  if (t.id === 'oAdd') {
    const amt = parse($('#oAmt').value), date = $('#oDate').value;
    if (!amt || !/^\d{4}-\d{2}-\d{2}$/.test(date)) { $('#oAmt').focus(); return; }
    if (!S.casden) S.casden = { start: parse($('#cStart').value), from: $('#cFrom').value };
    S.casden.outs = [...(S.casden.outs || []), { id: uid(), date, dest: $('#oDest').value, amt }];
    persistCasden(); render(); return;
  }
  const d = t.closest('.odel');
  if (d && S.casden) { S.casden.outs = (S.casden.outs || []).filter(o => o.id !== d.dataset.oid); persistCasden(); render(); }
});
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'oAmt') $('#oAdd').click(); });

function render() {
  const ks = keys();
  if (!ks.includes(ui.month)) ui.month = ks[ks.length - 1] || null;
  for (const [t, v] of [['M', '#viewM'], ['S', '#viewS'], ['C', '#viewC']]) {
    $(v).hidden = ui.tab !== t;
    $('#tab' + t).setAttribute('aria-selected', ui.tab === t);
  }
  ui.tab === 'M' ? renderMonth() : ui.tab === 'S' ? renderStats() : renderCasden();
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
  else if (t.classList.contains('f-rec')) l.rec = t.checked;
  else if (t.classList.contains('f-lab')) l.label = t.value.trim();
  else if (t.classList.contains('f-cat')) l.cat = t.value;
  else if (t.classList.contains('f-amt')) l.amt = parse(t.value);
  else if (t.classList.contains('f-dt')) l.date = t.value;
  persist(ui.month);
  rerenderKeepFocus();
});
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('td input[type=text], #cStart, #cStart0')) e.target.blur(); });
document.addEventListener('click', e => {
  const t = e.target;
  if (t.closest('.del') && !t.closest('.odel')) {
    const id = t.closest('tr').dataset.id;
    M().lines = M().lines.filter(l => l.id !== id);
    persist(ui.month); render(); return;
  }
  if (t.dataset.add) {
    const type = t.dataset.add;
    const l = { id: uid(), type, label: '', cat: type === 'in' ? 'Revenus' : type === 'cb' ? 'Courses' : 'Autre', amt: 0, ok: false };
    if (type === 'cb') l.date = ui.month === todayKey() ? todayDate() : ui.month + '-01';
    M().lines.push(l);
    persist(ui.month); render();
    const el = document.querySelector(`tr[data-id="${l.id}"] .f-lab`); el && el.focus();
    return;
  }
  if (t.dataset.first !== undefined) createNext($('#startM').value);
});
$('#newM').onclick = () => createNext();
$('#month').onchange = e => { ui.month = e.target.value; render(); };
$('#year').onchange = e => { ui.year = e.target.value; ui.period = 'all'; render(); };
$('#period').onchange = e => { ui.period = e.target.value; render(); };
$('#tabM').onclick = () => { ui.tab = 'M'; render(); };
$('#tabS').onclick = () => { ui.tab = 'S'; render(); };
$('#tabC').onclick = () => { ui.tab = 'C'; render(); };

$('#delM').onclick = () => modal(`<h3>Supprimer ${mLabel(ui.month).toLowerCase()} ?</h3><p>Toutes les lignes de ce mois seront effacées définitivement. Pense à sauvegarder avant si tu as un doute.</p><div class="act"><button class="btn" data-close>Annuler</button><button class="btn pri" id="okDel">Supprimer</button></div>`, () => {
  $('#okDel').onclick = () => {
    const k = ui.month; clearTimeout(timers[k]); timers[k] = null; delete S.months[k]; ui.month = null; close(); render();
    track(deleteDoc(monthRef(k)));
  };
});

// ---------- Sauvegarde / chargement JSON ----------
$('#exp').onclick = () => {
  const data = JSON.stringify({ app: 'mon-suivi-budget', v: 4, exportedAt: new Date().toISOString(), courant: S.courant, casden: S.casden, months: S.months }, null, 1);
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
  let months, casden = null, courant = null;
  try {
    const d = JSON.parse(await f.text());
    if (d.months) months = d.months;
    else if (d.profiles) months = (d.profiles[d.current] || Object.values(d.profiles)[0]).months; // ancien prototype
    if (!months || typeof months !== 'object') throw 0;
    months = Object.fromEntries(Object.entries(months).filter(([k, v]) => validKey(k) && v && Array.isArray(v.lines)));
    for (const v of Object.values(months)) migrateLines(v.lines);
    if (d.courant) courant = { start: parse(d.courant.start) };
    if (d.casden && validKey(d.casden.from)) casden = { start: parse(d.casden.start), from: d.casden.from,
      outs: (Array.isArray(d.casden.outs) ? d.casden.outs : []).filter(o => o && /^\d{4}-\d{2}-\d{2}$/.test(o.date)).map(o => ({ id: String(o.id || uid()), date: o.date, dest: String(o.dest || 'Autre'), amt: parse(o.amt) })) };
  } catch (err) {
    modal(`<h3>Fichier non reconnu</h3><p>Ce fichier n'est pas une sauvegarde de Mon Suivi Budget.</p><div class="act"><button class="btn pri" data-close>OK</button></div>`);
    return;
  }
  const n = Object.keys(months).length;
  modal(`<h3>Charger cette sauvegarde ?</h3><p>${n} mois seront chargés${casden ? ', ainsi que le solde de départ du Casden' : ''}. Ils remplaceront les mois du même nom ; les autres mois de ton budget sont conservés.</p><div class="act"><button class="btn" data-close>Annuler</button><button class="btn pri" id="okI">Charger</button></div>`, () => {
    $('#okI').onclick = () => {
      close();
      const b = writeBatch(db);
      for (const [k, v] of Object.entries(months)) { S.months[k] = { lines: v.lines }; b.set(monthRef(k), { lines: v.lines, updatedAt: Date.now() }); }
      if (casden) { S.casden = casden; b.set(userRef(), { casden }, { merge: true }); }
      if (courant) { S.courant = courant; b.set(userRef(), { courant }, { merge: true }); }
      track(b.commit());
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
  if (state !== 'app') { $('#viewM').hidden = $('#viewS').hidden = $('#viewC').hidden = true; }
}
onAuthStateChanged(auth, async u => {
  user = u;
  if (!u) { S = { months: {}, casden: null, courant: null }; $('#who').textContent = ''; show('login'); return; }
  show('loading');
  $('#who').textContent = 'Budget de ' + (u.displayName || u.email);
  try { await loadAll(); if (!pending) setStatus('Enregistré ✓'); }
  catch (e) { console.error(e); setStatus('⚠ Lecture impossible'); }
  ui.month = null; show('app'); render();
});
