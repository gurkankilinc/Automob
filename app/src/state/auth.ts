import { api, ApiHttpError, type ApiUserRole } from "../api/client";

export interface AuthUser {
  email: string;
  role: ApiUserRole;
  name: string;
}

const STORAGE_KEY = "automob_token";

export const auth = {
  user: null as AuthUser | null,

  /** Sayfa açılışında saklı token'ı doğrular. true = oturum geçerli. */
  async restore(): Promise<boolean> {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (!stored) return false;
    api.setToken(stored);
    try {
      const me = await api.me();
      this.user = me;
      return true;
    } catch (e) {
      if (e instanceof ApiHttpError && (e.status === 401 || e.status === 403)) {
        localStorage.removeItem(STORAGE_KEY);
      }
      api.setToken(null);
      return false;
    }
  },

  async login(email: string, password: string): Promise<void> {
    const res = await api.login(email, password);
    localStorage.setItem(STORAGE_KEY, res.token);
    api.setToken(res.token);
    this.user = { email: res.email, role: res.role, name: res.name };
  },

  async rename(name: string): Promise<void> {
    this.user = await api.updateMe(name);
  },

  /** Diğer cihazlardaki oturumlar kapanır; bu cihaz yeni token ile açık kalır. */
  async changePassword(current: string, next: string): Promise<void> {
    const res = await api.changePassword(current, next);
    localStorage.setItem(STORAGE_KEY, res.token);
    api.setToken(res.token);
  },

  logout(): void {
    localStorage.removeItem(STORAGE_KEY);
    api.setToken(null);
    this.user = null;
  },
};
