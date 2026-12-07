// Alertas con la app cerrada (Fase 3): suscripción Web Push con TU propio servidor
// gratuito (Cloudflare Worker, ver servidor.html). La app le manda tus alertas y el
// servidor revisa los precios cada minuto en horario de bolsa.
import { load, save } from './store.js';

export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
export const isStandalone = () => (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
export const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

function b64uToBytes(s) {
  let t = s.replace(/-/g, '+').replace(/_/g, '/');
  while (t.length % 4) t += '=';
  const bin = atob(t);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12));

export class PushLink {
  constructor() {
    this.cfg = { url: '', id: null, enabled: false, vapid: '', lastSync: 0, lastError: '', server: null, ...load('push', {}) };
  }

  persist() {
    save('push', this.cfg);
  }

  base() {
    return this.cfg.url.trim().replace(/\/+$/, '');
  }

  async api(path, body) {
    const init = body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {};
    let res;
    try {
      res = await fetch(this.base() + path, init);
    } catch {
      throw new Error('No se pudo conectar con tu servidor. Revisa la dirección.');
    }
    const j = await res.json().catch(() => ({}));
    if (res.status === 409 && j.error === 'vapid') {
      const e = new Error('vapid');
      e.publicKey = j.publicKey;
      throw e;
    }
    if (!res.ok || j.ok === false) throw new Error(j.error || 'Tu servidor respondió ' + res.status);
    return j;
  }

  async subscribe(publicKey) {
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (sub && this.cfg.vapid && this.cfg.vapid !== publicKey) {
      await sub.unsubscribe();
      sub = null;
    }
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToBytes(publicKey) });
    this.cfg.vapid = publicKey;
    this.persist();
    return sub;
  }

  // Debe llamarse desde un toque del usuario (iPhone lo exige para pedir permiso).
  async enable(url, items, finnhubKey) {
    if (!/^https:\/\/[^\s/]+/.test(url.trim())) throw new Error('La dirección debe empezar con https://');
    this.cfg.url = url.trim();
    this.cfg.id = this.cfg.id || newId();
    this.persist();
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') throw new Error('Necesitas permitir las notificaciones para recibir alertas.');
    const info = await this.api('/api/vapid');
    await this.subscribe(info.publicKey);
    this.cfg.enabled = true;
    this.persist();
    return this.sync(items, finnhubKey);
  }

  async sync(items, finnhubKey) {
    if (!this.cfg.enabled || !this.cfg.url) return null;
    try {
      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) sub = await this.subscribe(this.cfg.vapid || (await this.api('/api/vapid')).publicKey);
      let j;
      try {
        j = await this.api('/api/sync', { id: this.cfg.id, subscription: sub.toJSON(), vapid: this.cfg.vapid, items, finnhubKey: finnhubKey || undefined });
      } catch (e) {
        if (e.message !== 'vapid') throw e;
        // El servidor cambió de llave: nos suscribimos otra vez con la nueva.
        sub = await this.subscribe(e.publicKey);
        j = await this.api('/api/sync', { id: this.cfg.id, subscription: sub.toJSON(), vapid: this.cfg.vapid, items, finnhubKey: finnhubKey || undefined });
      }
      this.cfg.lastSync = Date.now();
      this.cfg.lastError = '';
      this.cfg.server = { items: j.items, armed: j.armed, hasKey: j.hasKey, market: j.market, version: j.version };
      this.persist();
      return j;
    } catch (e) {
      this.cfg.lastError = e.message || String(e);
      this.persist();
      throw e;
    }
  }

  test() {
    return this.api('/api/test', { id: this.cfg.id });
  }

  async disable() {
    try { await this.api('/api/remove', { id: this.cfg.id }); } catch { /* el servidor puede no responder */ }
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) await sub.unsubscribe();
    } catch { /* nada */ }
    this.cfg.enabled = false;
    this.cfg.server = null;
    this.persist();
  }
}
