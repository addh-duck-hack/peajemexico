import { TestBed } from '@angular/core/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { environment } from '@environments/environment';
import { sessionExpiredInterceptor } from '../interceptors/session-expired.interceptor';
import { User, UserResponse } from '../shared/interfaces/user.interface';
import { UserService } from './user.service';

describe('UserService.refreshSession', () => {
  let service: UserService;
  let httpMock: HttpTestingController;

  const meUrl = `${environment.urlbackend}/api/ds/users/me`;
  // JWT sin firmar con exp en el futuro: isTokenValid solo revisa exp localmente
  const fakeJwt = (sub: string) =>
    `x.${btoa(JSON.stringify({ sub, exp: Math.floor(Date.now() / 1000) + 3600 }))}.y`;
  const session = (token: string, name: string, role = 'customer') =>
    ({ message: '', token, user: { _id: '1', name, role } as User }) as UserResponse;

  beforeEach(() => {
    localStorage.removeItem(environment.localStorageName);
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        provideHttpClient(withInterceptors([sessionExpiredInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    service = TestBed.inject(UserService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
    localStorage.removeItem(environment.localStorageName);
  });

  it('no consulta al backend si no hay sesión', () => {
    service.refreshSession();
    httpMock.expectNone(meUrl);
  });

  it('refresca nombre y rol con lo que devuelve /users/me, conservando el token', () => {
    const token = fakeJwt('a');
    service.saveSession(session(token, 'Nombre viejo'));

    service.refreshSession();
    const req = httpMock.expectOne(meUrl);
    expect(req.request.headers.get('Authorization')).toBe(`Bearer ${token}`);
    req.flush({ user: { _id: '1', name: 'Nombre nuevo', role: 'super_admin' } });

    expect(service.sessionUser()?.token).toBe(token);
    expect(service.sessionUser()?.user.name).toBe('Nombre nuevo');
    expect(service.sessionUser()?.user.role).toBe('super_admin');
    expect(JSON.parse(localStorage.getItem(environment.localStorageName)!).user.name).toBe('Nombre nuevo');
  });

  it('cierra la sesión si el backend la revocó (vía el interceptor)', () => {
    service.saveSession(session(fakeJwt('a'), 'Ana'));

    service.refreshSession();
    httpMock.expectOne(meUrl).flush(
      { ok: false, error: { status: 401, code: 'TOKEN_REVOKED', message: 'x' } },
      { status: 401, statusText: 'Unauthorized' }
    );

    expect(service.sessionUser()).toBeNull();
    expect(localStorage.getItem(environment.localStorageName)).toBeNull();
  });

  it('conserva la sesión ante errores de red o del servidor', () => {
    service.saveSession(session(fakeJwt('a'), 'Ana'));

    service.refreshSession();
    httpMock.expectOne(meUrl).flush(null, { status: 503, statusText: 'Service Unavailable' });

    expect(service.sessionUser()?.user.name).toBe('Ana');
  });

  it('no pisa una sesión nueva abierta mientras la respuesta estaba en camino', () => {
    service.saveSession(session(fakeJwt('a'), 'Ana'));
    service.refreshSession();
    const req = httpMock.expectOne(meUrl);

    const newer = session(fakeJwt('b'), 'Beto');
    service.saveSession(newer);
    req.flush({ user: { _id: '1', name: 'Ana', role: 'customer' } });

    expect(service.sessionUser()).toEqual(newer);
  });
});
