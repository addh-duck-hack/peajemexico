import { TestBed } from '@angular/core/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { HttpClient, HttpHeaders, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { environment } from '@environments/environment';
import { UserService } from 'src/app/services/user.service';
import { UserResponse } from '../shared/interfaces/user.interface';
import { sessionExpiredInterceptor } from './session-expired.interceptor';

describe('sessionExpiredInterceptor', () => {
  let http: HttpClient;
  let httpMock: HttpTestingController;
  let userService: UserService;
  let router: Router;

  const url = `${environment.urlbackend}/api/ds/users`;
  const withToken = (token: string) => ({ headers: new HttpHeaders({ Authorization: `Bearer ${token}` }) });
  const fail401 = (code: string) => ({ ok: false, error: { status: 401, code, message: 'x' } });

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        provideHttpClient(withInterceptors([sessionExpiredInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpClient);
    httpMock = TestBed.inject(HttpTestingController);
    userService = TestBed.inject(UserService);
    router = TestBed.inject(Router);
    spyOn(userService, 'clearSession').and.callThrough();
    spyOn(router, 'navigate').and.resolveTo(true);
    userService.sessionUser.set({ token: 'actual' } as UserResponse);
  });

  afterEach(() => {
    httpMock.verify();
    localStorage.removeItem(environment.localStorageName);
  });

  it('cierra la sesión si el backend revoca el token actual y re-emite el error', () => {
    let received: unknown;
    http.get(url, withToken('actual')).subscribe({ error: (e) => (received = e) });
    httpMock.expectOne(url).flush(fail401('TOKEN_REVOKED'), { status: 401, statusText: 'Unauthorized' });

    expect(userService.clearSession).toHaveBeenCalled();
    expect(userService.sessionUser()).toBeNull();
    expect(received).toBeDefined();
  });

  it('manda a /login?sesion=expirada si se cierra estando en /admin', () => {
    spyOnProperty(router, 'url').and.returnValue('/admin/usuarios');
    http.get(url, withToken('actual')).subscribe({ error: () => {} });
    httpMock.expectOne(url).flush(fail401('TOKEN_REVOKED'), { status: 401, statusText: 'Unauthorized' });

    expect(router.navigate).toHaveBeenCalledWith(['/login'], { queryParams: { sesion: 'expirada' } });
  });

  it('fuera de /admin cierra la sesión sin redirigir', () => {
    spyOnProperty(router, 'url').and.returnValue('/calcular-mi-ruta');
    http.get(url, withToken('actual')).subscribe({ error: () => {} });
    httpMock.expectOne(url).flush(fail401('TOKEN_INVALID_OR_EXPIRED'), { status: 401, statusText: 'Unauthorized' });

    expect(userService.clearSession).toHaveBeenCalled();
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it('no cierra una sesión nueva por la respuesta tardía de un token anterior', () => {
    http.get(url, withToken('anterior')).subscribe({ error: () => {} });
    httpMock.expectOne(url).flush(fail401('TOKEN_REVOKED'), { status: 401, statusText: 'Unauthorized' });

    expect(userService.clearSession).not.toHaveBeenCalled();
  });

  it('ignora otros 401 (p. ej. credenciales incorrectas en el login)', () => {
    http.get(url, withToken('actual')).subscribe({ error: () => {} });
    httpMock.expectOne(url).flush(fail401('INVALID_CREDENTIALS'), { status: 401, statusText: 'Unauthorized' });

    expect(userService.clearSession).not.toHaveBeenCalled();
  });
});
