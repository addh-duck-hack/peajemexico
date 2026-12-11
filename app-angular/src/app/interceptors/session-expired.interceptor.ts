import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, throwError } from 'rxjs';
import { environment } from '@environments/environment';
import { UserService } from 'src/app/services/user.service';

/**
 * Códigos 401 del backend (backend/middleware/authMiddleware.js verifyToken) que
 * significan que el token de la sesión ya no sirve: expiró, la contraseña cambió
 * (TOKEN_REVOKED, ver passwordVersion en el backend), la cuenta se eliminó o el rol
 * ya no es válido. El frontend solo revisa la expiración del JWT localmente, así que
 * sin esto la sesión seguiría "abierta" en la UI aunque el backend ya la rechace.
 */
const SESSION_INVALID_CODES = new Set([
  'TOKEN_REVOKED',
  'TOKEN_INVALID_OR_EXPIRED',
  'TOKEN_INVALID_ROLE',
]);

/** Rutas que requieren sesión: si se cierra estando en ellas, se manda a /login. */
const PROTECTED_ROUTE_PREFIXES = ['/admin'];

export const sessionExpiredInterceptor: HttpInterceptorFn = (req, next) => {
  const userService = inject(UserService);
  const router = inject(Router);

  return next(req).pipe(
    catchError((error: unknown) => {
      if (
        error instanceof HttpErrorResponse &&
        error.status === 401 &&
        req.url.startsWith(environment.urlbackend) &&
        SESSION_INVALID_CODES.has(error.error?.error?.code)
      ) {
        // Solo si la petición llevaba el token de la sesión actual: una respuesta tardía
        // de una sesión anterior no debe cerrar una sesión nueva que se abrió mientras.
        const sentToken = req.headers.get('Authorization')?.replace(/^Bearer\s+/, '') ?? '';
        const currentToken = userService.sessionUser()?.token ?? '';
        if (sentToken && sentToken === currentToken) {
          userService.clearSession();
          const currentPath = router.url.split('?')[0];
          if (PROTECTED_ROUTE_PREFIXES.some((prefix) => currentPath.startsWith(prefix))) {
            router.navigate(['/login'], { queryParams: { sesion: 'expirada' } });
          }
        }
      }
      // Se re-emite el error para que cada componente siga manejando su propio estado
      return throwError(() => error);
    })
  );
};
