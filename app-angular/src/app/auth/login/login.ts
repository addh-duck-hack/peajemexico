import { Component, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { environment } from '@environments/environment';
import { UserService } from 'src/app/services/user.service';
import { User } from 'src/app/shared/interfaces/user.interface';
import { Navbar } from 'src/app/shared/components/navbar/navbar';
import { MainFooter } from 'src/app/shared/components/main-footer/main-footer';
import { SeoService } from 'src/app/services/seo.service';

interface Benefit {
  icon: string;
  text: string;
}

const BENEFITS: Benefit[] = [
  { icon: 'fa-solid fa-gauge-high', text: 'Límite de consultas ampliado: 500 cada 10 minutos, en vez de 30' },
  { icon: 'fa-solid fa-clock-rotate-left', text: 'Guarda el historial de tus rutas consultadas' },
  { icon: 'fa-solid fa-user-check', text: 'Pensado para agencias de viajes, choferes y uso recurrente' },
  { icon: 'fa-solid fa-gift', text: 'Es gratis, no requiere tarjeta ni pago alguno' },
];

@Component({
  selector: 'login',
  imports: [RouterLink, Navbar, MainFooter],
  templateUrl: './login.html',
  styleUrl: './login.css'
})
export default class Login {
  // Generales
  typeForm = signal('login');
  buttonText = signal('Iniciar sesión');
  title = signal('¡Hola!');
  subtitle = signal('Bienvenido de vuelta');
  env = environment;
  benefits = BENEFITS;
  // Variables para formulario
  name = signal('');
  email = signal('');
  password = signal('');
  password2 = signal('');
  // Variable para manejar errores
  descriptionErrors = signal<string[]>([])
  descriptionSuccess = signal<string>('')
  // Bandera para bloquear el formulario mientras se consume algún servicio
  loading = signal(false);

  // Consumo de servicios
  userService = inject(UserService)
  router = inject(Router)
  private route = inject(ActivatedRoute);
  private seo = inject(SeoService);
  userSession = signal<User>;

  constructor(){
    // No hay HTML prerenderizado propio para esta ruta (RenderMode.Client en
    // app.routes.server.ts) y ya está bloqueada en robots.txt; noindex evita
    // que llegue a indexarse sin contenido si algún enlace externo la referencia.
    this.seo.setNoIndex();
    if(this.userService.isTokenValid()){
      this.router.navigate(['/calcular-mi-ruta']);
      return;
    }
    // /login?form=register abre directo el formulario de registro (lo usa la página /baja)
    if (this.route.snapshot.queryParamMap.get('form') === 'register') {
      this.changeForm('register');
    }
    // /login?sesion=expirada: el backend rechazó la sesión (ver sessionExpiredInterceptor)
    if (this.route.snapshot.queryParamMap.get('sesion') === 'expirada') {
      this.descriptionErrors.set(['Tu sesión se cerró (por ejemplo, porque cambiaste tu contraseña). Inicia sesión de nuevo.']);
    }
  }

  changeForm(type: string) {
    if (this.loading()) return;
    this.typeForm.set(type);
    this.descriptionErrors.set([]);
    this.descriptionSuccess.set("");
    switch (type) {
      case 'login':
        this.title.set('¡Hola!');
        this.subtitle.set('Bienvenido de vuelta');
        this.buttonText.set('Iniciar sesión');
        break;
      case 'register':
        this.title.set('¡Crea tu cuenta!');
        this.subtitle.set('Ingresa tus datos para registrarte');
        this.buttonText.set('Registrarse');
        break;
      case 'forgot':
        this.title.set('¿Olvidaste tu contraseña?');
        this.subtitle.set('Ingresa tu correo para recuperar tu contraseña');
        this.buttonText.set('Recuperar contraseña');
        break;
      default:
        break;
    }
  }

  submitForm() {
    if (this.loading()) return;
    switch(this.typeForm()){
      case 'login':
        this.loginUser();
        break;
      case 'register':
        this.registerUser();
        break;
      case 'forgot':
        this.restartPassword();
        break;
      default:
        break;
    }
  }

  registerUser(): void{
    // Limpiar errores previos
    this.descriptionErrors.set([]);
    const errors: string[] = [];

    // Validar que todos los campos estén llenos
    if (!this.name()) {
      errors.push('El nombre es requerido');
    }
    if (!this.email()) {
      errors.push('El email es requerido');
    }
    if (!this.password()) {
      errors.push('La contraseña es requerida');
    }

    // Validar que el name tenga al menos 5 caracteres
    if (this.name() && this.name().length < 5) {
      errors.push('El nombre debe tener al menos 5 caracteres');
    }

    // Validar que el email tenga un formato válido
    if (this.email()) {
      const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailPattern.test(this.email())) {
        errors.push('Por favor ingresa un email válido');
      }
    }

    // Validar que la password tenga al menos 6 caracteres
    if (this.password() && this.password().length < 6) {
      errors.push('La contraseña debe tener al menos 6 caracteres');
    }

    //Validar que las contraseñas coincidan
    if(this.password() != this.password2()){
      errors.push('Las contraseñas no coinciden');
    }

    // Si hay errores, almacenarlos y retornar
    if (errors.length > 0) {
      this.descriptionErrors.set(errors);
      return;
    }

    // Si todas las validaciones pasaron, continuar con el registro
    console.log('Formulario válido, proceder con el registro');

    // Cunsumir el servicio para registrar usuario
    this.loading.set(true);
    this.userService.registerNewUser(this.name(),this.email(), this.password()).subscribe({
      next: (response) => {
        // Cuando el registro se hace de manera exitosa se limpia el formulario y se muestra mensaje del servicio
        if (response.message){
          this.descriptionSuccess.set(response.message);
        }else{
          this.descriptionSuccess.set("Usuario registrado con éxito. Revisa tu correo para verificar la cuenta.");
        }
        this.name.set("");
        this.email.set("");
        this.password.set("");
        this.password2.set("");
        this.loading.set(false);
      },
      error: (error: HttpErrorResponse) => {
        // Mostrar el mensaje de error del servidor
        this.descriptionErrors.set([error.error.error.message]);
        this.loading.set(false);
      }
    });
  }

  loginUser(): void {
    // Limpiar errores previos
    this.descriptionErrors.set([]);
    const errors: string[] = [];

    // Validar que todos los campos estén llenos
    if (!this.email()) {
      errors.push('El email es requerido');
    }
    if (!this.password()) {
      errors.push('La contraseña es requerida');
    }

    // Validar que el email tenga un formato válido
    if (this.email()) {
      const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailPattern.test(this.email())) {
        errors.push('Por favor ingresa un email válido');
      }
    }

    // Si hay errores, almacenarlos y retornar
    if (errors.length > 0) {
      this.descriptionErrors.set(errors);
      return;
    }

    // Si todas las validaciones pasaron, continuar con el login
    console.log('Formulario válido, proceder con el login');

    // Cunsumir el servicio para registrar usuario
    this.loading.set(true);
    this.userService.loginNewSession(this.email(), this.password()).subscribe({
      next: (response) => {
        // Guardar la sesión del usuario
        this.userService.saveSession(response);
        this.descriptionSuccess.set(response.message);
        this.loading.set(false);
        // Redirigir a la calculadora con la sesión ya iniciada
        this.router.navigate(['/calcular-mi-ruta']);
      },
      error: (error: HttpErrorResponse) => {
        this.descriptionErrors.set([error.error.error.message]);
        this.loading.set(false);
      }
    });
  }

  restartPassword(): void {
    // Limpiar errores previos
    this.descriptionErrors.set([]);
    const errors: string[] = [];

    // Validar que todos los campos estén llenos
    if (!this.email()) {
      errors.push('El email es requerido');
    }

    // Validar que el email tenga un formato válido
    if (this.email()) {
      const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailPattern.test(this.email())) {
        errors.push('Por favor ingresa un email válido');
      }
    }

    // Si hay errores, almacenarlos y retornar
    if (errors.length > 0) {
      this.descriptionErrors.set(errors);
      return;
    }

    // Si todas las validaciones pasaron, continuar con el reseteo de contraseña
    this.loading.set(true);
    this.userService.forgotPassword(this.email()).subscribe({
      next: (response) => {
        // Se limpian los campos y se muestra el mensaje desde el servidor
        this.email.set("");
        this.descriptionSuccess.set(response.message);
        this.loading.set(false);
      },
      error: (error: HttpErrorResponse) => {
        this.descriptionErrors.set([error.error.error.message]);
        this.loading.set(false);
      }
    });
  }
}
