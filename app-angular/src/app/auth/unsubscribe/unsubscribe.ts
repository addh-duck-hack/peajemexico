import { HttpErrorResponse } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { environment } from '@environments/environment';
import { map, Observable } from 'rxjs';
import { UserService } from 'src/app/services/user.service';
import { Navbar } from 'src/app/shared/components/navbar/navbar';
import { MainFooter } from 'src/app/shared/components/main-footer/main-footer';
import { SeoService } from 'src/app/services/seo.service';
import { EmailPreferencesResponse } from 'src/app/shared/interfaces/user.interface';

type UnsubscribeAction = 'unsubscribe' | 'subscribe' | 'delete';
// Qué muestra la página, según el estado real de la cuenta en el backend:
// - loading: consultando el estado del link
// - subscribed: recibe correos → ofrece darse de baja
// - unsubscribed: ya se dio de baja → ofrece volver a darse de alta
// - deleted: la cuenta ya no existe → informa y ofrece registrarse de nuevo
// - invalid: el link no sirve (token inválido/expirado) o no se pudo consultar
type ViewState = 'loading' | 'subscribed' | 'unsubscribed' | 'deleted' | 'invalid';

const GENERIC_ERROR = 'No pudimos procesar tu solicitud. Intenta nuevamente más tarde.';

// Página a la que llega el link "Darme de baja" de los correos. Las acciones se
// autorizan con el token del link, no requieren sesión iniciada.
@Component({
  selector: 'app-unsubscribe',
  imports: [RouterLink, Navbar, MainFooter],
  templateUrl: './unsubscribe.html',
  styleUrl: './unsubscribe.css'
})
export default class Unsubscribe {
  env = environment
  token = toSignal(
    inject(ActivatedRoute).queryParams.pipe(
      map((params) => params['token'])
    )
  );

  state = signal<ViewState>('loading');
  descriptionError = signal<string>('')
  descriptionSuccess = signal<string>('')
  // Acción en curso: bloquea los botones mientras se consume el servicio
  loadingAction = signal<UnsubscribeAction | null>(null);
  // Eliminar la cuenta es irreversible, así que pide una confirmación extra
  confirmingDelete = signal(false);

  userService = inject(UserService);
  router = inject(Router);
  private seo = inject(SeoService);

  constructor(){
    // Ruta solo-CSR, sin HTML prerenderizado propio y ya bloqueada en robots.txt.
    this.seo.setNoIndex();
    if(!this.token()){
      this.router.navigate(['/']);
      return;
    }
    this.loadStatus();
  }

  private loadStatus(){
    this.userService.emailPreferencesStatus(this.token()).subscribe({
      next: (response) => this.state.set(response.emailOptOut ? 'unsubscribed' : 'subscribed'),
      error: (error: HttpErrorResponse) => this.handleError(error, true),
    });
  }

  unsubscribe(){
    this.run('unsubscribe', this.userService.unsubscribeEmails(this.token()));
  }

  subscribe(){
    this.run('subscribe', this.userService.subscribeEmails(this.token()));
  }

  deleteAccount(){
    this.run('delete', this.userService.deleteAccountFromEmail(this.token()));
  }

  private run(action: UnsubscribeAction, request: Observable<EmailPreferencesResponse>){
    if (this.loadingAction()) return;
    this.loadingAction.set(action);
    this.descriptionError.set('');
    this.descriptionSuccess.set('');
    request.subscribe({
      next: (response) => {
        if (action === 'delete') {
          // Si la cuenta eliminada tenía sesión abierta en este navegador, ya no es válida
          this.userService.clearSession();
          this.state.set('deleted');
        } else {
          this.state.set(response.emailOptOut ? 'unsubscribed' : 'subscribed');
          this.descriptionSuccess.set(response.message ?? '');
        }
        this.confirmingDelete.set(false);
        this.loadingAction.set(null);
      },
      error: (error: HttpErrorResponse) => {
        this.handleError(error, false);
        this.loadingAction.set(null);
      }
    })
  }

  // `initialLoad`: en la consulta inicial no hay opciones en pantalla, así que
  // cualquier falla deja la página en el estado `invalid` con el mensaje.
  private handleError(error: HttpErrorResponse, initialLoad: boolean){
    // La cuenta ya no existe (se eliminó antes, quizá desde este mismo link)
    if (error.error?.error?.code === 'USER_NOT_FOUND') {
      this.confirmingDelete.set(false);
      this.state.set('deleted');
      return;
    }
    this.descriptionError.set(error.error?.error?.message ?? GENERIC_ERROR);
    if (initialLoad) this.state.set('invalid');
  }
}
