import { inject, Injectable, signal, PLATFORM_ID } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { EmailPreferencesResponse, SessionUserResponse, User, UserResponse } from '../shared/interfaces/user.interface';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { environment } from '@environments/environment';
import { Observable } from 'rxjs';

@Injectable({
  providedIn: 'root'
})

export class UserService {
  private http = inject(HttpClient);
  private isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  env = environment;
  sessionUser = signal<UserResponse | null>(null);

  constructor() {
    if (this.isBrowser) this.loadSession();
  }

  saveSession(user: UserResponse): void {
    this.sessionUser.set(user);
    if (this.isBrowser) localStorage.setItem(this.env.localStorageName, JSON.stringify(user));
  }

  loadSession(): void {
    if (!this.isBrowser) return;
    const data = localStorage.getItem(this.env.localStorageName);
    if (data) {
      const userResponse: UserResponse = JSON.parse(data);
      if (this.isTokenValid(userResponse.token)) {
        this.sessionUser.set(userResponse);
      } else {
        this.clearSession();
      }
    }
  }

  clearSession(): void {
    this.sessionUser.set(null);
    if (this.isBrowser) localStorage.removeItem(this.env.localStorageName);
  }

  /**
   * Confirma con el backend que la sesión guardada sigue siendo válida y refresca los
   * datos del usuario (nombre, rol). Se llama al arrancar la app (ver app.ts): el JWT solo
   * se revisa localmente por expiración, así que sin esto una sesión revocada en el backend
   * (contraseña cambiada, cuenta eliminada) seguiría "abierta" en la UI. Si el backend la
   * rechaza, sessionExpiredInterceptor la cierra; ante errores de red se conserva.
   */
  refreshSession(): void {
    if (!this.isBrowser) return;
    const session = this.sessionUser();
    if (!session || !this.isTokenValid(session.token)) return;

    this.http.get<SessionUserResponse>(`${ this.env.urlbackend }/api/ds/users/me`, {
      headers: this.authHeaders(session.token)
    }).subscribe({
      next: ({ user }) => {
        // Solo si la sesión no cambió mientras tanto (logout o login con otra cuenta)
        if (this.sessionUser()?.token === session.token) {
          this.saveSession({ ...session, user });
        }
      },
      error: () => {
        // 401 de sesión inválida: ya lo atendió el interceptor. Otros errores (red, 5xx)
        // no son motivo para cerrar la sesión.
      }
    });
  }

  isTokenValid(token?: string): boolean {
    const jwt = token || this.sessionUser()?.token;
    if (!jwt) return false;
    try {
      const payload = JSON.parse(atob(jwt.split('.')[1]));
      const currentTime = Math.floor(Date.now() / 1000);
      return payload.exp > currentTime;
    } catch (error) {
      return false;
    }
  }

  loginNewSession(email:string, pass:string):Observable<UserResponse> {
    const bodyRequest = {
      email: email,
      password: pass
    };
    return this.http.post<UserResponse>(`${ this.env.urlbackend }/api/ds/users/login`,bodyRequest);
  }

  registerNewUser(name:string, email:string, pass:string):Observable<UserResponse> {
    const bodyRequest = {
      name: name,
      email: email,
      password: pass
    };
    return this.http.post<UserResponse>(`${ this.env.urlbackend }/api/ds/users/register`,bodyRequest);
  }

  validateEmail(token: string): Observable<UserResponse>{
    return this.http.get<UserResponse>(`${ this.env.urlbackend }/api/ds/users/verify`, {
      params:{
        token: token
      }
    });
  }

  forgotPassword(email:String): Observable<UserResponse>{
    const bodyRequest = {
      email: email
    };
    return this.http.post<UserResponse>(`${ this.env.urlbackend }/api/ds/users/forgot-password`,bodyRequest);
  }

  resetPassword(token:string, pass:string): Observable<UserResponse>{
    const bodyRequest = {
      newPassword: pass,
      token: token
    };
    return this.http.post<UserResponse>(`${ this.env.urlbackend }/api/ds/users/reset-password`,bodyRequest);
  }

  // Estado del link de baja: emailOptOut true/false; responde 404 si la cuenta ya fue eliminada
  emailPreferencesStatus(token: string): Observable<EmailPreferencesResponse>{
    return this.http.post<EmailPreferencesResponse>(`${ this.env.urlbackend }/api/ds/users/email-preferences/status`, { token });
  }

  // Baja desde el link de los correos: conserva la cuenta, deja de recibir correos informativos
  unsubscribeEmails(token: string): Observable<EmailPreferencesResponse>{
    return this.http.post<EmailPreferencesResponse>(`${ this.env.urlbackend }/api/ds/users/email-preferences/unsubscribe`, { token });
  }

  // Revierte la baja desde el mismo link: vuelve a recibir correos informativos
  subscribeEmails(token: string): Observable<EmailPreferencesResponse>{
    return this.http.post<EmailPreferencesResponse>(`${ this.env.urlbackend }/api/ds/users/email-preferences/subscribe`, { token });
  }

  // Baja desde el link de los correos: elimina la cuenta (y el correo) por completo
  deleteAccountFromEmail(token: string): Observable<EmailPreferencesResponse>{
    return this.http.post<EmailPreferencesResponse>(`${ this.env.urlbackend }/api/ds/users/email-preferences/delete-account`, { token });
  }

  // --- Administración de usuarios (/admin/usuarios, solo super_admin) ---

  private authHeaders(token: string): HttpHeaders {
    return new HttpHeaders({ Authorization: `Bearer ${token}` });
  }

  getAllUsers(token: string): Observable<User[]> {
    return this.http.get<User[]>(`${ this.env.urlbackend }/api/ds/users`, { headers: this.authHeaders(token) });
  }

  // Envía el correo de bienvenida a un usuario ya verificado
  sendWelcomeEmail(id: string, token: string): Observable<UserResponse> {
    return this.http.post<UserResponse>(`${ this.env.urlbackend }/api/ds/users/${ id }/send-welcome-email`, {}, { headers: this.authHeaders(token) });
  }

  // Reenvía el correo de verificación (con un link nuevo) a un usuario sin verificar
  sendVerificationEmail(id: string, token: string): Observable<UserResponse> {
    return this.http.post<UserResponse>(`${ this.env.urlbackend }/api/ds/users/${ id }/send-verification-email`, {}, { headers: this.authHeaders(token) });
  }
}
