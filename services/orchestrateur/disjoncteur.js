/**
 * Disjoncteur (Circuit Breaker) : FERME -> OUVERT après `seuil` échecs consécutifs,
 * puis DEMI_OUVERT après `delaiMs` pour un appel d'essai.
 * `panneSimulee` permet d'injecter une panne depuis l'interface (chaos engineering).
 */
class CircuitOuvertError extends Error {
  constructor(nom) { super(`Circuit ${nom} ouvert : appel non tenté`); this.circuitOuvert = true; }
}

class Disjoncteur {
  constructor(nom, { seuil = 2, delaiMs = 15000, surFermeture } = {}) {
    Object.assign(this, { nom, seuil, delaiMs, surFermeture });
    this.etat = 'FERME';
    this.echecsConsecutifs = 0;
    this.ouvertLe = null;
    this.panneSimulee = false;
    this.stats = { appels: 0, succes: 0, echecs: 0, rejets: 0 };
    this.derniereErreur = null;
  }

  async executer(fn) {
    if (this.etat === 'OUVERT') {
      if (Date.now() - this.ouvertLe < this.delaiMs) {
        this.stats.rejets++;
        throw new CircuitOuvertError(this.nom);
      }
      this.etat = 'DEMI_OUVERT';
    }
    this.stats.appels++;
    try {
      if (this.panneSimulee) throw new Error(`Service ${this.nom} injoignable (panne simulée)`);
      const r = await fn();
      this.succes();
      return r;
    } catch (e) {
      this.echec(e);
      throw e;
    }
  }

  succes() {
    this.stats.succes++;
    this.echecsConsecutifs = 0;
    if (this.etat !== 'FERME') {
      this.etat = 'FERME';
      this.ouvertLe = null;
      if (this.surFermeture) this.surFermeture(this.nom);
    }
  }

  echec(e) {
    this.stats.echecs++;
    this.echecsConsecutifs++;
    this.derniereErreur = { message: e.message, le: new Date().toISOString() };
    if (this.etat === 'DEMI_OUVERT' || this.echecsConsecutifs >= this.seuil) {
      this.etat = 'OUVERT';
      this.ouvertLe = Date.now();
    }
  }

  etatPublic() {
    const restant = this.etat === 'OUVERT' ? Math.max(0, this.delaiMs - (Date.now() - this.ouvertLe)) : 0;
    return {
      service: this.nom, etat: this.etat, panneSimulee: this.panneSimulee, seuil: this.seuil, delaiMs: this.delaiMs,
      echecsConsecutifs: this.echecsConsecutifs, reessaiDansMs: restant, stats: this.stats, derniereErreur: this.derniereErreur
    };
  }
}

module.exports = { Disjoncteur, CircuitOuvertError };

// Auto-contrôle : `node services/orchestrateur/disjoncteur.js`
if (require.main === module) {
  const assert = require('assert');
  (async () => {
    let fermetures = 0;
    const d = new Disjoncteur('test', { seuil: 2, delaiMs: 50, surFermeture: () => fermetures++ });
    const ko = () => Promise.reject(new Error('ko'));
    await d.executer(ko).catch(() => {});
    assert.strictEqual(d.etat, 'FERME');
    await d.executer(ko).catch(() => {});
    assert.strictEqual(d.etat, 'OUVERT');
    await assert.rejects(d.executer(async () => 1), e => e.circuitOuvert);
    assert.strictEqual(d.stats.rejets, 1);
    await new Promise(r => setTimeout(r, 60));
    assert.strictEqual(await d.executer(async () => 42), 42); // essai en DEMI_OUVERT réussi
    assert.strictEqual(d.etat, 'FERME');
    assert.strictEqual(fermetures, 1);
    d.panneSimulee = true;
    await assert.rejects(d.executer(async () => 1), /panne simulée/);
    console.log('disjoncteur.js : auto-contrôle OK');
  })();
}
