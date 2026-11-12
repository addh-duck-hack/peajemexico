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
import { UserResponse } from 'src/app/shared/interfaces/user.interface';

type UnsubscribeAction = 'unsubscribe' | 'delete';

// Página a la que llega el link "Darme de baja" de los correos. Ofrece dos opciones:
// dejar de recibir correos (la cuenta se conserva) o eliminar la cuenta por completo.
// Ambas se autorizan con el token del link, no requieren sesión iniciada.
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

  descriptionError = signal<string>('')
  descriptionSuccess = signal<string>('')
  // Acción en curso: bloquea ambos botones mientras se consume el servicio
  loadingAction = signal<UnsubscribeAction | null>(null);
  // Eliminar la cuenta es irreversible, así que pide una confirmación extra
  confirmingDelete = signal(false);
  // Acción que ya se completó: oculta las opciones y deja solo el mensaje final
  completedAction = signal<UnsubscribeAction | null>(null);

  userService = inject(UserService);
  router = inject(Router);
  private seo = inject(SeoService);

  constructor(){
    // Ruta solo-CSR, sin HTML prerenderizado propio y ya bloqueada en robots.txt.
    this.seo.setNoIndex();
    if(!this.token()){
      this.router.navigate(['/']);
    }
  }

  unsubscribe(){
    this.run('unsubscribe', this.userService.unsubscribeEmails(this.token()));
  }

  deleteAccount(){
    this.run('delete', this.userService.deleteAccountFromEmail(this.token()));
  }

  private run(action: UnsubscribeAction, request: Observable<UserResponse>){
    if (this.loadingAction()) return;
    this.loadingAction.set(action);
    this.descriptionError.set('');
    request.subscribe({
      next: (response) => {
        // Si la cuenta eliminada tenía sesión abierta en este navegador, ya no es válida
        if (action === 'delete') this.userService.clearSession();
        this.descriptionSuccess.set(response.message);
        this.completedAction.set(action);
        this.confirmingDelete.set(false);
        this.loadingAction.set(null);
      },
      error: (error: HttpErrorResponse) => {
        this.descriptionError.set(error.error?.error?.message ?? 'No pudimos procesar tu solicitud. Intenta nuevamente más tarde.');
        this.loadingAction.set(null);
      }
    })
  }
}
