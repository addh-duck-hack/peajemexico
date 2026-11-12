import { Component, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { Observable } from 'rxjs';
import { UserService } from 'src/app/services/user.service';
import { SeoService } from 'src/app/services/seo.service';
import { Navbar } from 'src/app/shared/components/navbar/navbar';
import { User, UserResponse } from 'src/app/shared/interfaces/user.interface';

// Listado de usuarios registrados para el super_admin. Desde aquí se puede enviar
// manualmente el correo de bienvenida (cuentas verificadas) o reenviar el de
// verificación (cuentas sin verificar).
@Component({
  selector: 'admin-users-list',
  imports: [RouterLink, Navbar, DatePipe],
  templateUrl: './admin-users-list.html',
  styleUrl: './admin-users-list.css',
})
export default class AdminUsersList {
  private userService = inject(UserService);
  private seo = inject(SeoService);

  items = signal<User[]>([]);
  loading = signal(true);
  error = signal('');
  success = signal('');
  busyId = signal<string | null>(null);

  total = computed(() => this.items().length);
  verifiedCount = computed(() => this.items().filter((u) => u.isVerified).length);
  // Verificados que aún no reciben la bienvenida y sí aceptan correos
  welcomePendingCount = computed(
    () => this.items().filter((u) => u.isVerified && !u.welcomeEmailSentAt && !u.emailOptOut).length
  );

  constructor() {
    this.seo.setNoIndex();
    this.load();
  }

  load(): void {
    const token = this.userService.sessionUser()?.token;
    if (!token) return;
    this.loading.set(true);
    this.error.set('');
    this.userService.getAllUsers(token).subscribe({
      next: (users) => {
        this.items.set(users);
        this.loading.set(false);
      },
      error: (err: HttpErrorResponse) => {
        this.error.set(err.error?.error?.message ?? 'No se pudieron cargar los usuarios.');
        this.loading.set(false);
      },
    });
  }

  sendWelcome(user: User): void {
    const token = this.userService.sessionUser()?.token;
    if (!token || this.busyId()) return;
    if (user.welcomeEmailSentAt && !confirm(`${user.email} ya recibió el correo de bienvenida. ¿Enviarlo de nuevo?`)) return;
    this.send(user, this.userService.sendWelcomeEmail(user._id, token));
  }

  sendVerification(user: User): void {
    const token = this.userService.sessionUser()?.token;
    if (!token || this.busyId()) return;
    this.send(user, this.userService.sendVerificationEmail(user._id, token));
  }

  private send(user: User, request: Observable<UserResponse>): void {
    this.busyId.set(user._id);
    this.error.set('');
    this.success.set('');
    request.subscribe({
      next: (response) => {
        // El backend devuelve el usuario actualizado (p. ej. con welcomeEmailSentAt)
        this.items.update((list) => list.map((u) => (u._id === user._id ? { ...u, ...response.user } : u)));
        this.success.set(response.message);
        this.busyId.set(null);
      },
      error: (err: HttpErrorResponse) => {
        this.error.set(err.error?.error?.message ?? 'No se pudo enviar el correo.');
        this.busyId.set(null);
      },
    });
  }
}
